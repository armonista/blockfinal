import { all, get, run, audit } from './database.js';

function map(x) {
  return (
    x && {
      credentialId: x.credential_id,
      organizationId: x.organization_id,
      issuerHospitalId: x.issuer_hospital_id,
      issuerName: x.issuer_name,
      payloadHash: x.payload_hash,
      credentialCommitment: x.credential_commitment,
      credentialSchemaVersion: Number(x.credential_schema_version || 1),
      presentMask: Number(x.present_mask ?? 7),
      issuedAt: x.issued_at,
      expiresAt: x.expires_at,
      status: x.status,
      revokedAt: x.revoked_at || null,
      revocationReason: x.revocation_reason || null,
    }
  );
}

export async function listCredentialMetadata(orgId = null) {
  return all(
    orgId
      ? 'SELECT * FROM credentials WHERE organization_id=? ORDER BY issued_at DESC'
      : 'SELECT * FROM credentials ORDER BY issued_at DESC',
    orgId ? [orgId] : []
  ).map(map);
}

export async function getCredentialMetadata(id) {
  return map(get('SELECT * FROM credentials WHERE credential_id=?', [id]));
}

export async function registerCredentialMetadata(m) {
  run(
    `INSERT INTO credentials(credential_id,organization_id,issuer_hospital_id,issuer_name,payload_hash,credential_commitment,credential_schema_version,present_mask,issued_at,expires_at,status) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    [
      m.credentialId,
      m.organizationId,
      m.issuerHospitalId,
      m.issuerName,
      m.payloadHash,
      m.credentialCommitment,
      Number(m.credentialSchemaVersion || 1),
      Number(m.presentMask ?? 7),
      m.issuedAt,
      m.expiresAt,
      m.status || 'ACTIVE',
    ]
  );
  return m;
}

export async function revokeCredential(id, reason, actor) {
  const item = get('SELECT * FROM credentials WHERE credential_id=? AND organization_id=?', [
    id,
    actor.organizationId,
  ]);
  if (!item) return null;
  const at = new Date().toISOString();
  run('UPDATE credentials SET status=?,revoked_at=?,revocation_reason=? WHERE credential_id=?', [
    'REVOKED',
    at,
    reason,
    id,
  ]);
  audit('CREDENTIAL_REVOKED', actor, { credentialId: id, reason });
  return getCredentialMetadata(id);
}
