pragma circom 2.1.6;

include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/poseidon.circom";

// Bounded, reusable zero-knowledge criteria evaluation circuit (Schema v2).
// Proves that a patient's hospital-committed private clinical attributes (9 slots + presence mask)
// satisfy a researcher's published trial criteria (up to 8 rules across up to 4 AND/OR groups)
// bound to (trialId, revision, criteriaHashField, rulesCommitment) without revealing any raw clinical value.
template EligibilityV2() {
    var NUM_ATTRS = 9;
    var MAX_RULES = 8;
    var MAX_GROUPS = 4;

    // Private credential attributes
    signal input values[NUM_ATTRS];
    signal input present[NUM_ATTRS];
    signal input salt;

    // Private compiled criteria rules (cryptographically bound to public rulesCommitment)
    signal input rootOp; // 0 = AND, 1 = OR
    signal input groupActive[MAX_GROUPS];
    signal input groupOp[MAX_GROUPS]; // 0 = AND, 1 = OR
    signal input inGroup[MAX_GROUPS][MAX_RULES];
    signal input ruleActive[MAX_RULES];
    signal input ruleAttr[MAX_RULES];
    signal input ruleOp[MAX_RULES]; // 0 = RANGE (p0 <= v <= p1), 1 = IN_SET, 2 = NOT_IN_SET
    signal input ruleParams[MAX_RULES][4];

    // Public statement
    signal input trialId;
    signal input revision;
    signal input criteriaHashField;
    signal input rulesCommitment;

    // Output commitment bound to hospital credential registry
    signal output credentialCommitment;

    // 1. Boolean + 16-bit range checks on credential slots
    component valBits[NUM_ATTRS];
    var presentMaskAcc = 0;
    for (var i = 0; i < NUM_ATTRS; i++) {
        present[i] * (1 - present[i]) === 0;
        valBits[i] = Num2Bits(16);
        valBits[i].in <== values[i];
        presentMaskAcc += present[i] * (1 << i);
    }

    // 2. Credential Commitment v2: Poseidon(12)
    component credCommit = Poseidon(12);
    credCommit.inputs[0] <== 2;
    credCommit.inputs[1] <== presentMaskAcc;
    for (var i = 0; i < NUM_ATTRS; i++) {
        credCommit.inputs[2 + i] <== values[i];
    }
    credCommit.inputs[11] <== salt;
    credentialCommitment <== credCommit.out;

    // 3. Injective packing & Poseidon(16) binding for compiled rules + groups -> rulesCommitment
    component attrBits[MAX_RULES];
    component opBits[MAX_RULES];
    component paramBits[MAX_RULES][4];
    signal packedRule[MAX_RULES];

    for (var r = 0; r < MAX_RULES; r++) {
        ruleActive[r] * (1 - ruleActive[r]) === 0;
        attrBits[r] = Num2Bits(4);
        attrBits[r].in <== ruleAttr[r];
        opBits[r] = Num2Bits(2);
        opBits[r].in <== ruleOp[r];
        for (var p = 0; p < 4; p++) {
            paramBits[r][p] = Num2Bits(16);
            paramBits[r][p].in <== ruleParams[r][p];
        }
        packedRule[r] <== ruleActive[r]
            + 2 * ruleAttr[r]
            + 32 * ruleOp[r]
            + 128 * ruleParams[r][0]
            + 8388608 * ruleParams[r][1]
            + 549755813888 * ruleParams[r][2]
            + 36028797018963968 * ruleParams[r][3];
    }

    signal packedGroup[MAX_GROUPS];
    for (var g = 0; g < MAX_GROUPS; g++) {
        groupActive[g] * (1 - groupActive[g]) === 0;
        groupOp[g] * (1 - groupOp[g]) === 0;
        var gAcc = groupActive[g] + 2 * groupOp[g];
        for (var r = 0; r < MAX_RULES; r++) {
            inGroup[g][r] * (1 - inGroup[g][r]) === 0;
            inGroup[g][r] * (1 - ruleActive[r]) === 0;
            gAcc += inGroup[g][r] * (4 << r);
        }
        packedGroup[g] <== gAcc;
    }

    rootOp * (1 - rootOp) === 0;

    component rulesCommit = Poseidon(16);
    for (var r = 0; r < MAX_RULES; r++) {
        rulesCommit.inputs[r] <== packedRule[r];
    }
    for (var g = 0; g < MAX_GROUPS; g++) {
        rulesCommit.inputs[8 + g] <== packedGroup[g];
    }
    rulesCommit.inputs[12] <== rootOp;
    rulesCommit.inputs[13] <== trialId;
    rulesCommit.inputs[14] <== revision;
    rulesCommit.inputs[15] <== criteriaHashField;
    rulesCommit.out === rulesCommitment;

    // 4. Evaluate each atomic rule against selected credential slot
    component attrEq[MAX_RULES][NUM_ATTRS];
    signal selValPart[MAX_RULES][NUM_ATTRS];
    signal selPresPart[MAX_RULES][NUM_ATTRS];
    signal selectedVal[MAX_RULES];
    signal selectedPresent[MAX_RULES];

    component leLow[MAX_RULES];
    component leHigh[MAX_RULES];
    signal rangePass[MAX_RULES];

    component setEq[MAX_RULES][4];
    component setZero[MAX_RULES];
    signal inSetPass[MAX_RULES];
    signal notInSetPass[MAX_RULES];

    component opEq[MAX_RULES][3];
    signal op0Term[MAX_RULES];
    signal op1Term[MAX_RULES];
    signal op2Term[MAX_RULES];
    signal rawRulePass[MAX_RULES];
    signal rulePass[MAX_RULES];

    for (var r = 0; r < MAX_RULES; r++) {
        var selSum = 0;
        var valAcc = 0;
        var presAcc = 0;

        for (var a = 0; a < NUM_ATTRS; a++) {
            attrEq[r][a] = IsEqual();
            attrEq[r][a].in[0] <== ruleAttr[r];
            attrEq[r][a].in[1] <== a;
            selSum += attrEq[r][a].out;

            selValPart[r][a] <== attrEq[r][a].out * values[a];
            selPresPart[r][a] <== attrEq[r][a].out * present[a];
            valAcc += selValPart[r][a];
            presAcc += selPresPart[r][a];
        }

        // Active rules must select a valid attribute slot 0..8
        (selSum - 1) * ruleActive[r] === 0;

        selectedVal[r] <== valAcc;
        selectedPresent[r] <== presAcc;

        // Op 0: Range check (param0 <= selectedVal <= param1)
        leLow[r] = LessEqThan(16);
        leLow[r].in[0] <== ruleParams[r][0];
        leLow[r].in[1] <== selectedVal[r];

        leHigh[r] = LessEqThan(16);
        leHigh[r].in[0] <== selectedVal[r];
        leHigh[r].in[1] <== ruleParams[r][1];

        rangePass[r] <== leLow[r].out * leHigh[r].out;

        // Op 1 & 2: Set membership / exclusion over 4 codes
        var matchSum = 0;
        for (var p = 0; p < 4; p++) {
            setEq[r][p] = IsEqual();
            setEq[r][p].in[0] <== selectedVal[r];
            setEq[r][p].in[1] <== ruleParams[r][p];
            matchSum += setEq[r][p].out;
        }
        setZero[r] = IsZero();
        setZero[r].in <== matchSum;
        inSetPass[r] <== 1 - setZero[r].out;
        notInSetPass[r] <== setZero[r].out;

        // Select operator output
        for (var k = 0; k < 3; k++) {
            opEq[r][k] = IsEqual();
            opEq[r][k].in[0] <== ruleOp[r];
            opEq[r][k].in[1] <== k;
        }
        (opEq[r][0].out + opEq[r][1].out + opEq[r][2].out - 1) * ruleActive[r] === 0;

        op0Term[r] <== opEq[r][0].out * rangePass[r];
        op1Term[r] <== opEq[r][1].out * inSetPass[r];
        op2Term[r] <== opEq[r][2].out * notInSetPass[r];
        rawRulePass[r] <== op0Term[r] + op1Term[r] + op2Term[r];

        // Missing/unverified credential attributes strictly fail the rule
        rulePass[r] <== selectedPresent[r] * rawRulePass[r];
    }

    // 5. Evaluate groups (AND/OR)
    signal andTerm[MAX_GROUPS][MAX_RULES];
    signal andProd[MAX_GROUPS][MAX_RULES + 1];
    signal orHit[MAX_GROUPS][MAX_RULES];
    component orZero[MAX_GROUPS];
    signal orResult[MAX_GROUPS];
    signal groupPass[MAX_GROUPS];
    component groupNonEmptyZero[MAX_GROUPS];

    for (var g = 0; g < MAX_GROUPS; g++) {
        andProd[g][0] <== 1;
        var orAcc = 0;
        var countInGroup = 0;

        for (var r = 0; r < MAX_RULES; r++) {
            andTerm[g][r] <== 1 - inGroup[g][r] * (1 - rulePass[r]);
            andProd[g][r + 1] <== andProd[g][r] * andTerm[g][r];

            orHit[g][r] <== inGroup[g][r] * rulePass[r];
            orAcc += orHit[g][r];
            countInGroup += inGroup[g][r];
        }

        // Active groups must contain at least one rule
        groupNonEmptyZero[g] = IsZero();
        groupNonEmptyZero[g].in <== countInGroup;
        groupNonEmptyZero[g].out * groupActive[g] === 0;

        orZero[g] = IsZero();
        orZero[g].in <== orAcc;
        orResult[g] <== 1 - orZero[g].out;

        groupPass[g] <== groupOp[g] * (orResult[g] - andProd[g][MAX_RULES]) + andProd[g][MAX_RULES];
    }

    // 6. Combine active groups using rootOp (0 = AND, 1 = OR)
    var activeGroupCount = 0;
    signal rootAndTerm[MAX_GROUPS];
    signal rootAndProd[MAX_GROUPS + 1];
    signal rootOrHit[MAX_GROUPS];
    rootAndProd[0] <== 1;
    var rootOrAcc = 0;

    for (var g = 0; g < MAX_GROUPS; g++) {
        activeGroupCount += groupActive[g];
        rootAndTerm[g] <== 1 - groupActive[g] * (1 - groupPass[g]);
        rootAndProd[g + 1] <== rootAndProd[g] * rootAndTerm[g];

        rootOrHit[g] <== groupActive[g] * groupPass[g];
        rootOrAcc += rootOrHit[g];
    }

    component anyGroupZero = IsZero();
    anyGroupZero.in <== activeGroupCount;
    anyGroupZero.out === 0;

    component rootOrZero = IsZero();
    rootOrZero.in <== rootOrAcc;
    signal rootOrResult <== 1 - rootOrZero.out;

    signal finalEligible <== rootOp * (rootOrResult - rootAndProd[MAX_GROUPS]) + rootAndProd[MAX_GROUPS];
    finalEligible === 1;
}

component main { public [trialId, revision, criteriaHashField, rulesCommitment] } = EligibilityV2();
