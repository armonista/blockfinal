# Flexible Versioned Eligibility Criteria Architecture (Schema v2)

## 1. Overview & Privacy Boundary
AAROGYAN separates structured, researcher-authored trial criteria from patient-held clinical credentials:

- **No executable expressions**: Trials never store or evaluate JavaScript, SQL, or free-text rules automatically.
- **Immutable published revisions**: Once a trial revision is `PUBLISHED`, it cannot be modified (`409 Conflict`). Changing criteria creates a new revision (`revision + 1`), and every proof/match is bound to `(trialId, revision, criteriaHash, rulesCommitment)`.
- **Explicit legacy compatibility**: Legacy v1 trials (`schemaVersion = 1`) and legacy v1 credentials (`Poseidon(4)`) remain explicitly tagged `LEGACY_V1` rather than being silently reinterpreted.

---

## 2. Explicit Attribute Registry (`apps/shared/criteria.js`)

### Resolution of legacy `biomarker`
The legacy `biomarker` field had no explicit clinical name or unit. In Schema v2, it is explicitly defined and replaced by **`fasting_glucose_mg_dl`** (Fasting Blood Glucose in `mg/dL`, integer `0–2000`), while keeping `biomarker` synchronized on the credential object only for schema continuity.

### ZK-Verifiable Attributes (Poseidon(12) Commitment v2 + `eligibility_v2.circom`)
Every attribute below is bound into the hospital's ECDSA signature **and** into the Poseidon(12) commitment:

`Poseidon(2, presentMask, age, glucose, diagnosis, hba1c_x10, bmi_x10, sexCode, pregnant, cancer, labDateDays, salt)`

Optional attributes have an explicit bit in `presentMask` (`0..8`). **Any ZK rule targeting an attribute whose `present` bit is `0` fails inside the circuit**—missing or unassessed hospital values never falsely satisfy exclusions or range bounds.

| Slot | Attribute ID | Label | Type | Unit / Code System | Supported Operators |
|---:|---|---|---|---|---|
| 0 | `age_years` | Age | `number` | `years` (`0–120`) | `>=`, `<=`, `between`, `==` |
| 1 | `fasting_glucose_mg_dl` | Fasting Blood Glucose | `number` | `mg/dL` (`0–2000`) | `>=`, `<=`, `between`, `==` |
| 2 | `diagnosis_code` | Primary Diagnosis Code | `coded` | Aarogyan DX (`uint16`) | `==`, `!=`, `in`, `not_in` (max 4 codes/rule) |
| 3 | `hba1c_percent` | HbA1c | `number` | `%` (`0.0–30.0`, 0.1% fixed-point `x10`) | `>=`, `<=`, `between` |
| 4 | `bmi_kg_m2` | Body Mass Index (BMI) | `number` | `kg/m²` (`0.0–100.0`, 0.1 `x10`) | `>=`, `<=`, `between` |
| 5 | `sex` | Administrative Sex | `coded` | `1=Female..5=Prefer not to say` | `==`, `!=`, `in`, `not_in` |
| 6 | `pregnant` | Pregnancy Status | `boolean` | Verified status (`true`/`false`/`unknown`) | `is_true`, `is_false` |
| 7 | `cancer` | Active Malignancy / Cancer | `boolean` | Verified status (`true`/`false`/`unknown`) | `is_true`, `is_false` |
| 8 | `lab_date` | Lab Assessment Date | `date` | `YYYY-MM-DD` (days since 1970-01-01) | `on_or_after`, `on_or_before`, `between_dates` |

### Human-Review-Only & Unsupported Attributes
- `region` (`review_only`): Signed in VC text, not included in Poseidon commitment.
- `citizenship` (`review_only`): Signed in VC text, not included in Poseidon commitment.
- `custom_human_review` (`review_only`): Researcher-authored coordinator sign-off rule.
- `prior_biologic_therapy` (`unsupported`): Not collected or signed by hospital issuer yet.

**Eligibility Classification Rule:**
- Pure ZK-verifiable revision + valid proof → `VERIFIED_ELIGIBLE`.
- Revision containing any `review_only` or `unsupported` rule + valid proof on ZK subset → `REQUIRES_HUMAN_REVIEW` (never labeled `VERIFIED_ELIGIBLE`).
- Revision with `0` ZK-verifiable rules → ZK proof generation and match submission are blocked.

---

## 3. Bounded Reusable Circuit Architecture (`circuits/eligibility_v2.circom`)
Rather than compiling a new circuit per trial, `EligibilityV2` evaluates a bounded rule table:
- Up to **8 atomic ZK rules** (`MAX_ZK_RULES = 8`)
- Up to **4 rule groups** (`MAX_ZK_GROUPS = 4`), each with `AND` or `OR`, combined at root with `AND` or `OR`
- Up to **4 codes** per `in` / `not_in` rule
- All 9 private values and all rule parameters are range-checked with `Num2Bits(16)` to prevent field wraparound.

The compiled rule table is injectively bit-packed and hashed via `Poseidon(16)` together with `(rootOp, trialId, revision, criteriaHashField)` into the public input `rulesCommitment`.

### Public Signals Order (5 signals)
0. `credentialCommitment` (circuit output)
1. `trialId`
2. `revision`
3. `criteriaHashField` (`SHA-256(canonicalJson(criteria)) >> 3`)
4. `rulesCommitment`

`MatchRegistry.submitMatchV2` checks signals `1..4` and verifies the Groth16 proof via `Groth16VerifierV2.sol`.

---

## 4. Database Migration (`server/src/database.js`)
Upgrades from SQLite schema v1 to v2 are additive (`ALTER TABLE ... ADD COLUMN` when missing + `CREATE TABLE IF NOT EXISTS trial_revisions`), preserving all existing organizations, users, legacy v1 trials, credentials, matches, and audit logs.

---

## 5. Remaining Limitations
1. **Circuit capacity bounds**: A single trial revision is bounded to 8 ZK rules, 4 groups (2-level AND/OR nesting), and 4 codes per `in`/`not_in` rule. Larger code sets can be split across multiple rules in an `OR` group within the 8-rule budget.
2. **Unsigned/text fields**: `region`, `citizenship`, and custom narrative criteria cannot be ZK-verified without adding canonical country/region code registries to the hospital VC and commitment.
3. **Hardhat 2/3 config coexistence**: `contracts/` contains both `hardhat.config.js` and a Hardhat 3 `hardhat.config.ts` / `Counter.t.sol` (`forge-std`); Solidity compilation for `MatchRegistry`, `Groth16Verifier`, and `Groth16VerifierV2` was verified directly via `solc`, while `hardhat compile` requires running with `--config hardhat.config.js` without `Counter.t.sol`.
