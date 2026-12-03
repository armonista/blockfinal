import { Wallet, keccak256, toUtf8Bytes } from 'ethers';
import { extractCredentialSlots } from '../../apps/shared/criteria.js';
import { registerCredentialMetadata } from './credentialStore.js';
import { computeCredentialCommitmentV2 } from './zkPoseidon.js';
import { audit, atomic } from './database.js';

const issuer = new Wallet('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
export const baseHospital = {
  hospitalId: 'HOSP-DEMO-001',
  did: `did:pkh:eip155:31337:${issuer.address}`,
  signerAddress: issuer.address,
};

export function hospitalProfile(org) {
  return { ...baseHospital, name: org?.name || 'AAROGYAN Hospital', organizationId: org?.id || null };
}

export function canonicalCredentialSubject(subject) {
  if (Number(subject?.credentialSchemaVersion) === 2) {
    return JSON.stringify({
      credentialId: String(subject.credentialId),
      credentialSchemaVersion: 2,
      patientReference: String(subject.patientReference || ''),
      patientName: String(subject.patientName || ''),
      age: Number(subject.age),
      fastingGlucoseMgDl: Number(subject.fastingGlucoseMgDl ?? subject.biomarker),
      biomarker: Number(subject.biomarker ?? subject.fastingGlucoseMgDl),
      diagnosisCode: Number(subject.diagnosisCode),
      salt: String(subject.salt),
      sex: String(subject.sex || ''),
      region: String(subject.region || ''),
      citizenship: String(subject.citizenship || ''),
      hba1c: subject.hba1c == null ? null : Number(subject.hba1c),
      bmi: subject.bmi == null ? null : Number(subject.bmi),
      pregnantStatus: String(subject.pregnantStatus || 'unknown'),
      cancerStatus: String(subject.cancerStatus || 'unknown'),
      pregnant: Boolean(subject.pregnant),
      cancer: Boolean(subject.cancer),
      labDate: subject.labDate ? String(subject.labDate) : null,
      presentMask: Number(subject.presentMask ?? 0),
    });
  }

  const data = {
    credentialId: String(subject.credentialId),
    patientReference: String(subject.patientReference || ''),
    patientName: String(subject.patientName || ''),
    age: Number(subject.age),
    biomarker: Number(subject.biomarker),
    diagnosisCode: Number(subject.diagnosisCode),
    salt: String(subject.salt),
  };
  if (Object.hasOwn(subject, 'sex')) {
    Object.assign(data, {
      sex: String(subject.sex || ''),
      region: String(subject.region || ''),
      citizenship: String(subject.citizenship || ''),
      hba1c: subject.hba1c == null ? null : Number(subject.hba1c),
      bmi: subject.bmi == null ? null : Number(subject.bmi),
      pregnant: Boolean(subject.pregnant),
      cancer: Boolean(subject.cancer),
    });
  }
  return JSON.stringify(data);
}

async function signCredentialSubject(subject, expiresAt, org, actor, delivery) {
  const payload = canonicalCredentialSubject(subject);
  const payloadHash = keccak256(toUtf8Bytes(payload));
  const signature = await issuer.signMessage(payloadHash);
  const now = new Date().toISOString();
  const hospital = hospitalProfile(org);
  const vc = {
    '@context': ['https://www.w3.org/ns/credentials/v2'],
    id: `urn:aarogyan:credential:${subject.credentialId}`,
    type: ['VerifiableCredential', 'AAROGYANClinicalCredential'],
    credentialSchemaVersion: 2,
    issuer: hospital.did,
    issuerName:hospital.name,
    issuerOrganizationId:org.id,
    issuerHospitalId: hospital.hospitalId,
    validFrom: now,
    validUntil: expiresAt,
    credentialSubject: subject,
    credentialStatus: {
      id: `/api/credentials/${subject.credentialId}/status`,
      type: 'AAROGYANCredentialStatus2026',
    },
    proof: {
      type: 'EthereumPersonalSignature2026',
      verificationMethod: issuer.address,
      payloadHash,
      signature,
    },
  };
  const commitment = await computeCredentialCommitmentV2(subject);
  const metadata = {
    credentialId: subject.credentialId,
    organizationId: org.id,
    issuerHospitalId: hospital.hospitalId,
    issuerName: hospital.name,
    payloadHash,
    credentialCommitment: commitment,
    credentialSchemaVersion: 2,
    presentMask: subject.presentMask,
    issuedAt: now,
    expiresAt,
    status: 'ACTIVE',
  };
  atomic(() => {
  registerCredentialMetadata(metadata);
  if (delivery) delivery(vc);
  audit('CREDENTIAL_ISSUED', actor, {
    credentialId: subject.credentialId,
    issuerName: hospital.name,
    credentialSchemaVersion: 2,
    presentMask: subject.presentMask,
    expiresAt,
  });
  });
  return vc;
}

export async function issueHospitalCredential(input, org, actor, delivery) {
  const credentialId = `BMVC-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const salt = String(BigInt('0x' + Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex')));
  const glucose = Number(input.fastingGlucoseMgDl ?? input.biomarker);
  const pregnantStatus = input.pregnantStatus || (input.pregnant === true ? 'true' : 'unknown');
  const cancerStatus = input.cancerStatus || (input.cancer === true ? 'true' : 'unknown');

  const draftSubject = {
    credentialId,
    credentialSchemaVersion: 2,
    patientReference: input.patientReference,
    patientName: input.patientName,
    age: Number(input.age),
    fastingGlucoseMgDl: glucose,
    biomarker: glucose,
    diagnosisCode: Number(input.diagnosisCode),
    salt,
    sex: input.sex || '',
    region: input.region || '',
    citizenship: input.citizenship || '',
    hba1c: input.hba1c ?? null,
    bmi: input.bmi ?? null,
    pregnantStatus,
    cancerStatus,
    pregnant: pregnantStatus === 'true',
    cancer: cancerStatus === 'true',
    labDate: input.labDate || null,
  };
  const { presentMask } = extractCredentialSlots(draftSubject);
  const subject = { ...draftSubject, presentMask };
  const expiresAt = new Date(Date.now() + Number(input.validityDays || 365) * 86400000).toISOString();
  return signCredentialSubject(subject, expiresAt, org, actor, delivery);
}

export async function issueDemoCredential(subject = {}) {
  const org = { id: 'org-hospital-demo', name: 'AAROGYAN Demo Hospital' };
  const actor = { userId: 'demo', role: 'HOSPITAL', organizationId: org.id };
  const today = new Date().toISOString().slice(0, 10);
  return issueHospitalCredential(
    {
      patientReference: `DEMO-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
      patientName: 'Demo Patient',
      age: subject.age ?? 42,
      fastingGlucoseMgDl: subject.fastingGlucoseMgDl ?? subject.biomarker ?? 110,
      diagnosisCode: subject.diagnosisCode ?? 101,
      validityDays: 365,
      sex: subject.sex ?? 'Female',
      hba1c: subject.hba1c ?? 6.8,
      bmi: subject.bmi ?? 24.5,
      pregnantStatus: subject.pregnantStatus ?? 'false',
      cancerStatus: subject.cancerStatus ?? 'false',
      labDate: subject.labDate ?? today,
    },
    org,
    actor
  );
}
