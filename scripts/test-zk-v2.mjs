import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { groth16 } from 'snarkjs';
import {
  compileCriteriaForCircuit,
  extractCredentialSlots,
  hashCriteria,
  normalizeAndValidateCriteria,
} from '../apps/shared/criteria.js';
import { computeCredentialCommitmentV2, computeRulesCommitment } from '../server/src/zkPoseidon.js';

const wasmPath = path.resolve('apps/patient/public/zk/eligibility_v2.wasm');
const zkeyPath = path.resolve('apps/patient/public/zk/eligibility_v2_final.zkey');
const vkey = JSON.parse(fs.readFileSync(path.resolve('circuits/build/eligibility_v2_verification_key.json'), 'utf8'));

const criteriaInput = {
  schemaVersion: 2,
  rootOperator: 'AND',
  groups: [
    {
      id: 'g1',
      label: 'Inclusion',
      operator: 'AND',
      rules: [
        { attributeId: 'age_years', operator: 'between', min: 21, max: 65 },
        { attributeId: 'fasting_glucose_mg_dl', operator: 'between', min: 80, max: 180 },
        { attributeId: 'diagnosis_code', operator: 'in', values: [101, 104] },
        { attributeId: 'hba1c_percent', operator: '<=', value: 9.5 },
        { attributeId: 'lab_date', operator: 'on_or_after', value: '2026-01-01' },
      ],
    },
    {
      id: 'g2',
      label: 'Safety OR Group',
      operator: 'OR',
      rules: [
        { attributeId: 'pregnant', operator: 'is_false' },
        { attributeId: 'bmi_kg_m2', operator: '<=', value: 30.0 },
      ],
    },
    {
      id: 'g3',
      label: 'Diagnosis Exclusion',
      operator: 'AND',
      rules: [{ attributeId: 'diagnosis_code', operator: 'not_in', values: [103, 105] }],
    },
  ],
};

const validated = normalizeAndValidateCriteria(criteriaInput);
const compiled = compileCriteriaForCircuit(validated.criteria);
const { criteriaHashField } = hashCriteria(validated.criteria);
const trialId = 2001;
const revision = 1;
const rulesCommitment = await computeRulesCommitment(compiled, { trialId, revision, criteriaHashField });

const validSubject = {
  credentialId: 'TEST-VC-1',
  credentialSchemaVersion: 2,
  age: 44,
  fastingGlucoseMgDl: 118,
  biomarker: 118,
  diagnosisCode: 101,
  hba1c: 7.2,
  bmi: 26.4,
  sex: 'Female',
  pregnantStatus: 'false',
  cancerStatus: 'false',
  labDate: '2026-11-15',
  salt: '98765432101234567890',
};

async function proveSubject(subject, overrideCompiled = compiled, overrideRulesCommit = rulesCommitment) {
  const { values, present } = extractCredentialSlots(subject);
  const input = {
    values,
    present,
    salt: subject.salt,
    rootOp: overrideCompiled.rootOp,
    groupActive: overrideCompiled.groupActive,
    groupOp: overrideCompiled.groupOp,
    inGroup: overrideCompiled.inGroup,
    ruleActive: overrideCompiled.ruleActive,
    ruleAttr: overrideCompiled.ruleAttr,
    ruleOp: overrideCompiled.ruleOp,
    ruleParams: overrideCompiled.ruleParams,
    trialId: String(trialId),
    revision: String(revision),
    criteriaHashField: String(criteriaHashField),
    rulesCommitment: String(overrideRulesCommit),
  };
  return groth16.fullProve(input, wasmPath, zkeyPath);
}

console.log('1. Proving valid Schema v2 credential against 7 rules across 3 AND/OR groups...');
const expectedCredCommit = await computeCredentialCommitmentV2(validSubject);
const { proof, publicSignals } = await proveSubject(validSubject);
assert.equal(publicSignals[0], expectedCredCommit, 'credentialCommitment mismatch');
assert.equal(publicSignals[1], String(trialId));
assert.equal(publicSignals[2], String(revision));
assert.equal(publicSignals[3], String(criteriaHashField));
assert.equal(publicSignals[4], String(rulesCommitment));
const ok = await groth16.verify(vkey, publicSignals, proof);
assert.equal(ok, true, 'Groth16 verification failed');
console.log('   PASS: Groth16 proof generated and verified! Public signals:', publicSignals);

console.log('2. Checking ineligible HbA1c (10.4% > 9.5%) is rejected by circuit...');
await assert.rejects(() => proveSubject({ ...validSubject, hba1c: 10.4 }));
console.log('   PASS: Ineligible HbA1c rejected by circuit.');

console.log('3. Checking missing optional HbA1c (null) cannot satisfy <= 9.5%...');
await assert.rejects(() => proveSubject({ ...validSubject, hba1c: null }));
console.log('   PASS: Missing optional attribute rejected by circuit.');

console.log('4. Checking NOT_IN exclusion rule rejects excluded diagnosis 103...');
await assert.rejects(() => proveSubject({ ...validSubject, diagnosisCode: 103 }));
console.log('   PASS: Excluded diagnosis rejected by circuit.');

console.log('5. Checking tampered private rule parameter against authoritative rulesCommitment is rejected...');
const tamperedCompiled = structuredClone(compiled);
tamperedCompiled.ruleParams[0][1] = 100;
await assert.rejects(() => proveSubject({ ...validSubject, age: 80 }, tamperedCompiled, rulesCommitment));
console.log('   PASS: Tampered rule parameter rejected by circuit.');

console.log('\nAll 5 Schema v2 Groth16 circuit tests passed.');
process.exit(0);
