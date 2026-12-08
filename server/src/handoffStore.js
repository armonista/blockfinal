import { randomBytes } from 'node:crypto';

const handoffs = new Map();
const TTL_MS = 10 * 60 * 1000;

function cleanup() {
  const now = Date.now();
  for (const [token, item] of handoffs) {
    if (item.expiresAt <= now) handoffs.delete(token);
  }
}

export function createCredentialHandoff(credential, { patientAccountId, organizationId, ttlMs = TTL_MS } = {}) {
  cleanup();
  if (!patientAccountId || !organizationId) {
    throw new Error('Patient-bound handoff requires patientAccountId and organizationId.');
  }
  const token = randomBytes(24).toString('base64url');
  const expiresAt = Date.now() + Number(ttlMs);
  handoffs.set(token, {
    credential,
    patientAccountId: String(patientAccountId),
    organizationId: String(organizationId),
    expiresAt,
  });
  return {
    code: `aarogyan-claim:${token}`,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

export function claimCredentialHandoff(token, requestingPatientAccountId) {
  cleanup();
  const item = handoffs.get(token);
  if (!item) {
    return { ok: false, status: 404, error: 'QR handoff expired, already used, or invalid.' };
  }
  if (!requestingPatientAccountId || String(item.patientAccountId) !== String(requestingPatientAccountId)) {
    return { ok: false, status: 403, error: 'This QR handoff belongs to a different patient account.' };
  }
  handoffs.delete(token);
  return { ok: true, credential: item.credential, organizationId: item.organizationId };
}
