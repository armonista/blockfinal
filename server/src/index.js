import invitationRoutes from './invitations.js';
import passwordResetRoutes from './passwordReset.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { z } from 'zod';
import {
  ATTRIBUTE_REGISTRY,
  CRITERIA_SCHEMA_VERSION,
  MAX_ZK_GROUPS,
  MAX_ZK_RULES,
  compileCriteriaForCircuit,
  hashCriteria,
  normalizeAndValidateCriteria,
} from '../../apps/shared/criteria.js';
import { config } from './config.js';
import {
  createTrial,
  createTrialRevision,
  getTrial,
  getTrialRevision,
  listTrialRevisions,
  listTrials,
  publishTrialRevision,
  updateDraftRevision,
} from './store.js';
import { hospitalProfile, issueDemoCredential, issueHospitalCredential } from './issuer.js';
import { getCredentialMetadata, listCredentialMetadata, revokeCredential } from './credentialStore.js';
import { submitProofOnChain, submitProofV2OnChain } from './chain.js';
import { createCredentialHandoff, claimCredentialHandoff } from './handoffStore.js';
import { computeRulesCommitment } from './zkPoseidon.js';
import adminRoutes from './routes/admin.js';
import { login, requireApprovedRole, requireAuth, requireRole } from './auth.js';
import { run, all, get, audit, dbPath } from './database.js';

const app = express();
app.use(helmet());
app.use(cors({ origin: true }));
app.use(express.json({ limit: '250kb', verify: (req, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));

const legacyTrialSchema = z
  .object({
    title: z.string().min(3).max(120),
    sponsor: z.string().min(2).max(120),
    protocolDescription: z.string().max(1000).optional(),
    minAge: z.number().int().min(0).max(120),
    maxAge: z.number().int().min(0).max(120),
    minBiomarker: z.number().int().min(0).max(65535),
    maxBiomarker: z.number().int().min(0).max(65535),
    requiredDiagnosis: z.number().int().min(0).max(65535),
  })
  .refine((v) => v.minAge <= v.maxAge, 'Invalid age range')
  .refine((v) => v.minBiomarker <= v.maxBiomarker, 'Invalid biomarker range');

const v2TrialSchema = z.object({
  title: z.string().min(3).max(120),
  sponsor: z.string().min(2).max(120),
  protocolDescription: z.string().max(1000).default(''),
  publishNow: z.boolean().default(true),
  criteria: z.any(),
});

const revisionSchema = z.object({
  protocolDescription: z.string().max(1000).optional(),
  publishNow: z.boolean().default(false),
  criteria: z.any(),
});

const issueDemoSchema = z.object({
  age: z.number().int().min(0).max(120).optional(),
  biomarker: z.number().int().min(0).max(65535).optional(),
  fastingGlucoseMgDl: z.number().int().min(0).max(2000).optional(),
  diagnosisCode: z.number().int().min(0).max(65535).optional(),
  hba1c: z.number().min(0).max(30).nullable().optional(),
  bmi: z.number().min(0).max(100).nullable().optional(),
  sex: z.enum(['', 'Female', 'Male', 'Intersex', 'Other', 'Prefer not to say']).optional(),
  pregnantStatus: z.enum(['unknown', 'true', 'false']).optional(),
  cancerStatus: z.enum(['unknown', 'true', 'false']).optional(),
  labDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  salt: z.string().regex(/^\d+$/).max(70).optional(),
});

const hospitalIssueSchema = z
  .object({
    patientAccountId: z
      .union([z.string().trim().max(120), z.literal(''), z.null()])
      .optional()
      .transform((v) => (v === '' ? undefined : v ?? undefined)),
    patientReference: z.string().min(2).max(80),
    patientName: z.string().min(2).max(120),
    age: z.number().int().min(0).max(120),
    biomarker: z.number().int().min(0).max(2000).optional(),
    fastingGlucoseMgDl: z.number().int().min(0).max(2000).optional(),
    diagnosisCode: z.number().int().min(0).max(65535),
    validityDays: z.number().int().min(1).max(3650).default(365),
    sex: z.enum(['', 'Female', 'Male', 'Intersex', 'Other', 'Prefer not to say']).default(''),
    region: z.string().trim().max(120).default(''),
    citizenship: z.string().trim().max(120).default(''),
    hba1c: z.number().min(0).max(30).nullable().default(null),
    bmi: z.number().min(0).max(100).nullable().default(null),
    pregnantStatus: z.enum(['unknown', 'true', 'false']).optional(),
    cancerStatus: z.enum(['unknown', 'true', 'false']).optional(),
    pregnant: z.boolean().default(false),
    cancer: z.boolean().default(false),
    labDate: z
      .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()])
      .optional()
      .transform((v) => (v === '' ? null : v ?? null)),
  })
  .refine(
    (v) => v.fastingGlucoseMgDl != null || v.biomarker != null,
    'fastingGlucoseMgDl (or legacy biomarker) is required'
  );

const revokeSchema = z.object({ reason: z.string().min(3).max(200).default('Revoked by issuer') });

const matchSchema = z.object({
  trialId: z.number().int().positive(),
  revision: z.number().int().positive().optional(),
  schemaVersion: z.number().int().min(1).max(2).optional(),
  ephemeralPatient: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  credentialId: z.string().min(1).optional(),
  proof: z.any(),
  publicSignals: z.array(z.string()).min(5).max(7),
  mode: z.enum(['zk', 'demo']).default('zk'),
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const result = await login(email, password);
    if (!result) return res.status(401).json({ error: 'Invalid email or password' });
    if (result.blocked) return res.status(403).json({ error: `Organization is ${result.status}` });
    audit('LOGIN_SUCCESS', result.user, { email: result.user.email });
    res.json(result);
  } catch (e) {
    next(e);
  }
});

app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: req.user }));
app.use('/api/admin', adminRoutes);
app.use('/api', passwordResetRoutes);
app.use('/api', invitationRoutes);
app.get('/api/health', (_req, res) =>
  res.json({ ok: true, service: 'aarogyan-api', demoMode: config.demoMode, database: dbPath() })
);

app.get('/api/criteria/schema', (_req, res) =>
  res.json({
    criteriaSchemaVersion: CRITERIA_SCHEMA_VERSION,
    bounds: { maxZkRules: MAX_ZK_RULES, maxZkGroups: MAX_ZK_GROUPS },
    attributes: ATTRIBUTE_REGISTRY,
  })
);

const hospitalGuard = requireApprovedRole('HOSPITAL', 'HOSPITAL');
const researcherGuard = requireApprovedRole('RESEARCHER', 'RESEARCH_ORG');

app.get('/api/hospital/profile', ...hospitalGuard, (req, res) => res.json(hospitalProfile(req.organization)));
app.get('/api/hospital/credentials', ...hospitalGuard, async (req, res, next) => {
  try {
    res.json(await listCredentialMetadata(req.organization.id));
  } catch (e) {
    next(e);
  }
});

app.post('/api/hospital/credentials', ...hospitalGuard, async (req, res, next) => {
  try {
    const input = hospitalIssueSchema.parse(req.body);
    let targetAccount = null;
    if (input.patientAccountId) {
      targetAccount = get('SELECT id, org, password FROM patient_accounts WHERE id=? AND org=?', [
        input.patientAccountId,
        req.organization.id,
      ]);
      if (!targetAccount) {
        return res.status(400).json({ error: 'Target patient Account ID was not found for your hospital organization.' });
      }
      if (!targetAccount.password) {
        return res.status(400).json({ error: 'Target patient account must be activated before generating a QR claim.' });
      }
    }

    const credential = await issueHospitalCredential(input, req.organization, req.user);
    if (targetAccount) {
      const handoff = createCredentialHandoff(credential, {
        patientAccountId: targetAccount.id,
        organizationId: req.organization.id,
      });
      return res.status(201).json({
        ...credential,
        handoffCode: handoff.code,
        handoffExpiresAt: handoff.expiresAt,
        boundToAccountId: targetAccount.id,
      });
    }

    return res.status(201).json({
      ...credential,
      handoffCode: null,
      handoffExpiresAt: null,
      boundToAccountId: null,
      handoffDisabledReason:
        'Unbound bearer QR handoffs are disabled. Provide an activated Patient Account ID to create a patient-bound claim QR, or use Download JSON / Cohort Invitations.',
    });
  } catch (e) {
    next(e);
  }
});

app.post('/api/hospital/handoffs/:token/claim', ...requireRole('PATIENT'), async (req, res, next) => {
  try {
    const claimed = claimCredentialHandoff(req.params.token, req.user.userId);
    if (!claimed.ok) {
      return res.status(claimed.status).json({ error: claimed.error });
    }
    const credId = claimed.credential?.credentialSubject?.credentialId;
    if (credId) {
      const meta = await getCredentialMetadata(credId);
      if (!meta || meta.status !== 'ACTIVE' || Date.parse(meta.expiresAt) <= Date.now()) {
        return res.status(400).json({ error: 'Credential is revoked, expired, or unavailable.' });
      }
    }
    res.json(claimed.credential);
  } catch (e) {
    next(e);
  }
});

app.post('/api/hospital/credentials/:id/revoke', ...hospitalGuard, async (req, res, next) => {
  try {
    const { reason } = revokeSchema.parse(req.body || {});
    const item = await revokeCredential(req.params.id, reason, req.user);
    if (!item) return res.status(404).json({ error: 'Credential not found' });
    res.json(item);
  } catch (e) {
    next(e);
  }
});

app.get('/api/credentials/:id/status', async (req, res, next) => {
  try {
    const item = await getCredentialMetadata(req.params.id);
    if (!item) return res.status(404).json({ error: 'Credential not found' });
    res.json({
      payloadHash: item.payloadHash,
      credentialId: item.credentialId,
      status: item.status,
      credentialSchemaVersion: item.credentialSchemaVersion,
      presentMask: item.presentMask,
      credentialCommitment: item.credentialCommitment,
      issuerName: item.issuerName,
      issuerOrganizationId: item.organizationId,
      issuerHospitalId: item.issuerHospitalId,
      issuedAt: item.issuedAt,
      expiresAt: item.expiresAt,
      revokedAt: item.revokedAt || null,
      revocationReason: item.revocationReason || null,
    });
  } catch (e) {
    next(e);
  }
});

app.get('/api/trials', async (_req, res, next) => {
  try {
    res.json(await listTrials());
  } catch (e) {
    next(e);
  }
});

app.get('/api/trials/:id/revisions', async (req, res, next) => {
  try {
    const trial = await getTrial(req.params.id);
    if (!trial) return res.status(404).json({ error: 'Trial not found' });
    res.json(await listTrialRevisions(req.params.id));
  } catch (e) {
    next(e);
  }
});

app.get('/api/trials/:id/revisions/:rev', async (req, res, next) => {
  try {
    const item = await getTrialRevision(req.params.id, req.params.rev);
    if (!item) return res.status(404).json({ error: 'Trial revision not found' });
    res.json(item);
  } catch (e) {
    next(e);
  }
});

app.post('/api/trials', ...researcherGuard, async (req, res, next) => {
  try {
    if (req.body && req.body.criteria) {
      const parsed = v2TrialSchema.parse(req.body);
      return res.status(201).json(await createTrial(parsed, req.user));
    }
    const parsed = legacyTrialSchema.parse(req.body);
    return res.status(201).json(await createTrial(parsed, req.user));
  } catch (e) {
    if (!e?.statusCode && /must|not supported|cannot|invalid|at most|required/i.test(e?.message || '')) {
      e.statusCode = 400;
    }
    next(e);
  }
});

app.post('/api/trials/:id/revisions', ...researcherGuard, async (req, res, next) => {
  try {
    const parsed = revisionSchema.parse(req.body);
    const rev = await createTrialRevision(Number(req.params.id), parsed, req.user);
    res.status(201).json(rev);
  } catch (e) {
    if (!e?.statusCode && /must|not supported|cannot|invalid|at most|required/i.test(e?.message || '')) {
      e.statusCode = 400;
    }
    next(e);
  }
});

app.put('/api/trials/:id/revisions/:rev', ...researcherGuard, async (req, res, next) => {
  try {
    const parsed = revisionSchema.parse(req.body);
    const rev = await updateDraftRevision(Number(req.params.id), Number(req.params.rev), parsed, req.user);
    res.json(rev);
  } catch (e) {
    if (!e?.statusCode && /must|not supported|cannot|invalid|at most|required/i.test(e?.message || '')) {
      e.statusCode = 400;
    }
    next(e);
  }
});

app.post('/api/trials/:id/revisions/:rev/publish', ...researcherGuard, async (req, res, next) => {
  try {
    const rev = await publishTrialRevision(Number(req.params.id), Number(req.params.rev), req.user);
    res.json(rev);
  } catch (e) {
    next(e);
  }
});

app.post('/api/issuer/demo-credential', async (req, res, next) => {
  try {
    res.json(await issueDemoCredential(issueDemoSchema.parse(req.body || {})));
  } catch (e) {
    next(e);
  }
});

app.post('/api/matches/verify', ...requireRole('PATIENT'), async (req, res, next) => {
  try {
    const body = matchSchema.parse(req.body);
    if (!get('SELECT id FROM invitations WHERE account=? AND credential=? AND status=?',[req.user.userId,body.credentialId || "","CLAIMED"])) return res.status(403).json({error:"Credential not claimed by this account"});
    const trial = await getTrial(body.trialId);
    if (!trial) return res.status(404).json({ error: 'Trial not found' });

    const credStatus = body.credentialId ? await getCredentialMetadata(body.credentialId) : null;
    if (!body.credentialId) return res.status(400).json({error:"Registered credential required"});
    if (body.credentialId) {
      if (!credStatus) return res.status(400).json({ error: 'Credential is not registered by an approved hospital' });
      if (credStatus.status !== 'ACTIVE') return res.status(400).json({ error: `Credential status is ${credStatus.status}` });
      if (new Date(credStatus.expiresAt).getTime() <= Date.now()) {
        return res.status(400).json({ error: 'Credential has expired' });
      }
      if (String(credStatus.credentialCommitment) !== String(body.publicSignals[0])) {
        return res.status(400).json({ error: 'ZK credential commitment does not match the hospital-issued credential' });
      }
    }

    const effectiveSchema = body.schemaVersion || (trial.schemaVersion === 2 ? 2 : 1);

    if (effectiveSchema === 1) {
      if (trial.schemaVersion !== 1) {
        return res.status(400).json({ error: 'Legacy v1 proof cannot be submitted for a versioned v2 trial.' });
      }
      if (credStatus && credStatus.credentialSchemaVersion !== 1) {
        return res.status(400).json({
          error: 'Credential is Schema v2; legacy v1 trials require a legacy v1 credential commitment.',
        });
      }
      if (body.publicSignals.length !== 7) {
        return res.status(400).json({ error: 'Legacy v1 proof requires 7 publicSignals.' });
      }

      let match;
      if (body.mode === 'demo') {
        if (!config.demoMode) return res.status(400).json({ error: 'Demo proofs disabled' });
        match = {
          matchId: crypto.randomUUID(),
          trialId: body.trialId,
          trialRevision: 1,
          criteriaHash: null,
          rulesCommitment: null,
          eligibilityStatus: 'LEGACY_V1',
          schemaVersion: 1,
          ephemeralPatient: body.ephemeralPatient,
          credentialCommitment: body.publicSignals[0],
          verifiedAt: new Date().toISOString(),
          verification: 'DEMO_ONLY',
        };
      } else {
        if (config.demoMode) return res.status(400).json({ error: 'Real ZK proof submitted while API is in DEMO_MODE=true' });
        const expected = [
          String(trial.minAge),
          String(trial.maxAge),
          String(trial.minBiomarker),
          String(trial.maxBiomarker),
          String(trial.requiredDiagnosis),
          String(trial.id),
        ];
        if (body.publicSignals.slice(1).some((x, i) => x !== expected[i])) {
          return res.status(400).json({ error: 'Public signals do not match published legacy trial criteria' });
        }
        const chain = await submitProofOnChain(body);
        match = {
          matchId: chain.txHash,
          trialId: body.trialId,
          trialRevision: 1,
          criteriaHash: null,
          rulesCommitment: null,
          eligibilityStatus: 'LEGACY_V1',
          schemaVersion: 1,
          ephemeralPatient: body.ephemeralPatient,
          credentialCommitment: body.publicSignals[0],
          verifiedAt: new Date().toISOString(),
          verification: 'ON_CHAIN',
          ...chain,
        };
      }

      run(
        'INSERT OR REPLACE INTO matches(match_id,trial_id,trial_revision,criteria_hash,rules_commitment,eligibility_status,schema_version,ephemeral_patient,credential_commitment,verified_at,verification,tx_hash,block_number) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [
          match.matchId,
          match.trialId,
          match.trialRevision,
          match.criteriaHash,
          match.rulesCommitment,
          match.eligibilityStatus,
          match.schemaVersion,
          match.ephemeralPatient,
          match.credentialCommitment,
          match.verifiedAt,
          match.verification,
          match.txHash || null,
          match.blockNumber || null,
        ]
      );
      audit('MATCH_VERIFIED', { role: 'PATIENT' }, {
        trialId: match.trialId,
        schemaVersion: 1,
        eligibilityStatus: match.eligibilityStatus,
        verification: match.verification,
        matchId: match.matchId,
      });
      return res.json({ ok: true, ...match });
    }

    // Schema v2 verification path
    if (trial.schemaVersion !== 2) {
      return res.status(400).json({ error: 'Trial uses legacy v1 schema; cannot accept v2 proof.' });
    }
    if (credStatus && credStatus.credentialSchemaVersion !== 2) {
      return res.status(400).json({
        error: 'Credential uses legacy v1 commitment; v2 trials require a v2 hospital credential.',
      });
    }
    if (body.publicSignals.length !== 5) {
      return res.status(400).json({ error: 'Schema v2 proof requires 5 publicSignals.' });
    }

    const revisionNumber = body.revision || trial.activeRevision?.revision;
    if (!revisionNumber) {
      return res.status(400).json({ error: 'Trial revision is required.' });
    }
    const rev = await getTrialRevision(body.trialId, revisionNumber);
    if (!rev || rev.status !== 'PUBLISHED') {
      return res.status(400).json({ error: `Trial revision #${revisionNumber} is not published.` });
    }
    if (rev.zkRuleCount === 0) {
      return res.status(400).json({
        error: 'This revision has no ZK-verifiable rules and requires manual human review only.',
      });
    }

    // Independently recompute canonical criteria hashes & Poseidon rulesCommitment from authoritative DB revision
    const validated = normalizeAndValidateCriteria(rev.criteria);
    const compiled = compileCriteriaForCircuit(validated.criteria);
    const { criteriaHash, criteriaHashField } = hashCriteria(validated.criteria);
    const expectedRulesCommitment = await computeRulesCommitment(compiled, {
      trialId: trial.id,
      revision: rev.revision,
      criteriaHashField,
    });

    if (criteriaHash !== rev.criteriaHash || expectedRulesCommitment !== rev.rulesCommitment) {
      return res.status(500).json({ error: 'Stored trial revision integrity check failed.' });
    }

    const expectedSignals = [
      String(trial.id),
      String(rev.revision),
      String(criteriaHashField),
      String(expectedRulesCommitment),
    ];
    if (body.publicSignals.slice(1).some((x, i) => x !== expectedSignals[i])) {
      return res.status(400).json({
        error: 'Proof public signals do not match the authoritative published trial revision.',
      });
    }

    const eligibilityStatus = validated.hasReviewRules ? 'REQUIRES_HUMAN_REVIEW' : 'VERIFIED_ELIGIBLE';

    let match;
    if (body.mode === 'demo') {
      if (!config.demoMode) return res.status(400).json({ error: 'Demo proofs disabled' });
      match = {
        matchId: crypto.randomUUID(),
        trialId: trial.id,
        trialRevision: rev.revision,
        criteriaHash,
        rulesCommitment: expectedRulesCommitment,
        eligibilityStatus: 'DEMO_ONLY',
        schemaVersion: 2,
        ephemeralPatient: body.ephemeralPatient,
        credentialCommitment: body.publicSignals[0],
        verifiedAt: new Date().toISOString(),
        verification: 'DEMO_ONLY',
      };
    } else {
      if (config.demoMode) {
        return res.status(400).json({ error: 'Real ZK proof submitted while API is in DEMO_MODE=true' });
      }
      const chain = await submitProofV2OnChain({
        trialId: trial.id,
        revision: rev.revision,
        criteriaHashField,
        rulesCommitment: expectedRulesCommitment,
        proof: body.proof,
        publicSignals: body.publicSignals,
        ephemeralPatient: body.ephemeralPatient,
      });
      match = {
        matchId: chain.txHash,
        trialId: trial.id,
        trialRevision: rev.revision,
        criteriaHash,
        rulesCommitment: expectedRulesCommitment,
        eligibilityStatus,
        schemaVersion: 2,
        ephemeralPatient: body.ephemeralPatient,
        credentialCommitment: body.publicSignals[0],
        verifiedAt: new Date().toISOString(),
        verification: 'ON_CHAIN',
        ...chain,
      };
    }

    run(
      'INSERT OR REPLACE INTO matches(match_id,trial_id,trial_revision,criteria_hash,rules_commitment,eligibility_status,schema_version,ephemeral_patient,credential_commitment,verified_at,verification,tx_hash,block_number) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [
        match.matchId,
        match.trialId,
        match.trialRevision,
        match.criteriaHash,
        match.rulesCommitment,
        match.eligibilityStatus,
        match.schemaVersion,
        match.ephemeralPatient,
        match.credentialCommitment,
        match.verifiedAt,
        match.verification,
        match.txHash || null,
        match.blockNumber || null,
      ]
    );
    audit('MATCH_VERIFIED', { role: 'PATIENT' }, {
      trialId: match.trialId,
      trialRevision: match.trialRevision,
      criteriaHash: match.criteriaHash,
      eligibilityStatus: match.eligibilityStatus,
      verification: match.verification,
      matchId: match.matchId,
    });
    res.json({ ok: true, ...match });
  } catch (e) {
    next(e);
  }
});

app.get('/api/matches', ...researcherGuard, (req, res) => {
  const trialId = req.query.trialId ? Number(req.query.trialId) : null;
  const rows = all(
    trialId
      ? 'SELECT m.* FROM matches m JOIN trials t ON t.id=m.trial_id WHERE m.trial_id=? AND t.organization_id=? ORDER BY verified_at DESC'
      : 'SELECT m.* FROM matches m JOIN trials t ON t.id=m.trial_id WHERE t.organization_id=? ORDER BY verified_at DESC',
    trialId ? [trialId,req.organization.id] : [req.organization.id]
  );
  res.json(
    rows.map((m) => ({
      matchId: m.match_id,
      trialId: Number(m.trial_id),
      trialRevision: Number(m.trial_revision || 1),
      criteriaHash: m.criteria_hash || null,
      rulesCommitment: m.rules_commitment || null,
      eligibilityStatus: m.eligibility_status || 'LEGACY_V1',
      schemaVersion: Number(m.schema_version || 1),
      ephemeralPatient: m.ephemeral_patient,

      verifiedAt: m.verified_at,
      verification: m.verification,
      txHash: m.tx_hash,
      blockNumber: m.block_number,
    }))
  );
});

app.use((err, _req, res, _next) => {
  console.error(err);
  if (err?.name === 'ZodError') return res.status(400).json({ error: 'Validation failed', details: err.issues });
  const status = Number(err?.statusCode) || 500;
  res.status(status).json({ error: err?.message || 'Internal server error' });
});

app.listen(config.port, '0.0.0.0', () =>
  console.log(`AAROGYAN API running on http://localhost:${config.port} (demoMode=${config.demoMode})`)
);
