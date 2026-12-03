// Shared canonical criteria model, attribute registry, validation, compilation, and local evaluation.
// Pure ESM with zero external dependencies so it runs identically in Node (server) and Vite (browser).

export const CRITERIA_SCHEMA_VERSION = 2;
export const CREDENTIAL_SCHEMA_VERSION = 2;
export const MAX_ZK_RULES = 8;
export const MAX_ZK_GROUPS = 4;
export const MAX_IN_SET_CODES = 4;
export const SNARK_SCALAR_FIELD =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

export const DIAGNOSIS_OPTIONS = [
  { code: 101, label: '101 — Type 2 Diabetes Mellitus' },
  { code: 102, label: '102 — Essential Hypertension' },
  { code: 103, label: '103 — Oncology (Solid Tumor Stage II)' },
  { code: 104, label: '104 — Cardiovascular / Lipid Disorder' },
  { code: 105, label: '105 — Chronic Respiratory Condition' },
  { code: 106, label: '106 — Autoimmune / Inflammatory Disorder' },
];

export const SEX_CODES = {
  Female: 1,
  Male: 2,
  Intersex: 3,
  Other: 4,
  'Prefer not to say': 5,
};

export const SEX_OPTIONS = Object.entries(SEX_CODES).map(([label, code]) => ({ code, label }));

/**
 * Authoritative Attribute Registry.
 * - `support`: 'zk_verifiable' | 'review_only' | 'unsupported'
 * - `slot`: fixed index (0..8) in Credential Commitment v2 Poseidon(12) & eligibility_v2.circom
 * - `scale`: multiplier for fixed-point numeric encoding in uint16 (1 for integer, 10 for 0.1 precision)
 */
export const ATTRIBUTE_REGISTRY = [
  {
    id: 'age_years',
    label: 'Age',
    dataType: 'number',
    unit: 'years',
    min: 0,
    max: 120,
    step: 1,
    scale: 1,
    credentialField: 'age',
    trustedSource: 'Hospital EHR verified date of birth',
    operators: ['>=', '<=', 'between', '=='],
    support: 'zk_verifiable',
    slot: 0,
    requiredInCredential: true,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'fasting_glucose_mg_dl',
    label: 'Fasting Blood Glucose',
    dataType: 'number',
    unit: 'mg/dL',
    min: 0,
    max: 2000,
    step: 1,
    scale: 1,
    credentialField: 'fastingGlucoseMgDl',
    legacyCredentialField: 'biomarker',
    trustedSource: 'Hospital laboratory serum glucose panel (replaces ambiguous legacy biomarker)',
    operators: ['>=', '<=', 'between', '=='],
    support: 'zk_verifiable',
    slot: 1,
    requiredInCredential: true,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'diagnosis_code',
    label: 'Primary Diagnosis Code',
    dataType: 'coded',
    unit: 'Aarogyan Clinical Code (uint16)',
    min: 0,
    max: 65535,
    codeSystem: 'AAROGYAN-DX-2026',
    options: DIAGNOSIS_OPTIONS,
    credentialField: 'diagnosisCode',
    trustedSource: 'Hospital EHR ICD-mapped primary diagnosis',
    operators: ['==', '!=', 'in', 'not_in'],
    support: 'zk_verifiable',
    slot: 2,
    requiredInCredential: true,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'hba1c_percent',
    label: 'HbA1c',
    dataType: 'number',
    unit: '%',
    min: 0,
    max: 30,
    step: 0.1,
    scale: 10,
    credentialField: 'hba1c',
    trustedSource: 'Hospital laboratory HbA1c assay (optional; 0.1% fixed-point)',
    operators: ['>=', '<=', 'between'],
    support: 'zk_verifiable',
    slot: 3,
    requiredInCredential: false,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'bmi_kg_m2',
    label: 'Body Mass Index (BMI)',
    dataType: 'number',
    unit: 'kg/m²',
    min: 0,
    max: 100,
    step: 0.1,
    scale: 10,
    credentialField: 'bmi',
    trustedSource: 'Hospital clinical vitals (optional; 0.1 kg/m² fixed-point)',
    operators: ['>=', '<=', 'between'],
    support: 'zk_verifiable',
    slot: 4,
    requiredInCredential: false,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'sex',
    label: 'Administrative Sex',
    dataType: 'coded',
    unit: 'HL7 AdministrativeGender code',
    codeSystem: 'AAROGYAN-SEX-ENUM',
    options: SEX_OPTIONS,
    credentialField: 'sex',
    trustedSource: 'Hospital EHR demographic record (optional)',
    operators: ['==', '!=', 'in', 'not_in'],
    support: 'zk_verifiable',
    slot: 5,
    requiredInCredential: false,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'pregnant',
    label: 'Pregnancy Status',
    dataType: 'boolean',
    unit: 'verified clinical boolean',
    credentialField: 'pregnantStatus',
    trustedSource: 'Hospital clinician-verified pregnancy assessment (Unknown cannot pass exclusion)',
    operators: ['is_true', 'is_false'],
    support: 'zk_verifiable',
    slot: 6,
    requiredInCredential: false,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'cancer',
    label: 'Active Malignancy / Cancer',
    dataType: 'boolean',
    unit: 'verified clinical boolean',
    credentialField: 'cancerStatus',
    trustedSource: 'Hospital oncology/problem-list verification (Unknown cannot pass exclusion)',
    operators: ['is_true', 'is_false'],
    support: 'zk_verifiable',
    slot: 7,
    requiredInCredential: false,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'lab_date',
    label: 'Lab Assessment Date',
    dataType: 'date',
    unit: 'YYYY-MM-DD (days since 1970-01-01)',
    credentialField: 'labDate',
    trustedSource: 'Hospital laboratory result date (optional)',
    operators: ['on_or_after', 'on_or_before', 'between_dates'],
    support: 'zk_verifiable',
    slot: 8,
    requiredInCredential: false,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'region',
    label: 'Patient Region / State',
    dataType: 'text',
    unit: 'free text',
    credentialField: 'region',
    trustedSource: 'Hospital registration address (signed in VC, not in Poseidon commitment)',
    operators: ['review_required'],
    support: 'review_only',
    slot: null,
    requiredInCredential: false,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'citizenship',
    label: 'Citizenship',
    dataType: 'text',
    unit: 'free text',
    credentialField: 'citizenship',
    trustedSource: 'Hospital registration metadata (signed in VC, not in Poseidon commitment)',
    operators: ['review_required'],
    support: 'review_only',
    slot: null,
    requiredInCredential: false,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'custom_human_review',
    label: 'Clinical / Consent Human Review',
    dataType: 'review',
    unit: 'coordinator sign-off',
    credentialField: null,
    trustedSource: 'Manual clinical coordinator assessment (never ZK-verified)',
    operators: ['review_required'],
    support: 'review_only',
    slot: null,
    requiredInCredential: false,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
  {
    id: 'prior_biologic_therapy',
    label: 'Prior Biologic Therapy History',
    dataType: 'boolean',
    unit: 'unsupported EHR history',
    credentialField: null,
    trustedSource: 'Not yet collected or signed in hospital credentials',
    operators: ['unsupported'],
    support: 'unsupported',
    slot: null,
    requiredInCredential: false,
    credentialSchemaVersion: 2,
    criteriaSchemaVersion: 2,
  },
];

export const ATTRIBUTE_BY_ID = Object.fromEntries(ATTRIBUTE_REGISTRY.map((a) => [a.id, a]));

export function isoDateToDays(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (!Number.isFinite(ms)) return null;
  const days = Math.floor(ms / 86400000);
  if (days < 0 || days > 65535) return null;
  return days;
}

export function daysToIsoDate(days) {
  const d = new Date(Number(days) * 86400000);
  return d.toISOString().slice(0, 10);
}

/**
 * Pure-JS SHA-256 returning lowercase hex (works in Node + browser HTTP/HTTPS).
 */
export function sha256Hex(message) {
  const bytes = new TextEncoder().encode(message);
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  return H.map((x) => x.toString(16).padStart(8, '0')).join('');
}

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function hashCriteria(criteria) {
  const canonical = canonicalJson(criteria);
  const criteriaHash = sha256Hex(canonical);
  // Truncate to 253 bits so it is strictly < BN254 scalar field modulus r
  const criteriaHashField = (BigInt('0x' + criteriaHash) >> 3n).toString();
  return { canonical, criteriaHash, criteriaHashField };
}

/**
 * Validate and normalize researcher-submitted structured criteria.
 * Structure:
 * {
 *   schemaVersion: 2,
 *   rootOperator: 'AND' | 'OR',
 *   groups: [
 *     {
 *       id: string,
 *       label?: string,
 *       operator: 'AND' | 'OR',
 *       rules: [ { id?, attributeId, operator, value?, min?, max?, values?, note? } ]
 *     }
 *   ]
 * }
 */
export function normalizeAndValidateCriteria(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Criteria object is required.');
  const rootOperator = raw.rootOperator === 'OR' ? 'OR' : 'AND';
  if (!Array.isArray(raw.groups) || raw.groups.length === 0) {
    throw new Error('Criteria must contain at least one rule group.');
  }

  let zkRuleCount = 0;
  let reviewRuleCount = 0;
  let unsupportedRuleCount = 0;
  const normalizedGroups = [];

  for (let gi = 0; gi < raw.groups.length; gi++) {
    const g = raw.groups[gi];
    if (!g || typeof g !== 'object') throw new Error(`Group ${gi + 1} is invalid.`);
    const groupOp = g.operator === 'OR' ? 'OR' : 'AND';
    if (!Array.isArray(g.rules) || g.rules.length === 0) {
      throw new Error(`Group "${g.label || gi + 1}" must include at least one rule.`);
    }

    const normalizedRules = [];
    for (let ri = 0; ri < g.rules.length; ri++) {
      const r = g.rules[ri];
      const attr = ATTRIBUTE_BY_ID[r?.attributeId];
      if (!attr) throw new Error(`Unknown attribute "${r?.attributeId}" in group ${gi + 1}.`);

      if (attr.support === 'unsupported') {
        unsupportedRuleCount++;
        normalizedRules.push({
          id: String(r.id || `g${gi}-r${ri}`),
          attributeId: attr.id,
          operator: 'unsupported',
          support: 'unsupported',
          note: String(r.note || '').trim().slice(0, 240),
        });
        continue;
      }

      if (attr.support === 'review_only') {
        reviewRuleCount++;
        normalizedRules.push({
          id: String(r.id || `g${gi}-r${ri}`),
          attributeId: attr.id,
          operator: 'review_required',
          support: 'review_only',
          note: String(r.note || '').trim().slice(0, 240),
        });
        continue;
      }

      // ZK-verifiable rule validation
      if (!attr.operators.includes(r.operator)) {
        throw new Error(`Operator "${r.operator}" is not supported for "${attr.label}".`);
      }

      const nr = {
        id: String(r.id || `g${gi}-r${ri}`),
        attributeId: attr.id,
        operator: r.operator,
        support: 'zk_verifiable',
      };

      if (attr.dataType === 'number') {
        const checkNum = (val, label) => {
          const n = Number(val);
          if (!Number.isFinite(n)) throw new Error(`${attr.label} ${label} must be a number.`);
          if (n < attr.min || n > attr.max) {
            throw new Error(`${attr.label} ${label} must be between ${attr.min} and ${attr.max} ${attr.unit}.`);
          }
          return attr.scale === 10 ? Math.round(n * 10) / 10 : Math.round(n);
        };
        if (r.operator === 'between') {
          nr.min = checkNum(r.min, 'minimum');
          nr.max = checkNum(r.max, 'maximum');
          if (nr.min > nr.max) throw new Error(`${attr.label} minimum cannot exceed maximum.`);
        } else {
          nr.value = checkNum(r.value, 'value');
        }
      } else if (attr.dataType === 'boolean') {
        // operator is 'is_true' or 'is_false'
      } else if (attr.dataType === 'coded') {
        const parseCode = (v) => {
          if (attr.id === 'sex' && typeof v === 'string' && SEX_CODES[v] != null) return SEX_CODES[v];
          const n = Number(v);
          if (!Number.isInteger(n) || n < 0 || n > 65535) {
            throw new Error(`${attr.label} code "${v}" must be an integer 0..65535.`);
          }
          if (attr.id === 'sex' && (n < 1 || n > 5)) {
            throw new Error(`Sex code must be 1..5.`);
          }
          return n;
        };
        if (r.operator === 'in' || r.operator === 'not_in') {
          if (!Array.isArray(r.values) || r.values.length === 0 || r.values.length > MAX_IN_SET_CODES) {
            throw new Error(`${attr.label} "${r.operator}" requires 1 to ${MAX_IN_SET_CODES} codes.`);
          }
          nr.values = [...new Set(r.values.map(parseCode))].sort((a, b) => a - b);
        } else {
          nr.value = parseCode(r.value);
        }
      } else if (attr.dataType === 'date') {
        const checkDate = (d, label) => {
          const days = isoDateToDays(d);
          if (days == null) throw new Error(`${attr.label} ${label} must be YYYY-MM-DD (1970–2149).`);
          return String(d).trim();
        };
        if (r.operator === 'between_dates') {
          nr.min = checkDate(r.min, 'start date');
          nr.max = checkDate(r.max, 'end date');
          if (isoDateToDays(nr.min) > isoDateToDays(nr.max)) {
            throw new Error(`${attr.label} start date cannot be after end date.`);
          }
        } else {
          nr.value = checkDate(r.value, 'date');
        }
      }

      zkRuleCount++;
      normalizedRules.push(nr);
    }

    normalizedGroups.push({
      id: String(g.id || `group-${gi + 1}`),
      label: String(g.label || `Group ${gi + 1}`).slice(0, 80),
      operator: groupOp,
      rules: normalizedRules,
    });
  }

  const zkGroupsCount = normalizedGroups.filter((g) => g.rules.some((r) => r.support === 'zk_verifiable')).length;
  if (zkRuleCount > MAX_ZK_RULES) {
    throw new Error(`At most ${MAX_ZK_RULES} ZK-verifiable rules are supported per trial revision (got ${zkRuleCount}).`);
  }
  if (zkGroupsCount > MAX_ZK_GROUPS) {
    throw new Error(
      `At most ${MAX_ZK_GROUPS} groups containing ZK-verifiable rules are supported per trial revision (got ${zkGroupsCount}).`
    );
  }
  if (zkRuleCount === 0 && reviewRuleCount === 0 && unsupportedRuleCount === 0) {
    throw new Error('Criteria must contain at least one rule.');
  }

  const normalized = {
    schemaVersion: CRITERIA_SCHEMA_VERSION,
    rootOperator,
    groups: normalizedGroups,
  };

  return {
    criteria: normalized,
    zkRuleCount,
    reviewRuleCount,
    unsupportedRuleCount,
    hasReviewRules: reviewRuleCount > 0 || unsupportedRuleCount > 0,
  };
}

/**
 * Compile ZK-verifiable rules from normalized criteria into bounded fixed circuit arrays:
 * - MAX_ZK_RULES = 8
 * - MAX_ZK_GROUPS = 4
 * Note: Any review_only or unsupported rules are EXCLUDED from the ZK circuit and handled via
 * eligibilityStatus = 'REQUIRES_HUMAN_REVIEW' (never labeled 'VERIFIED_ELIGIBLE').
 */
export function compileCriteriaForCircuit(criteria) {
  const { criteria: norm, zkRuleCount, reviewRuleCount, unsupportedRuleCount, hasReviewRules } =
    normalizeAndValidateCriteria(criteria);

  const ruleActive = new Array(MAX_ZK_RULES).fill(0);
  const ruleAttr = new Array(MAX_ZK_RULES).fill(0);
  const ruleOp = new Array(MAX_ZK_RULES).fill(0); // 0=RANGE, 1=IN_SET, 2=NOT_IN_SET
  const ruleParams = Array.from({ length: MAX_ZK_RULES }, () => [0, 0, 0, 0]);

  const groupActive = new Array(MAX_ZK_GROUPS).fill(0);
  const groupOp = new Array(MAX_ZK_GROUPS).fill(0); // 0=AND, 1=OR
  const inGroup = Array.from({ length: MAX_ZK_GROUPS }, () => new Array(MAX_ZK_RULES).fill(0));
  const rootOp = norm.rootOperator === 'OR' ? 1 : 0;

  let ruleIdx = 0;
  let groupIdx = 0;

  for (const g of norm.groups) {
    const zkRulesInGroup = g.rules.filter((r) => r.support === 'zk_verifiable');
    if (zkRulesInGroup.length === 0) continue;

    groupActive[groupIdx] = 1;
    groupOp[groupIdx] = g.operator === 'OR' ? 1 : 0;

    for (const r of zkRulesInGroup) {
      const attr = ATTRIBUTE_BY_ID[r.attributeId];
      ruleActive[ruleIdx] = 1;
      ruleAttr[ruleIdx] = attr.slot;
      inGroup[groupIdx][ruleIdx] = 1;

      if (attr.dataType === 'number') {
        const scale = attr.scale || 1;
        const maxBound = Math.round(attr.max * scale);
        ruleOp[ruleIdx] = 0;
        if (r.operator === 'between') {
          ruleParams[ruleIdx] = [Math.round(r.min * scale), Math.round(r.max * scale), 0, 0];
        } else if (r.operator === '>=') {
          ruleParams[ruleIdx] = [Math.round(r.value * scale), maxBound, 0, 0];
        } else if (r.operator === '<=') {
          ruleParams[ruleIdx] = [0, Math.round(r.value * scale), 0, 0];
        } else if (r.operator === '==') {
          const v = Math.round(r.value * scale);
          ruleParams[ruleIdx] = [v, v, 0, 0];
        }
      } else if (attr.dataType === 'boolean') {
        ruleOp[ruleIdx] = 0;
        const b = r.operator === 'is_true' ? 1 : 0;
        ruleParams[ruleIdx] = [b, b, 0, 0];
      } else if (attr.dataType === 'coded') {
        if (r.operator === '==') {
          ruleOp[ruleIdx] = 1;
          ruleParams[ruleIdx] = [r.value, r.value, r.value, r.value];
        } else if (r.operator === '!=') {
          ruleOp[ruleIdx] = 2;
          ruleParams[ruleIdx] = [r.value, r.value, r.value, r.value];
        } else if (r.operator === 'in') {
          ruleOp[ruleIdx] = 1;
          const pad = r.values[0];
          ruleParams[ruleIdx] = [0, 1, 2, 3].map((i) => (r.values[i] !== undefined ? r.values[i] : pad));
        } else if (r.operator === 'not_in') {
          ruleOp[ruleIdx] = 2;
          const pad = r.values[0];
          ruleParams[ruleIdx] = [0, 1, 2, 3].map((i) => (r.values[i] !== undefined ? r.values[i] : pad));
        }
      } else if (attr.dataType === 'date') {
        ruleOp[ruleIdx] = 0;
        if (r.operator === 'between_dates') {
          ruleParams[ruleIdx] = [isoDateToDays(r.min), isoDateToDays(r.max), 0, 0];
        } else if (r.operator === 'on_or_after') {
          ruleParams[ruleIdx] = [isoDateToDays(r.value), 65535, 0, 0];
        } else if (r.operator === 'on_or_before') {
          ruleParams[ruleIdx] = [0, isoDateToDays(r.value), 0, 0];
        }
      }

      ruleIdx++;
    }
    groupIdx++;
  }

  return {
    rootOp,
    groupActive,
    groupOp,
    inGroup,
    ruleActive,
    ruleAttr,
    ruleOp,
    ruleParams,
    zkRuleCount,
    reviewRuleCount,
    unsupportedRuleCount,
    hasReviewRules,
  };
}

/**
 * Convert a credentialSubject (v2 or v1) into the 9 fixed uint16 attribute slots + 9 present flags.
 */
export function extractCredentialSlots(subject) {
  const values = new Array(9).fill(0);
  const present = new Array(9).fill(0);
  if (!subject) return { values, present, presentMask: 0 };

  if (subject.age != null && Number.isFinite(Number(subject.age))) {
    values[0] = Math.round(Number(subject.age));
    present[0] = 1;
  }

  const glucoseRaw = subject.fastingGlucoseMgDl ?? subject.biomarker;
  if (glucoseRaw != null && Number.isFinite(Number(glucoseRaw))) {
    values[1] = Math.round(Number(glucoseRaw));
    present[1] = 1;
  }

  if (subject.diagnosisCode != null && Number.isFinite(Number(subject.diagnosisCode))) {
    values[2] = Math.round(Number(subject.diagnosisCode));
    present[2] = 1;
  }

  if (subject.hba1c != null && subject.hba1c !== '' && Number.isFinite(Number(subject.hba1c))) {
    values[3] = Math.round(Number(subject.hba1c) * 10);
    present[3] = 1;
  }

  if (subject.bmi != null && subject.bmi !== '' && Number.isFinite(Number(subject.bmi))) {
    values[4] = Math.round(Number(subject.bmi) * 10);
    present[4] = 1;
  }

  if (subject.sex && SEX_CODES[subject.sex] != null) {
    values[5] = SEX_CODES[subject.sex];
    present[5] = 1;
  }

  // Verified boolean status: only present=1 when explicitly 'true' or 'false'
  const pregStatus = subject.pregnantStatus ?? (subject.pregnant === true ? 'true' : 'unknown');
  if (pregStatus === 'true' || pregStatus === 'false') {
    values[6] = pregStatus === 'true' ? 1 : 0;
    present[6] = 1;
  }

  const cancerStatus = subject.cancerStatus ?? (subject.cancer === true ? 'true' : 'unknown');
  if (cancerStatus === 'true' || cancerStatus === 'false') {
    values[7] = cancerStatus === 'true' ? 1 : 0;
    present[7] = 1;
  }

  const labDays = isoDateToDays(subject.labDate);
  if (labDays != null) {
    values[8] = labDays;
    present[8] = 1;
  }

  let presentMask = 0;
  for (let i = 0; i < 9; i++) {
    if (present[i]) presentMask |= 1 << i;
  }
  return { values, present, presentMask };
}

/**
 * Evaluate a trial revision locally in the Patient Wallet for user guidance before proving.
 * Distinguishes ZK-verifiable rules from missing credential attributes and human-review-only rules.
 */
export function evaluateCriteriaLocally(criteria, subject) {
  const { values, present } = extractCredentialSlots(subject);
  const groupResults = [];
  const zkGroupBools = [];
  let hasMissingRequiredAttr = false;
  let hasReviewRules = false;
  let zkRuleCount = 0;

  for (const g of criteria?.groups || []) {
    const ruleResults = [];
    const zkRuleBools = [];

    for (const r of g.rules || []) {
      const attr = ATTRIBUTE_BY_ID[r.attributeId];
      if (!attr || attr.support === 'unsupported') {
        hasReviewRules = true;
        ruleResults.push({
          ...r,
          label: attr?.label || r.attributeId,
          outcome: 'UNSUPPORTED',
          reason: 'Not supported by signed credential or ZK circuit.',
        });
        continue;
      }

      if (attr.support === 'review_only') {
        hasReviewRules = true;
        const valText = attr.credentialField ? subject?.[attr.credentialField] : null;
        ruleResults.push({
          ...r,
          label: attr.label,
          outcome: 'REVIEW_REQUIRED',
          reason: valText
            ? `Present in VC (${valText}), requires human coordinator review.`
            : 'Requires human coordinator review (cannot be ZK-verified).',
        });
        continue;
      }

      zkRuleCount++;
      const isPresent = present[attr.slot] === 1;
      const val = values[attr.slot];

      if (!isPresent) {
        hasMissingRequiredAttr = true;
        zkRuleBools.push(false);
        ruleResults.push({
          ...r,
          label: attr.label,
          outcome: 'MISSING_DATA',
          reason: `Credential does not include a hospital-verified value for ${attr.label}.`,
        });
        continue;
      }

      let passed = false;
      if (attr.dataType === 'number') {
        const scale = attr.scale || 1;
        if (r.operator === 'between') {
          passed = val >= Math.round(r.min * scale) && val <= Math.round(r.max * scale);
        } else if (r.operator === '>=') {
          passed = val >= Math.round(r.value * scale);
        } else if (r.operator === '<=') {
          passed = val <= Math.round(r.value * scale);
        } else if (r.operator === '==') {
          passed = val === Math.round(r.value * scale);
        }
      } else if (attr.dataType === 'boolean') {
        passed = r.operator === 'is_true' ? val === 1 : val === 0;
      } else if (attr.dataType === 'coded') {
        if (r.operator === '==') passed = val === r.value;
        else if (r.operator === '!=') passed = val !== r.value;
        else if (r.operator === 'in') passed = (r.values || []).includes(val);
        else if (r.operator === 'not_in') passed = !(r.values || []).includes(val);
      } else if (attr.dataType === 'date') {
        if (r.operator === 'between_dates') passed = val >= isoDateToDays(r.min) && val <= isoDateToDays(r.max);
        else if (r.operator === 'on_or_after') passed = val >= isoDateToDays(r.value);
        else if (r.operator === 'on_or_before') passed = val <= isoDateToDays(r.value);
      }

      zkRuleBools.push(passed);
      ruleResults.push({
        ...r,
        label: attr.label,
        outcome: passed ? 'PASS' : 'FAIL',
        reason: passed ? 'Satisfied by hospital-signed attribute.' : 'Does not satisfy criterion.',
      });
    }

    if (zkRuleBools.length > 0) {
      const gPassed = g.operator === 'OR' ? zkRuleBools.some(Boolean) : zkRuleBools.every(Boolean);
      zkGroupBools.push(gPassed);
    }

    groupResults.push({
      id: g.id,
      label: g.label,
      operator: g.operator,
      ruleResults,
    });
  }

  const zkEligible =
    zkRuleCount > 0 &&
    (criteria.rootOperator === 'OR' ? zkGroupBools.some(Boolean) : zkGroupBools.every(Boolean));

  return {
    zkRuleCount,
    zkEligible,
    hasReviewRules,
    hasMissingRequiredAttr,
    canSubmitFullyVerified: zkEligible && !hasReviewRules,
    canSubmitPartialZkForReview: zkEligible && hasReviewRules,
    groupResults,
  };
}

export function formatRuleSummary(r) {
  const attr = ATTRIBUTE_BY_ID[r.attributeId];
  const label = attr?.label || r.attributeId;
  const unit = attr?.unit && attr.dataType === 'number' ? ` ${attr.unit}` : '';
  if (r.support === 'review_only' || r.operator === 'review_required') {
    return `${label}: Human Review${r.note ? ` (${r.note})` : ''}`;
  }
  if (r.support === 'unsupported' || r.operator === 'unsupported') {
    return `${label}: Unsupported${r.note ? ` (${r.note})` : ''}`;
  }
  if (r.operator === 'between' || r.operator === 'between_dates') {
    return `${label} between ${r.min} and ${r.max}${unit}`;
  }
  if (r.operator === 'is_true') return `${label} is Yes`;
  if (r.operator === 'is_false') return `${label} is No`;
  if (r.operator === 'in' || r.operator === 'not_in') {
    const names = (r.values || []).map((c) => {
      const opt = attr?.options?.find((o) => o.code === c);
      return opt ? opt.label : String(c);
    });
    return `${label} ${r.operator === 'in' ? 'in' : 'not in'} [${names.join(', ')}]`;
  }
  if (r.operator === '==' || r.operator === '!=') {
    const opt = attr?.options?.find((o) => o.code === r.value);
    return `${label} ${r.operator} ${opt ? opt.label : r.value}${unit}`;
  }
  return `${label} ${r.operator} ${r.value}${unit}`;
}
