import { buildPoseidon } from 'circomlibjs';
import { extractCredentialSlots } from '../../apps/shared/criteria.js';

let poseidonPromise;

async function getPoseidon() {
  poseidonPromise ||= buildPoseidon();
  return poseidonPromise;
}

export async function computeCredentialCommitmentV1(subject) {
  const poseidon = await getPoseidon();
  const out = poseidon([
    BigInt(subject.age),
    BigInt(subject.biomarker ?? subject.fastingGlucoseMgDl),
    BigInt(subject.diagnosisCode),
    BigInt(subject.salt),
  ]);
  return poseidon.F.toString(out);
}

export async function computeCredentialCommitmentV2(subject) {
  const poseidon = await getPoseidon();
  const { values, presentMask } = extractCredentialSlots(subject);
  const out = poseidon([
    2n,
    BigInt(presentMask),
    ...values.map((v) => BigInt(v)),
    BigInt(subject.salt),
  ]);
  return poseidon.F.toString(out);
}

/**
 * Compute Poseidon rulesCommitment matching circuits/eligibility_v2.circom bit-for-bit.
 */
export async function computeRulesCommitment(compiled, { trialId, revision, criteriaHashField }) {
  const poseidon = await getPoseidon();
  const packedRules = [];
  for (let r = 0; r < 8; r++) {
    const packed =
      BigInt(compiled.ruleActive[r]) +
      2n * BigInt(compiled.ruleAttr[r]) +
      32n * BigInt(compiled.ruleOp[r]) +
      128n * BigInt(compiled.ruleParams[r][0]) +
      8388608n * BigInt(compiled.ruleParams[r][1]) +
      549755813888n * BigInt(compiled.ruleParams[r][2]) +
      36028797018963968n * BigInt(compiled.ruleParams[r][3]);
    packedRules.push(packed);
  }

  const packedGroups = [];
  for (let g = 0; g < 4; g++) {
    let acc = BigInt(compiled.groupActive[g]) + 2n * BigInt(compiled.groupOp[g]);
    for (let r = 0; r < 8; r++) {
      acc += BigInt(compiled.inGroup[g][r]) * BigInt(4 << r);
    }
    packedGroups.push(acc);
  }

  const finalOut = poseidon([
    ...packedRules,
    ...packedGroups,
    BigInt(compiled.rootOp),
    BigInt(trialId),
    BigInt(revision),
    BigInt(criteriaHashField),
  ]);
  return poseidon.F.toString(finalOut);
}
