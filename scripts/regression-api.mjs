const BASE = process.env.AAROGYAN_API_URL || 'http://localhost:4000';
let pass = 0;
let fail = 0;

function report(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  ok ? pass++ : fail++;
}

async function json(url, options = {}) {
  const r = await fetch(BASE + url, options);
  const body = await r.json().catch(() => ({}));
  return { r, body };
}

async function login(email, password, role) {
  const { r, body } = await json('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  report(`${role} login`, r.ok && body.user?.role === role, r.ok ? '' : body.error);
  return body.token;
}

try {
  const health = await json('/api/health');
  report('API health', health.r.ok && health.body.ok === true);

  const admin = await login('admin@aarogyan.local', 'Admin@123', 'ADMIN');
  const hospital = await login('hospital@aarogyan.local', 'Hospital@123', 'HOSPITAL');
  const researcher = await login('researcher@aarogyan.local', 'Research@123', 'RESEARCHER');

  if (admin) {
    const x = await json('/api/admin/summary', { headers: { Authorization: `Bearer ${admin}` } });
    report('Admin summary', x.r.ok);
  }

  let credentialId;
  if (hospital) {
    // 1. Unbound manual credential issuance must NOT emit an unrestricted bearer handoffCode
    const unbound = await json('/api/hospital/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hospital}` },
      body: JSON.stringify({
        patientReference: 'REGRESSION-PATIENT',
        patientName: 'Regression Patient',
        age: 36,
        biomarker: 110,
        diagnosisCode: 103,
        validityDays: 7,
      }),
    });
    credentialId = unbound.body?.credentialSubject?.credentialId;
    report(
      'Hospital credential issuance without patient binding disables bearer handoff',
      unbound.r.status === 201 && !!credentialId && unbound.body?.handoffCode === null,
      unbound.body?.error
    );

    // 2. Patient-bound invitation, activation, and claim flow (only runs email dispatch in local preview mode)
    const emailStatus = await json('/api/hospital/email-status', {
      headers: { Authorization: `Bearer ${hospital}` },
    });

    if (emailStatus.r.ok && emailStatus.body?.configured === false) {
      const search = await json('/api/hospital/cohort/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hospital}` },
        body: JSON.stringify({
          operator: 'AND',
          groups: [
            {
              operator: 'AND',
              rules: [
                { field: 'diagnosis', op: 'eq', value: 'E11.9', system: 'http://hl7.org/fhir/sid/icd-10-cm' },
              ],
            },
          ],
        }),
      });
      const readyRows = (search.body?.rows || []).filter((r) => r.status === 'ready');
      report('Cohort search returns verified candidates', search.r.ok && readyRows.length >= 2, search.body?.error);

      if (readyRows.length >= 2) {
        const p1 = readyRows[0].id;
        const p2 = readyRows[1].id;
        const prep = await json(`/api/hospital/cohort/${search.body.batch}/issue`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hospital}` },
          body: JSON.stringify({ selected: [p1, p2] }),
        });
        const r1 = prep.body?.find((x) => x.patient === p1);
        const r2 = prep.body?.find((x) => x.patient === p2);

        if (r1?.emailPreview?.activationCode && r2?.emailPreview?.activationCode) {
          const badCode = await json('/api/patient/activate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ account: r1.account, activation: 'invalid-code', password: 'PatientStrongPass!123' }),
          });
          report('Invalid activation code rejected', badCode.r.status === 400);

          const act1 = await json('/api/patient/activate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              account: r1.account,
              activation: r1.emailPreview.activationCode,
              password: 'PatientStrongPass!123',
            }),
          });
          report('Patient activation succeeds', act1.r.ok && act1.body?.activated === true, act1.body?.error);

          const replayAct = await json('/api/patient/activate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              account: r1.account,
              activation: r1.emailPreview.activationCode,
              password: 'PatientStrongPass!123',
            }),
          });
          report('Consumed activation code cannot be reused', replayAct.r.status === 400);

          await json('/api/patient/activate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              account: r2.account,
              activation: r2.emailPreview.activationCode,
              password: 'PatientStrongPass!456',
            }),
          });

          const p1Login = await json('/api/patient/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ account: r1.account, password: 'PatientStrongPass!123' }),
          });
          const p2Login = await json('/api/patient/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ account: r2.account, password: 'PatientStrongPass!456' }),
          });
          const p1Token = p1Login.body?.token;
          const p2Token = p2Login.body?.token;
          report('Patient login with chosen password', p1Login.r.ok && !!p1Token && !!p2Token);

          // Wrong patient cannot accept r1's invitation
          const wrongAccept = await json(`/api/patient/invitations/${r1.invitation}/accept`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${p2Token}` },
          });
          report('Wrong patient cannot accept invitation', wrongAccept.r.status === 400);

          const accept1 = await json(`/api/patient/invitations/${r1.invitation}/accept`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${p1Token}` },
          });
          const issueBatch = await json(`/api/hospital/batches/${search.body.batch}/issue`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${hospital}` },
          });
          report(
            'Accept invitation and issue credential',
            accept1.r.ok && issueBatch.r.ok && issueBatch.body?.some((x) => x.id === r1.invitation && x.status === 'ISSUED')
          );

          const tok1 = await json(`/api/patient/invitations/${r1.invitation}/token`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${p1Token}` },
          });
          const claim1 = await json(`/api/patient/invitations/${r1.invitation}/claim`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p1Token}` },
            body: JSON.stringify({ token: tok1.body?.token }),
          });
          const ack1 = await json(`/api/patient/invitations/${r1.invitation}/ack`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p1Token}` },
            body: JSON.stringify({ credentialId: claim1.body?.credentialSubject?.credentialId }),
          });
          const replayClaim = await json(`/api/patient/invitations/${r1.invitation}/token`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${p1Token}` },
          });
          report(
            'Authenticated invitation claim & replay rejection',
            tok1.r.ok && claim1.r.ok && ack1.r.ok && replayClaim.r.status === 400
          );

          // 3. Patient-bound manual QR handoff checks
          const boundQr = await json('/api/hospital/credentials', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hospital}` },
            body: JSON.stringify({
              patientAccountId: r1.account,
              patientReference: 'REGRESSION-BOUND-QR',
              patientName: 'Regression Patient',
              age: 36,
              biomarker: 110,
              diagnosisCode: 103,
              validityDays: 7,
            }),
          });
          const qrToken = boundQr.body?.handoffCode?.replace(/^aarogyan-claim:/, '');
          report('Patient-bound QR issuance', boundQr.r.status === 201 && !!qrToken);

          if (qrToken) {
            const unauthClaim = await json(`/api/hospital/handoffs/${encodeURIComponent(qrToken)}/claim`, {
              method: 'POST',
            });
            report('Unauthenticated QR handoff claim rejected', unauthClaim.r.status === 401);

            const wrongPatientClaim = await json(`/api/hospital/handoffs/${encodeURIComponent(qrToken)}/claim`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${p2Token}` },
            });
            report('Wrong-patient QR handoff claim rejected', wrongPatientClaim.r.status === 403);

            const rightPatientClaim = await json(`/api/hospital/handoffs/${encodeURIComponent(qrToken)}/claim`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${p1Token}` },
            });
            report(
              'Patient-bound one-time QR claim',
              rightPatientClaim.r.ok &&
                rightPatientClaim.body?.credentialSubject?.credentialId === boundQr.body?.credentialSubject?.credentialId,
              rightPatientClaim.body?.error
            );

            const reusedQrClaim = await json(`/api/hospital/handoffs/${encodeURIComponent(qrToken)}/claim`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${p1Token}` },
            });
            report('Patient-bound QR claim cannot be reused', reusedQrClaim.r.status === 404);
          }
        }
      }
    }
  }

  if (credentialId) {
    const x = await json(`/api/credentials/${encodeURIComponent(credentialId)}/status`);
    report('Credential registry status', x.r.ok && x.body?.status === 'ACTIVE');
  }

  if (researcher) {
    const stamp = Date.now();
    const x = await json('/api/trials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${researcher}` },
      body: JSON.stringify({
        title: `Regression Trial ${stamp}`,
        sponsor: 'AAROGYAN Regression',
        minAge: 30,
        maxAge: 50,
        minBiomarker: 100,
        maxBiomarker: 130,
        requiredDiagnosis: 103,
      }),
    });
    report('Researcher trial creation', x.r.status === 201 && !!x.body?.id, x.body?.error);
    const m = await json('/api/matches', { headers: { Authorization: `Bearer ${researcher}` } });
    report('Researcher anonymous-match access', m.r.ok && Array.isArray(m.body), m.body?.error);
  }

  // 4. Generic forgot-password confirmation & reset-token negative validation
  const forgotKnown = await json('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'hospital@aarogyan.local' }),
  });
  const forgotUnknown = await json('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'nonexistent.user@aarogyan.example' }),
  });
  report(
    'Forgot-password returns generic message without account enumeration',
    forgotKnown.r.ok &&
      forgotUnknown.r.ok &&
      forgotKnown.body?.message === forgotUnknown.body?.message
  );

  const badStaffToken = await json('/api/auth/reset-password/validate?token=invalid-reset-token-00000000');
  const badStaffReset = await json('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'invalid-reset-token-00000000', newPassword: 'ValidResetPass!123' }),
  });
  report(
    'Invalid staff password reset token rejected',
    badStaffToken.r.status === 400 && badStaffReset.r.status === 400
  );

  const forgotPatient = await json('/api/patient/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'nonexistent.patient@aarogyan.example' }),
  });
  const badPatientToken = await json('/api/patient/reset-password/validate?token=invalid-reset-token-00000000');
  report(
    'Patient forgot-password generic & invalid reset token rejected',
    forgotPatient.r.ok && forgotPatient.body?.message === forgotKnown.body?.message && badPatientToken.r.status === 400
  );
} catch (e) {
  report('Regression script execution', false, e.message);
}

console.log(`\n${pass} passed, ${fail} failed.`);
if (fail) process.exit(1);
