import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 4099;
const BASE = `http://127.0.0.1:${PORT}`;

// Use a temporary copy of database? No, server uses server/data/aarogyan.sqlite;
// let's backup & restore aarogyan.sqlite around the test so we leave the user's DB clean!
const dbFile = path.resolve('server/data/aarogyan.sqlite');
const backupFile = path.resolve('server/data/aarogyan.sqlite.testbak');
if (fs.existsSync(dbFile)) fs.copyFileSync(dbFile, backupFile);

const server = spawn(process.execPath, ['server/src/index.js'], {
  env: { ...process.env, PORT: String(PORT), DEMO_MODE: 'true' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function waitForHealth() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test API server did not start in time');
}

async function json(url, options = {}) {
  const r = await fetch(`${BASE}${url}`, options);
  const body = await r.json().catch(() => ({}));
  return { r, body };
}

try {
  await waitForHealth();
  console.log('Test API server ready on', BASE);

  // 1. Run existing regression-api.mjs against test server
  const { spawnSync } = await import('node:child_process');
  const regRes = spawnSync(process.execPath, ['scripts/regression-api.mjs'], {
    env: { ...process.env, AAROGYAN_API_URL: BASE },
    stdio: 'inherit',
  });
  assert.equal(regRes.status, 0, 'Existing regression-api.mjs failed');

  // 2. Authenticate Researcher & Hospital
  const resLogin = await json('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'researcher@aarogyan.local', password: 'Research@123' }),
  });
  assert.equal(resLogin.r.ok, true);
  const resToken = resLogin.body.token;

  const hospLogin = await json('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'hospital@aarogyan.local', password: 'Hospital@123' }),
  });
  assert.equal(hospLogin.r.ok, true);
  const hospToken = hospLogin.body.token;

  // 3. Schema endpoint
  const schema = await json('/api/criteria/schema');
  assert.equal(schema.r.ok, true);
  assert.equal(schema.body.criteriaSchemaVersion, 2);
  assert.ok(schema.body.attributes.some((a) => a.id === 'hba1c_percent' && a.support === 'zk_verifiable'));
  assert.ok(schema.body.attributes.some((a) => a.id === 'custom_human_review' && a.support === 'review_only'));

  // 4. Create v2 Trial as DRAFT -> Edit Draft -> Publish Rev 1
  const draftCriteria = {
    schemaVersion: 2,
    rootOperator: 'AND',
    groups: [
      {
        id: 'g1',
        label: 'Inclusion',
        operator: 'AND',
        rules: [
          { attributeId: 'age_years', operator: 'between', min: 20, max: 60 },
          { attributeId: 'hba1c_percent', operator: '<=', value: 9.0 },
          { attributeId: 'pregnant', operator: 'is_false' },
        ],
      },
    ],
  };

  const created = await json('/api/trials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resToken}` },
    body: JSON.stringify({
      title: 'V2 Versioning Test Trial',
      sponsor: 'AAROGYAN QA',
      protocolDescription: 'Draft protocol',
      publishNow: false,
      criteria: draftCriteria,
    }),
  });
  assert.equal(created.r.status, 201, created.body?.error);
  const trialId = created.body.id;
  assert.equal(created.body.schemaVersion, 2);
  assert.equal(created.body.activeRevision.status, 'DRAFT');

  // Edit draft
  const updatedDraftCriteria = structuredClone(draftCriteria);
  updatedDraftCriteria.groups[0].rules[0].max = 65;
  const upd = await json(`/api/trials/${trialId}/revisions/1`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resToken}` },
    body: JSON.stringify({ protocolDescription: 'Updated protocol', criteria: updatedDraftCriteria }),
  });
  assert.equal(upd.r.ok, true);
  assert.equal(upd.body.status, 'DRAFT');

  // Publish Rev 1
  const pub1 = await json(`/api/trials/${trialId}/revisions/1/publish`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${resToken}` },
  });
  assert.equal(pub1.r.ok, true);
  assert.equal(pub1.body.status, 'PUBLISHED');

  // Attempt to mutate published Rev 1 -> MUST fail 409
  const mutPub = await json(`/api/trials/${trialId}/revisions/1`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resToken}` },
    body: JSON.stringify({ criteria: draftCriteria }),
  });
  assert.equal(mutPub.r.status, 409, 'Published revision must be immutable');

  // 5. Create & Publish Rev 2 with a Human Review rule
  const rev2Criteria = structuredClone(updatedDraftCriteria);
  rev2Criteria.groups.push({
    id: 'g2',
    label: 'Coordinator Review',
    operator: 'AND',
    rules: [{ attributeId: 'custom_human_review', note: 'Verify signed consent' }],
  });
  const rev2 = await json(`/api/trials/${trialId}/revisions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resToken}` },
    body: JSON.stringify({ publishNow: true, criteria: rev2Criteria }),
  });
  assert.equal(rev2.r.status, 201);
  assert.equal(rev2.body.revision, 2);
  assert.equal(rev2.body.hasReviewRules, true);

  // 6. Issue v2 Hospital Credential & Claim
  const credRes = await json('/api/hospital/credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hospToken}` },
    body: JSON.stringify({
      patientReference: 'V2-QA-001',
      patientName: 'QA Patient',
      age: 40,
      fastingGlucoseMgDl: 112,
      diagnosisCode: 101,
      hba1c: 7.1,
      bmi: 24.0,
      sex: 'Female',
      pregnantStatus: 'false',
      cancerStatus: 'false',
      labDate: '2026-12-01',
      validityDays: 30,
    }),
  });
  assert.equal(credRes.r.status, 201);
  const credentialId = credRes.body.credentialSubject.credentialId;
  const statusRes = await json(`/api/credentials/${encodeURIComponent(credentialId)}/status`);
  assert.equal(statusRes.r.ok, true);
  assert.equal(statusRes.body.credentialSchemaVersion, 2);
  const commitment = statusRes.body.credentialCommitment;

  // 7. Submit Match for Rev 1 -> VERIFIED_ELIGIBLE
  const m1 = await json('/api/matches/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      schemaVersion: 2,
      trialId,
      revision: 1,
      credentialId,
      ephemeralPatient: '0x1111111111111111111111111111111111111111',
      proof: { demo: true },
      publicSignals: [
        commitment,
        String(trialId),
        '1',
        pub1.body.criteriaHashField,
        pub1.body.rulesCommitment,
      ],
      mode: 'demo',
    }),
  });
  assert.equal(m1.r.ok, true, m1.body?.error);
  assert.equal(m1.body.eligibilityStatus, 'VERIFIED_ELIGIBLE');

  // 8. Submit Match with tampered rulesCommitment -> rejected 400
  const mTamper = await json('/api/matches/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      schemaVersion: 2,
      trialId,
      revision: 1,
      credentialId,
      ephemeralPatient: '0x2222222222222222222222222222222222222222',
      proof: { demo: true },
      publicSignals: [commitment, String(trialId), '1', pub1.body.criteriaHashField, '999999'],
      mode: 'demo',
    }),
  });
  assert.equal(mTamper.r.status, 400);

  // 9. Submit Match for Rev 2 (includes review rule) -> REQUIRES_HUMAN_REVIEW (never VERIFIED_ELIGIBLE)
  const m2 = await json('/api/matches/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      schemaVersion: 2,
      trialId,
      revision: 2,
      credentialId,
      ephemeralPatient: '0x3333333333333333333333333333333333333333',
      proof: { demo: true },
      publicSignals: [
        commitment,
        String(trialId),
        '2',
        rev2.body.criteriaHashField,
        rev2.body.rulesCommitment,
      ],
      mode: 'demo',
    }),
  });
  assert.equal(m2.r.ok, true, m2.body?.error);
  assert.equal(m2.body.eligibilityStatus, 'REQUIRES_HUMAN_REVIEW');

  // 10. Reject v2 credential against Legacy v1 trial #1001
  const mLegacyMismatch = await json('/api/matches/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      schemaVersion: 1,
      trialId: 1001,
      credentialId,
      ephemeralPatient: '0x4444444444444444444444444444444444444444',
      proof: { demo: true },
      publicSignals: [commitment, '18', '65', '70', '140', '101', '1001'],
      mode: 'demo',
    }),
  });
  assert.equal(mLegacyMismatch.r.status, 400);

  console.log('\nPASS: All Schema v2 API versioning, immutability, and match verification tests passed!');
} finally {
  server.kill();
  await new Promise((r) => setTimeout(r, 300));
  if (fs.existsSync(backupFile)) {
    fs.copyFileSync(backupFile, dbFile);
    fs.unlinkSync(backupFile);
  }
}
