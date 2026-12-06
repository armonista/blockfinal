import express from 'express';
import bcrypt from 'bcryptjs';
import { randomUUID, randomBytes, createHmac } from 'node:crypto';
import { run, get, all, atomic, db, audit } from './database.js';
import { adapter } from './cohort.js';
import { getEmailProvider, getEmailProviderStatus } from './email/index.js';

const router = express.Router();

const RESET_TTL_MINUTES = Math.max(5, Math.min(60, Number(process.env.PASSWORD_RESET_TTL_MINUTES || 15)));
const RESET_TTL_MS = RESET_TTL_MINUTES * 60 * 1000;
const GENERIC_CONFIRM_MSG =
  'If an active account exists for that email, a single-use password reset link has been sent.';

const hmacKey = () => process.env.JWT_SECRET || 'synthetic-development-only';
const hashResetToken = (token) =>
  createHmac('sha256', hmacKey()).update(`password-reset:${String(token)}`).digest('hex');

const recipientFor = (org, id) =>
  createHmac('sha256', hmacKey()).update(`${org}:${id}`).digest('hex');

const DEFAULT_ALLOWED_ORIGINS = new Set([
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:5176',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'http://127.0.0.1:5175',
  'http://127.0.0.1:5176',
]);

function resolveSafePortalOrigin(requestedOrigin, fallbackUrl) {
  const allowed = new Set(DEFAULT_ALLOWED_ORIGINS);
  const envPublic = (process.env.PUBLIC_APP_URL || '').trim();
  if (envPublic) {
    try {
      allowed.add(new URL(envPublic).origin);
    } catch {}
  }
  if (typeof requestedOrigin === 'string' && requestedOrigin.trim()) {
    try {
      const parsed = new URL(requestedOrigin.trim());
      if (allowed.has(parsed.origin)) return parsed.origin;
    } catch {}
  }
  return fallbackUrl;
}

function makeLimiter({ windowMs, max, keyFn, message }) {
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
      return res.status(429).json({ error: message || 'Too many requests. Please try again later.' });
    }
    next();
  };
}

const forgotLimit = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyFn: (req) => `forgot:${req.ip}:${String(req.body?.email || '').trim().toLowerCase()}`,
  message: 'Too many password reset requests. Please try again later.',
});

const resetLimit = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyFn: (req) => `reset:${req.ip}`,
  message: 'Too many password reset attempts. Please try again later.',
});

function portalNameForRole(role) {
  if (role === 'ADMIN') return 'Aarogyan Trust Registry';
  if (role === 'HOSPITAL') return 'Aarogyan Hospital Issuer';
  if (role === 'RESEARCHER') return 'Aarogyan Researcher Portal';
  return 'Aarogyan';
}

function defaultOriginForRole(role) {
  if (role === 'ADMIN') return 'http://localhost:5176';
  if (role === 'HOSPITAL') return 'http://localhost:5175';
  if (role === 'RESEARCHER') return 'http://localhost:5173';
  return 'http://localhost:5174';
}

async function issueResetForSubject({ subjectType, subjectId, toEmail, portalOrigin, portalName, actor }) {
  const now = Date.now();
  const expiresAt = now + RESET_TTL_MS;
  const resetId = randomUUID();
  const rawToken = randomBytes(32).toString('base64url');
  const codeHash = hashResetToken(rawToken);

  atomic(() => {
    run(
      'UPDATE password_resets SET used_at=? WHERE subject_type=? AND subject_id=? AND used_at IS NULL',
      [now, subjectType, subjectId]
    );
    run(
      `INSERT INTO password_resets(id, subject_type, subject_id, code_hash, expires_at, used_at, created_at)
       VALUES(?,?,?,?,?,NULL,?)`,
      [resetId, subjectType, subjectId, codeHash, expiresAt, now]
    );
  });

  const resetUrl = `${portalOrigin}/?resetToken=${encodeURIComponent(rawToken)}`;
  const provider = getEmailProvider();
  await provider.sendPasswordReset({
    to: toEmail,
    resetUrl,
    expiresAt,
    portalName,
    resetId,
  });

  audit(
    subjectType === 'PATIENT' ? 'PATIENT_PASSWORD_RESET_REQUESTED' : 'PASSWORD_RESET_REQUESTED',
    actor,
    { subjectId, resetId, provider: provider.name }
  );
}

function findActiveResetRow(token, expectedType) {
  if (typeof token !== 'string' || token.trim().length < 20) return null;
  const codeHash = hashResetToken(token.trim());
  const row = get(
    `SELECT * FROM password_resets WHERE code_hash=? AND subject_type=?`,
    [codeHash, expectedType]
  );
  if (!row || row.used_at != null || Number(row.expires_at) <= Date.now()) {
    return null;
  }
  return row;
}

router.post('/auth/forgot-password', forgotLimit, async (req, res, next) => {
  try {
    const email = String(req.body?.email || '').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }

    const emailStatus = getEmailProviderStatus();
    if (!emailStatus.configured && emailStatus.environment === 'production') {
      return res.status(503).json({
        error:
          'Password reset email delivery is not configured (configure SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY + EMAIL_FROM).',
      });
    }

    const user = get('SELECT * FROM users WHERE lower(email)=lower(?)', [email]);
    let canReset = Boolean(user && user.active);
    if (canReset && user.organization_id) {
      const org = get('SELECT status FROM organizations WHERE id=?', [user.organization_id]);
      if (!org || org.status !== 'APPROVED') canReset = false;
    }

    if (canReset) {
      const portalOrigin = resolveSafePortalOrigin(
        req.body?.portalOrigin,
        defaultOriginForRole(user.role)
      );
      await issueResetForSubject({
        subjectType: 'USER',
        subjectId: user.id,
        toEmail: user.email,
        portalOrigin,
        portalName: portalNameForRole(user.role),
        actor: { userId: user.id, role: user.role, organizationId: user.organization_id || null },
      });
    }

    return res.json({
      ok: true,
      message: GENERIC_CONFIRM_MSG,
      configured: emailStatus.configured,
      provider: emailStatus.provider,
    });
  } catch (e) {
    next(e);
  }
});

router.get('/auth/reset-password/validate', resetLimit, (req, res) => {
  const row = findActiveResetRow(req.query?.token, 'USER');
  if (!row) {
    return res.status(400).json({
      valid: false,
      error: 'This password reset link is invalid, expired, or has already been used.',
    });
  }
  const user = get('SELECT id, active FROM users WHERE id=?', [row.subject_id]);
  if (!user || !user.active) {
    return res.status(400).json({
      valid: false,
      error: 'This password reset link is invalid, expired, or has already been used.',
    });
  }
  return res.json({ valid: true, minLength: 8, maxLength: 72 });
});

router.post('/auth/reset-password', resetLimit, async (req, res, next) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!token) {
      return res.status(400).json({ error: 'Password reset token is required.' });
    }
    if (newPassword.length < 8 || newPassword.length > 72) {
      return res.status(400).json({ error: 'New password must be between 8 and 72 characters.' });
    }

    const row = findActiveResetRow(token, 'USER');
    if (!row) {
      return res.status(400).json({
        error: 'This password reset link is invalid, expired, or has already been used.',
      });
    }

    const user = get('SELECT id, role, organization_id, active FROM users WHERE id=?', [row.subject_id]);
    if (!user || !user.active) {
      return res.status(400).json({ error: 'Account is inactive or unavailable.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    const now = Date.now();
    atomic(() => {
      run(
        'UPDATE password_resets SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>?',
        [now, row.id, now]
      );
      if (db.getRowsModified() !== 1) {
        const err = new Error('This password reset link is invalid, expired, or has already been used.');
        err.statusCode = 400;
        throw err;
      }
      run('UPDATE users SET password_hash=? WHERE id=?', [passwordHash, user.id]);
    });

    audit(
      'PASSWORD_RESET_COMPLETED',
      { userId: user.id, role: user.role, organizationId: user.organization_id || null },
      { resetId: row.id }
    );

    return res.json({
      ok: true,
      message: 'Your password has been reset. You can now sign in with your new password.',
    });
  } catch (e) {
    next(e);
  }
});

router.post('/patient/forgot-password', forgotLimit, async (req, res, next) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const accountId = String(req.body?.account || '').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }

    const emailStatus = getEmailProviderStatus();
    if (!emailStatus.configured && emailStatus.environment === 'production') {
      return res.status(503).json({
        error:
          'Password reset email delivery is not configured (configure SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY + EMAIL_FROM).',
      });
    }

    const rows = await adapter.read();
    const matchingSourceRows = rows.filter(
      (r) => typeof r.email === 'string' && r.email.trim().toLowerCase() === email && r.emailVerified === true
    );

    if (matchingSourceRows.length > 0) {
      const portalOrigin = resolveSafePortalOrigin(
        req.body?.portalOrigin,
        process.env.PUBLIC_APP_URL || 'http://localhost:5174'
      );
      const candidates = accountId
        ? all('SELECT * FROM patient_accounts WHERE id=? AND password IS NOT NULL', [accountId])
        : all('SELECT * FROM patient_accounts WHERE password IS NOT NULL ORDER BY activated_at DESC');

      for (const acct of candidates) {
        const matchedSource = matchingSourceRows.find(
          (src) => recipientFor(acct.org, src.id) === acct.recipient
        );
        if (matchedSource) {
          await issueResetForSubject({
            subjectType: 'PATIENT',
            subjectId: acct.id,
            toEmail: matchedSource.email.trim(),
            portalOrigin,
            portalName: 'Aarogyan Patient Wallet',
            actor: { userId: acct.id, role: 'PATIENT', organizationId: acct.org },
          });
          break;
        }
      }
    }

    return res.json({
      ok: true,
      message: GENERIC_CONFIRM_MSG,
      configured: emailStatus.configured,
      provider: emailStatus.provider,
    });
  } catch (e) {
    next(e);
  }
});

router.get('/patient/reset-password/validate', resetLimit, (req, res) => {
  const row = findActiveResetRow(req.query?.token, 'PATIENT');
  if (!row) {
    return res.status(400).json({
      valid: false,
      error: 'This password reset link is invalid, expired, or has already been used.',
    });
  }
  const acct = get('SELECT id, password FROM patient_accounts WHERE id=?', [row.subject_id]);
  if (!acct || !acct.password) {
    return res.status(400).json({
      valid: false,
      error: 'This password reset link is invalid, expired, or has already been used.',
    });
  }
  return res.json({ valid: true, minLength: 12, maxLength: 72 });
});

router.post('/patient/reset-password', resetLimit, async (req, res, next) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (!token) {
      return res.status(400).json({ error: 'Password reset token is required.' });
    }
    if (newPassword.length < 12 || newPassword.length > 72) {
      return res.status(400).json({ error: 'New account password must be between 12 and 72 characters.' });
    }

    const row = findActiveResetRow(token, 'PATIENT');
    if (!row) {
      return res.status(400).json({
        error: 'This password reset link is invalid, expired, or has already been used.',
      });
    }

    const acct = get('SELECT id, org, password FROM patient_accounts WHERE id=?', [row.subject_id]);
    if (!acct || !acct.password) {
      return res.status(400).json({ error: 'Patient account is not activated.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const now = Date.now();
    atomic(() => {
      run(
        'UPDATE password_resets SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>?',
        [now, row.id, now]
      );
      if (db.getRowsModified() !== 1) {
        const err = new Error('This password reset link is invalid, expired, or has already been used.');
        err.statusCode = 400;
        throw err;
      }
      run('UPDATE patient_accounts SET password=? WHERE id=?', [passwordHash, acct.id]);
    });

    audit(
      'PATIENT_PASSWORD_RESET_COMPLETED',
      { userId: acct.id, role: 'PATIENT', organizationId: acct.org },
      { resetId: row.id }
    );

    return res.json({
      ok: true,
      accountId: acct.id,
      message: 'Your Patient Wallet account password has been reset. Sign in with your Account ID and new password.',
    });
  } catch (e) {
    next(e);
  }
});

export default router;
