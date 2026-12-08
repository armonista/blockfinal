import express from 'express';
import bcrypt from 'bcryptjs';
import { randomUUID, randomBytes, createHash, createHmac, createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto';
import { run, get, all, atomic, db, audit } from './database.js';
import { requireApprovedRole, requireRole, patientSession } from './auth.js';
import { adapter, fields, validateQuery, matches, credentialInput, validateCandidateForInvitation, maskEmail } from './cohort.js';
import { issueHospitalCredential } from './issuer.js';
import { getEmailProvider, getEmailProviderStatus, verifyResendWebhookRequest } from './email/index.js';

const router = express.Router();
const hospital = requireApprovedRole('HOSPITAL', 'HOSPITAL');
const patient = requireRole('PATIENT');

const sha256 = (x) => createHash('sha256').update(x).digest('hex');
const randomToken = () => randomBytes(24).toString('hex');
const generateActivationCode = () => randomBytes(18).toString('base64url');

const ACTIVATION_TTL_MS = Math.max(1, Math.min(168, Number(process.env.ACTIVATION_TTL_HOURS || 48))) * 3600 * 1000;
const INVITATION_TTL_MS = 7 * 24 * 3600 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const RESEND_WINDOW_MS = 60 * 60 * 1000;
const MAX_RESENDS_PER_WINDOW = 5;

const pending = new Map();
const busy = new Set();
const recipientKey = process.env.JWT_SECRET || 'synthetic-development-only';
const recipientFor = (org, id) => createHmac('sha256', recipientKey).update(`${org}:${id}`).digest('hex');

function hashActivationCode({ orgId, accountId, invitationId, code }) {
  return createHmac('sha256', recipientKey)
    .update(`activation:${orgId}:${accountId}:${invitationId}:${code}`)
    .digest('hex');
}

function safeHexEquals(aHex, bHex) {
  if (typeof aHex !== 'string' || typeof bHex !== 'string' || aHex.length !== bHex.length || aHex.length === 0) {
    return false;
  }
  return timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'));
}

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    res.status(Number(e.statusCode) || 400).json({ error: e.message });
  }
};

function makeRateLimiter({ windowMs, max, keyFn, message }) {
  const buckets = new Map();
  return (req, res, next) => {
    const key = keyFn(req);
    const now = Date.now();
    const b = buckets.get(key) || { count: 0, until: now + windowMs };
    if (b.until < now) {
      b.count = 0;
      b.until = now + windowMs;
    }
    b.count += 1;
    buckets.set(key, b);
    if (b.count > max) {
      return res.status(429).json({ error: message || 'Too many attempts. Try again later.' });
    }
    next();
  };
}

const loginLimit = makeRateLimiter({
  windowMs: 60 * 1000,
  max: 12,
  keyFn: (req) => `login:${req.ip}:${String(req.body?.account || '').trim()}`,
  message: 'Too many sign-in attempts. Try again in one minute.',
});

const activateLimit = makeRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 8,
  keyFn: (req) => `activate:${req.ip}:${String(req.body?.account || '').trim()}`,
  message: 'Too many activation attempts. Try again in five minutes.',
});

const resendLimit = makeRateLimiter({
  windowMs: 5 * 60 * 1000,
  max: 20,
  keyFn: (req) => `resend:${req.organization?.id || req.ip}:${req.params.id}`,
  message: 'Too many resend requests. Please wait before resending.',
});

// Resend delivery webhook (must sit outside synthetic-EHR guard only if desired, or before/after)
router.post('/webhooks/resend', (req, res) => {
  const verification = verifyResendWebhookRequest(req.rawBody, req.headers);
  if (!verification.verified) {
    return res.status(401).json({ error: verification.reason || 'Unauthorized webhook' });
  }

  const evt = req.body || {};
  const eventType = String(evt.type || '');
  const data = evt.data || {};
  const messageId = data.email_id ? String(data.email_id) : null;
  const tagInv = Array.isArray(data.tags) ? data.tags.find((t) => t?.name === 'invitation_id')?.value : null;

  let inv = null;
  if (messageId) {
    inv = get('SELECT * FROM invitations WHERE email_provider_id=?', [messageId]);
  }
  if (!inv && tagInv) {
    inv = get('SELECT * FROM invitations WHERE id=?', [String(tagInv)]);
  }

  const now = Date.now();
  let mappedStatus = 'IGNORED';

  if (inv) {
    const alreadyActivated = inv.email_status === 'ACTIVATED';
    if (eventType === 'email.sent') {
      mappedStatus = 'PROVIDER_ACCEPTED';
      if (!alreadyActivated && inv.email_delivery_status === 'PENDING') {
        run('UPDATE invitations SET email_status=?, email_delivery_status=? WHERE id=?', [
          'SENT',
          'PROVIDER_ACCEPTED',
          inv.id,
        ]);
      }
    } else if (eventType === 'email.delivered') {
      mappedStatus = 'DELIVERED';
      run(
        'UPDATE invitations SET email_status=?, email_delivery_status=?, email_delivered_at=?, email_last_error=NULL WHERE id=?',
        [alreadyActivated ? 'ACTIVATED' : 'SENT', 'DELIVERED', now, inv.id]
      );
    } else if (eventType === 'email.delivery_delayed') {
      mappedStatus = 'DELAYED';
      if (inv.email_delivery_status !== 'DELIVERED') {
        run('UPDATE invitations SET email_delivery_status=? WHERE id=?', ['DELAYED', inv.id]);
      }
    } else if (eventType === 'email.bounced' || eventType === 'email.failed') {
      mappedStatus = eventType === 'email.bounced' ? 'BOUNCED' : 'FAILED';
      const detail = String(data.bounce?.message || data.reason || eventType).slice(0, 200);
      run('UPDATE invitations SET email_status=?, email_delivery_status=?, email_last_error=? WHERE id=?', [
        alreadyActivated ? 'ACTIVATED' : 'FAILED',
        mappedStatus,
        detail,
        inv.id,
      ]);
    }
  }

  run(
    'INSERT INTO email_events(id,invitation_id,provider,provider_message_id,event_type,status,detail,created_at) VALUES(?,?,?,?,?,?,?,?)',
    [
      randomUUID(),
      inv?.id || null,
      'resend',
      messageId,
      eventType || 'unknown',
      mappedStatus,
      inv ? null : 'No matching invitation record',
      now,
    ]
  );

  return res.json({ ok: true, status: mappedStatus });
});

router.use((req, res, next) =>
  process.env.SYNTHETIC_EHR_ENABLED === 'false' ? res.status(403).json({ error: 'Synthetic workflow disabled' }) : next()
);

router.get('/hospital/email-status', ...hospital, (_req, res) => {
  res.json(getEmailProviderStatus());
});

router.get('/hospital/cohort/schema', ...hospital, (_req, res) => res.json(fields));

router.post(
  '/hospital/cohort/search',
  ...hospital,
  wrap(async (req, res) => {
    const q = validateQuery(req.body);
    const rows = (await adapter.read()).filter((r) => matches(r, q));
    const batch = randomUUID();
    pending.set(batch, { org: req.organization.id, rows, expires: Date.now() + 24 * 3600 * 1000 });
    res.json({
      batch,
      rows: rows.map((r) => {
        const v = validateCandidateForInvitation(r);
        return {
          id: r.id,
          age: r.age,
          glucose: r.glucose,
          date: r.date,
          diagnosis: r.diagnosis,
          active: r.active,
          emailMasked: v.emailMasked,
          emailVerified: r.emailVerified === true,
          emailStatus: v.emailStatus,
          status: v.status,
          validationReason: v.reason,
        };
      }),
    });
  })
);

async function dispatchActivationEmail({ inv, account, sourceRow, orgId, actorUser }) {
  const emailProvider = getEmailProvider();
  const activationCode = generateActivationCode();
  const now = Date.now();
  const activationExpiresAt = now + ACTIVATION_TTL_MS;
  const invitationExpiresAt = Math.max(Number(inv.expires || 0), now + INVITATION_TTL_MS);
  const activationHash = hashActivationCode({
    orgId,
    accountId: account.id,
    invitationId: inv.id,
    code: activationCode,
  });
  const attemptId = randomBytes(6).toString('hex');

  run(
    `UPDATE invitations
     SET activation_hash=?, activation_expires_at=?, activation_used_at=NULL, expires=?,
         email_status='QUEUED', email_delivery_status='PENDING', email_last_error=NULL
     WHERE id=? AND org=?`,
    [activationHash, activationExpiresAt, invitationExpiresAt, inv.id, orgId]
  );

  const sendResult = await emailProvider.sendInvitation({
    to: sourceRow.email.trim(),
    accountId: account.id,
    activationCode,
    expiresAt: activationExpiresAt,
    invitationId: inv.id,
    attemptId,
  });

  const sentAt = sendResult.ok ? Date.now() : null;
  run(
    `UPDATE invitations
     SET email_status=?, email_delivery_status=?, email_provider=?, email_provider_id=?,
         email_last_error=?, email_sent_at=COALESCE(?, email_sent_at)
     WHERE id=? AND org=?`,
    [
      sendResult.emailStatus,
      sendResult.emailDeliveryStatus,
      sendResult.provider,
      sendResult.providerMessageId || null,
      sendResult.error || null,
      sentAt,
      inv.id,
      orgId,
    ]
  );

  run(
    'INSERT INTO email_events(id,invitation_id,provider,provider_message_id,event_type,status,detail,created_at) VALUES(?,?,?,?,?,?,?,?)',
    [
      randomUUID(),
      inv.id,
      sendResult.provider,
      sendResult.providerMessageId || null,
      'invitation.send',
      sendResult.emailDeliveryStatus,
      sendResult.error || null,
      Date.now(),
    ]
  );

  audit('INVITATION_EMAIL_DISPATCHED', actorUser, {
    invitationId: inv.id,
    accountId: account.id,
    provider: sendResult.provider,
    emailStatus: sendResult.emailStatus,
    emailDeliveryStatus: sendResult.emailDeliveryStatus,
    realEmailSent: Boolean(sendResult.realEmailSent),
  });

  return {
    activationExpiresAt,
    expires: invitationExpiresAt,
    ...sendResult,
  };
}

router.post(
  '/hospital/cohort/:batch/issue',
  ...hospital,
  wrap(async (req, res) => {
    const b = pending.get(req.params.batch);
    if (!b || b.org !== req.organization.id || b.expires < Date.now()) {
      throw Error('Search expired. Run a new cohort search.');
    }
    if (!Array.isArray(req.body.selected) || req.body.selected.length === 0) {
      throw Error('Select at least one candidate row.');
    }

    const out = [];
    for (const row of b.rows.filter((r) => req.body.selected.includes(r.id))) {
      try {
        const validation = validateCandidateForInvitation(row);
        if (!validation.ready) {
          out.push({
            patient: row.id,
            status: 'failed',
            emailStatus: 'FAILED',
            emailDeliveryStatus:
              validation.emailStatus === 'missing' || validation.emailStatus === 'unverified'
                ? 'BLOCKED_UNVERIFIED_EMAIL'
                : 'FAILED',
            emailMasked: validation.emailMasked,
            error: validation.reason,
          });
          continue;
        }

        credentialInput(row);
        const recipient = recipientFor(b.org, row.id);
        const now = Date.now();
        const invExpiry = now + INVITATION_TTL_MS;

        const { account, inv } = atomic(() => {
          let a = get('SELECT * FROM patient_accounts WHERE org=? AND recipient=?', [b.org, recipient]);
          if (!a) {
            a = {
              id: randomUUID(),
              org: b.org,
              recipient,
              password: null,
              expires: invExpiry,
            };
            run(
              'INSERT INTO patient_accounts(id,org,recipient,password,activation,expires,activated_at,email_verified,created_at) VALUES(?,?,?,?,NULL,?,NULL,1,?)',
              [a.id, b.org, recipient, null, invExpiry, new Date(now).toISOString()]
            );
          }

          let existingInv = get('SELECT * FROM invitations WHERE batch=? AND account=?', [req.params.batch, a.id]);
          if (!existingInv) {
            existingInv = {
              id: randomUUID(),
              org: b.org,
              account: a.id,
              batch: req.params.batch,
              status: 'PENDING',
              expires: invExpiry,
            };
            run(
              `INSERT INTO invitations(
                id,org,account,batch,status,credential,expires,email_status,email_delivery_status,created_at
              ) VALUES(?,?,?,?,?,NULL,?,'QUEUED','PENDING',?)`,
              [existingInv.id, b.org, a.id, req.params.batch, 'PENDING', invExpiry, now]
            );
          }
          return { account: a, inv: existingInv };
        });

        if (account.password) {
          run(
            `UPDATE invitations
             SET email_status='ACTIVATED', email_delivery_status='ALREADY_ACTIVATED', activation_hash=NULL
             WHERE id=? AND org=?`,
            [inv.id, b.org]
          );
          out.push({
            patient: row.id,
            account: account.id,
            invitation: inv.id,
            status: inv.status,
            accountActivated: true,
            emailStatus: 'ACTIVATED',
            emailDeliveryStatus: 'ALREADY_ACTIVATED',
            emailMasked: validation.emailMasked,
            realEmailSent: false,
          });
          continue;
        }

        const dispatch = await dispatchActivationEmail({
          inv,
          account,
          sourceRow: row,
          orgId: b.org,
          actorUser: req.user,
        });

        out.push({
          patient: row.id,
          account: account.id,
          invitation: inv.id,
          status: inv.status,
          accountActivated: false,
          activationExpiresAt: dispatch.activationExpiresAt,
          expires: dispatch.expires,
          emailStatus: dispatch.emailStatus,
          emailDeliveryStatus: dispatch.emailDeliveryStatus,
          emailProvider: dispatch.provider,
          realEmailSent: Boolean(dispatch.realEmailSent),
          emailMasked: validation.emailMasked,
          error: dispatch.error || null,
          ...(dispatch.preview ? { emailPreview: dispatch.preview } : {}),
        });
      } catch (e) {
        out.push({
          patient: row.id,
          status: 'failed',
          emailStatus: 'FAILED',
          emailDeliveryStatus: 'FAILED',
          error: e.message,
        });
      }
    }

    res.json(out);
  })
);

router.post(
  '/hospital/invitations/:id/resend',
  ...hospital,
  resendLimit,
  wrap(async (req, res) => {
    const inv = get('SELECT * FROM invitations WHERE id=? AND org=?', [req.params.id, req.organization.id]);
    if (!inv) {
      const err = new Error('Invitation not found for your organization.');
      err.statusCode = 404;
      throw err;
    }
    const account = get('SELECT * FROM patient_accounts WHERE id=? AND org=?', [inv.account, req.organization.id]);
    if (!account) throw Error('Patient account record not found.');
    if (account.password) {
      throw Error('Patient account is already activated; no activation email resend is needed.');
    }
    if (['DECLINED', 'CLAIMED', 'ISSUED'].includes(inv.status)) {
      throw Error(`Cannot resend activation email for invitation in status ${inv.status}.`);
    }

    const now = Date.now();
    if (inv.last_resend_at && now - Number(inv.last_resend_at) < RESEND_COOLDOWN_MS) {
      const err = new Error('Please wait at least 30 seconds before resending to this patient.');
      err.statusCode = 429;
      throw err;
    }
    if (
      inv.last_resend_at &&
      now - Number(inv.last_resend_at) < RESEND_WINDOW_MS &&
      Number(inv.resend_count || 0) >= MAX_RESENDS_PER_WINDOW
    ) {
      const err = new Error('Resend limit reached for this invitation. Try again later.');
      err.statusCode = 429;
      throw err;
    }

    const allSourceRows = await adapter.read();
    const sourceRow = allSourceRows.find((r) => recipientFor(req.organization.id, r.id) === account.recipient);
    if (!sourceRow) {
      throw Error('Associated source record could not be resolved for email delivery.');
    }

    const validation = validateCandidateForInvitation(sourceRow);
    if (!validation.ready) {
      run(
        `UPDATE invitations
         SET email_status='FAILED', email_delivery_status=?, email_last_error=?
         WHERE id=? AND org=?`,
        [
          validation.emailStatus === 'missing' || validation.emailStatus === 'unverified'
            ? 'BLOCKED_UNVERIFIED_EMAIL'
            : 'FAILED',
          validation.reason,
          inv.id,
          req.organization.id,
        ]
      );
      throw Error(validation.reason);
    }

    const nextCount =
      inv.last_resend_at && now - Number(inv.last_resend_at) >= RESEND_WINDOW_MS
        ? 1
        : Number(inv.resend_count || 0) + 1;

    run('UPDATE invitations SET resend_count=?, last_resend_at=? WHERE id=? AND org=?', [
      nextCount,
      now,
      inv.id,
      req.organization.id,
    ]);

    const dispatch = await dispatchActivationEmail({
      inv,
      account,
      sourceRow,
      orgId: req.organization.id,
      actorUser: req.user,
    });

    res.json({
      ok: dispatch.ok,
      id: inv.id,
      account: account.id,
      activationExpiresAt: dispatch.activationExpiresAt,
      expires: dispatch.expires,
      emailStatus: dispatch.emailStatus,
      emailDeliveryStatus: dispatch.emailDeliveryStatus,
      emailProvider: dispatch.provider,
      realEmailSent: Boolean(dispatch.realEmailSent),
      emailMasked: validation.emailMasked,
      resendCount: nextCount,
      error: dispatch.error || null,
      ...(dispatch.preview ? { emailPreview: dispatch.preview } : {}),
    });
  })
);

router.post(
  '/patient/activate',
  activateLimit,
  wrap(async (req, res) => {
    const accountId = String(req.body?.account || '').trim();
    const activationCode = typeof req.body?.activation === 'string' ? req.body.activation.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!accountId || !activationCode || password.length < 12 || password.length > 72) {
      throw Error('Valid Account ID, activation code, and password (12–72 characters) are required.');
    }

    const preAccount = get('SELECT * FROM patient_accounts WHERE id=?', [accountId]);
    if (!preAccount || preAccount.password) {
      throw Error('Invalid activation code or account is already activated.');
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const activatedAccount = atomic(() => {
      const now = Date.now();
      const a = get('SELECT * FROM patient_accounts WHERE id=?', [accountId]);
      if (!a || a.password) {
        throw Error('Invalid activation code or account is already activated.');
      }

      const candidates = all(
        `SELECT * FROM invitations
         WHERE account=? AND org=? AND activation_hash IS NOT NULL AND activation_used_at IS NULL`,
        [a.id, a.org]
      );

      let matchedInv = null;
      for (const inv of candidates) {
        if (Number(inv.activation_expires_at || 0) <= now || Number(inv.expires || 0) <= now) {
          continue;
        }
        const expected = hashActivationCode({
          orgId: a.org,
          accountId: a.id,
          invitationId: inv.id,
          code: activationCode,
        });
        if (safeHexEquals(inv.activation_hash, expected)) {
          matchedInv = inv;
          break;
        }
      }

      // Compatibility fallback for legacy pre-migration accounts that stored a.activation
      let legacyMatch = false;
      if (!matchedInv && a.activation && Number(a.expires || 0) > now) {
        legacyMatch = safeHexEquals(a.activation, sha256(activationCode));
      }

      if (!matchedInv && !legacyMatch) {
        throw Error('Invalid or expired activation code.');
      }

      run(
        'UPDATE patient_accounts SET password=?, activation=NULL, activated_at=? WHERE id=? AND password IS NULL',
        [passwordHash, new Date(now).toISOString(), a.id]
      );
      if (db.getRowsModified() !== 1) {
        throw Error('Account already activated.');
      }

      if (matchedInv) {
        run(
          `UPDATE invitations
           SET activation_hash=NULL, activation_used_at=?, email_status='ACTIVATED'
           WHERE id=? AND activation_used_at IS NULL`,
          [now, matchedInv.id]
        );
        if (db.getRowsModified() !== 1) {
          throw Error('Activation code has already been consumed.');
        }
      }

      // Invalidate any other unconsumed activation codes on this account
      run(
        `UPDATE invitations
         SET activation_hash=NULL, email_status=CASE WHEN email_status='QUEUED' OR email_status='SENT' OR email_status='LOCAL_PREVIEW' THEN 'ACTIVATED' ELSE email_status END
         WHERE account=? AND activation_used_at IS NULL`,
        [a.id]
      );

      return a;
    });

    audit('PATIENT_ACCOUNT_ACTIVATED', { userId: activatedAccount.id, role: 'PATIENT', organizationId: activatedAccount.org }, {
      accountId: activatedAccount.id,
    });

    res.json({ ok: true, activated: true, ...patientSession(activatedAccount.id) });
  })
);

router.post(
  '/patient/login',
  loginLimit,
  wrap(async (req, res) => {
    const accountId = String(req.body?.account || '').trim();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const a = get('SELECT * FROM patient_accounts WHERE id=?', [accountId]);
    if (!a?.password || !password || !(await bcrypt.compare(password, a.password))) {
      throw Error('Invalid Account ID or password.');
    }
    res.json(patientSession(a.id));
  })
);

router.get('/patient/invitations', ...patient, (req, res) => {
  const rows = all(
    `SELECT i.id, i.status, i.expires, i.email_status, i.email_delivery_status,
            i.activation_expires_at, i.activation_used_at, i.created_at
     FROM invitations i
     WHERE i.account=?
     ORDER BY COALESCE(i.created_at, i.expires) DESC`,
    [req.user.userId]
  );
  res.json(
    rows.map((r) => ({
      id: r.id,
      status: r.status,
      expires: Number(r.expires || 0),
      emailStatus: r.email_status || 'QUEUED',
      emailDeliveryStatus: r.email_delivery_status || 'PENDING',
      activationExpiresAt: r.activation_expires_at ? Number(r.activation_expires_at) : null,
      activationUsedAt: r.activation_used_at ? Number(r.activation_used_at) : null,
    }))
  );
});

router.post(
  '/patient/invitations/:id/decline',
  ...patient,
  wrap(async (req, res) => {
    const i = get('SELECT * FROM invitations WHERE id=? AND account=?', [req.params.id, req.user.userId]);
    if (!i || i.status !== 'PENDING' || busy.has(i.id)) throw Error('Unavailable invitation');
    run('UPDATE invitations SET status=? WHERE id=? AND account=?', ['DECLINED', i.id, req.user.userId]);
    res.json({ ok: true });
  })
);

// Encrypted delivery is scoped to the intended account and invitation. Development server key only.
const deliveryKey = createHash('sha256').update('delivery:' + recipientKey).digest();

function seal(vc, i) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', deliveryKey, iv);
  c.setAAD(Buffer.from(i.account + ':' + i.id));
  return JSON.stringify([
    iv.toString('hex'),
    Buffer.concat([c.update(JSON.stringify(vc)), c.final()]).toString('hex'),
    c.getAuthTag().toString('hex'),
  ]);
}

function unseal(i) {
  const [iv, data, tag] = JSON.parse(i.delivery);
  const d = createDecipheriv('aes-256-gcm', deliveryKey, Buffer.from(iv, 'hex'));
  d.setAAD(Buffer.from(i.account + ':' + i.id));
  d.setAuthTag(Buffer.from(tag, 'hex'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(data, 'hex')), d.final()]));
}

const own = (req) => get('SELECT * FROM invitations WHERE id=? AND account=?', [req.params.id, req.user.userId]);

router.post(
  '/patient/invitations/:id/accept',
  ...patient,
  wrap(async (req, res) => {
    const i = own(req);
    if (!i || i.status !== 'PENDING' || Number(i.expires) < Date.now()) throw Error('Unavailable invitation');
    run("UPDATE invitations SET status='ACCEPTED' WHERE id=? AND account=?", [i.id, req.user.userId]);
    res.json({ ok: true });
  })
);

router.get('/hospital/batches', ...hospital, async (req, res) => {
  const now = Date.now();
  const sourceRows = await adapter.read();
  const byRecipient = new Map(sourceRows.map((src) => [recipientFor(req.organization.id, src.id), src]));

  const rows = all(
    `SELECT i.id, i.batch, i.account, i.status, i.credential, i.expires,
            i.email_status, i.email_delivery_status, i.email_provider,
            i.email_last_error, i.email_sent_at, i.email_delivered_at,
            i.activation_expires_at, i.activation_used_at, i.resend_count, i.created_at,
            a.recipient AS account_recipient,
            CASE WHEN a.password IS NOT NULL THEN 1 ELSE 0 END AS account_activated
     FROM invitations i
     JOIN patient_accounts a ON a.id = i.account
     WHERE i.org=?
     ORDER BY COALESCE(i.created_at, i.expires) DESC`,
    [req.organization.id]
  );

  res.json(
    rows.map((r) => {
      const activated = Boolean(r.account_activated);
      const sourceRow = byRecipient.get(r.account_recipient);
      const actExpired =
        !activated &&
        r.activation_expires_at != null &&
        Number(r.activation_expires_at) <= now &&
        !['DECLINED', 'CLAIMED', 'ISSUED'].includes(r.status);

      const effectiveEmailStatus = activated
        ? 'ACTIVATED'
        : actExpired && r.email_status !== 'FAILED'
        ? 'EXPIRED'
        : r.email_status || 'QUEUED';

      return {
        id: r.id,
        batch: r.batch,
        account: r.account,
        patientId: sourceRow?.id || null,
        emailMasked: sourceRow?.email ? maskEmail(sourceRow.email) : null,
        status: r.status,
        credential: r.credential || null,
        expires: Number(r.expires || 0),
        accountActivated: activated,
        emailStatus: effectiveEmailStatus,
        emailDeliveryStatus: r.email_delivery_status || 'PENDING',
        emailProvider: r.email_provider || null,
        emailLastError: r.email_last_error || null,
        emailSentAt: r.email_sent_at ? Number(r.email_sent_at) : null,
        emailDeliveredAt: r.email_delivered_at ? Number(r.email_delivered_at) : null,
        activationExpiresAt: r.activation_expires_at ? Number(r.activation_expires_at) : null,
        activationUsedAt: r.activation_used_at ? Number(r.activation_used_at) : null,
        resendCount: Number(r.resend_count || 0),
      };
    })
  );
});

router.post(
  '/hospital/batches/:batch/issue',
  ...hospital,
  wrap(async (req, res) => {
    const rows = all('SELECT * FROM invitations WHERE org=? AND batch=?', [
      req.organization.id,
      req.params.batch,
    ]);
    const out = [];
    for (const i of rows) {
      if (!['ACCEPTED', 'FAILED'].includes(i.status) || busy.has(i.id)) continue;
      busy.add(i.id);
      try {
        const a = get('SELECT * FROM patient_accounts WHERE id=? AND org=?', [i.account, req.organization.id]);
        const row = (await adapter.read()).find((r) => recipientFor(i.org, r.id) === a?.recipient);
        if (!row || !a?.password) throw Error('Patient has not activated their account yet');
        await issueHospitalCredential(
          { ...credentialInput(row), patientReference: a.id },
          req.organization,
          req.user,
          (vc) =>
            run("UPDATE invitations SET status='ISSUED', credential=?, delivery=?, expires=? WHERE id=? AND org=?", [
              vc.credentialSubject.credentialId,
              seal(vc, i),
              Date.now() + INVITATION_TTL_MS,
              i.id,
              req.organization.id,
            ])
        );
        out.push({ id: i.id, status: 'ISSUED' });
      } catch (e) {
        run("UPDATE invitations SET status='FAILED' WHERE id=? AND org=? AND status!='ISSUED'", [
          i.id,
          req.organization.id,
        ]);
        out.push({ id: i.id, status: 'FAILED', error: e.message });
      } finally {
        busy.delete(i.id);
      }
    }
    res.json(out);
  })
);

router.post(
  '/patient/invitations/:id/token',
  ...patient,
  wrap(async (req, res) => {
    const i = own(req);
    if (!i || i.status !== 'ISSUED' || Number(i.expires) < Date.now()) {
      throw Error('Unavailable credential');
    }
    const token = randomToken();
    run('UPDATE invitations SET nonce=?, nonceExpires=?, nonceSession=? WHERE id=? AND account=?', [
      sha256(token),
      Date.now() + 300000,
      sha256(req.header('authorization')),
      i.id,
      req.user.userId,
    ]);
    res.json({ token });
  })
);

router.post(
  '/patient/invitations/:id/claim',
  ...patient,
  wrap(async (req, res) => {
    const i = own(req);
    if (
      !i ||
      i.status !== 'ISSUED' ||
      Number(i.expires) < Date.now() ||
      Number(i.nonceExpires) < Date.now() ||
      typeof req.body.token !== 'string' ||
      sha256(req.body.token) !== i.nonce ||
      sha256(req.header('authorization')) !== i.nonceSession
    ) {
      throw Error('Invalid claim token');
    }
    const meta = get('SELECT status, expires_at FROM credentials WHERE credential_id=?', [i.credential]);
    if (!meta || meta.status !== 'ACTIVE' || Date.parse(meta.expires_at) <= Date.now()) {
      throw Error('Credential unavailable');
    }
    const vc = unseal(i);
    run('UPDATE invitations SET nonce=NULL, nonceExpires=NULL, nonceSession=NULL WHERE id=? AND account=?', [
      i.id,
      req.user.userId,
    ]);
    res.json(vc);
  })
);

router.post(
  '/patient/invitations/:id/ack',
  ...patient,
  wrap(async (req, res) => {
    const i = own(req);
    if (!i || i.status !== 'ISSUED' || i.credential !== req.body.credentialId) {
      throw Error('Unavailable credential');
    }
    run(
      "UPDATE invitations SET status='CLAIMED', delivery=NULL, nonce=NULL, nonceExpires=NULL, nonceSession=NULL WHERE id=? AND account=?",
      [i.id, req.user.userId]
    );
    res.json({ ok: true });
  })
);

export default router;
