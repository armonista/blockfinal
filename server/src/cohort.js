// Synthetic, read-only adapter. No live EHR connection or arbitrary SQL.
export const SYSTEM = 'http://hl7.org/fhir/sid/icd-10-cm';

export const fields = {
  diagnosis: { operators: ['eq'], system: SYSTEM },
  glucose: { operators: ['gte', 'lte'], unit: 'mg/dL', system: 'http://loinc.org', code: '1558-6' },
  observed: { operators: ['gte', 'lte'], semantics: 'Observation.effectiveDateTime UTC calendar date' },
};

const fixtures = [
  ['P001', 42, 110, '2026-11-15', 'E11.9', 'pandey.da@somaiya.edu', true],
  ['P002', 37, 110, '2026-11-20', 'E11.9', 'yashpanigrahi04@gmail.com', true],
  ['P003', 33, null, '2026-11-22', 'E11.9', 'p003.synthetic@aarogyan.example', true],
  ['P004', 67, 190, '2026-10-10', 'I10', 'p004.synthetic@aarogyan.example', false],
  ['P005', 49, 122, '2026-11-18', 'E11.9', null, false],
  ['P006', 29, 98, '2026-11-24', 'E11.9', 'p006.synthetic@aarogyan.example', true],
  ['P007', 54, 134, '2026-11-25', 'E11.9', 'p007.synthetic@aarogyan.example', true],
  ['P008', 61, 158, '2026-11-27', 'E11.9', 'p008.synthetic@aarogyan.example', true],
  ['P009', 46, 104, '2026-11-28', 'I10', 'p009.synthetic@aarogyan.example', true],
  ['P010', 58, 142, '2026-11-29', 'I10', 'p010.synthetic@aarogyan.example', true],
  ['P011', 39, 116, '2026-12-01', 'I10', 'p011.synthetic@aarogyan.example', true],
  ['P012', 71, 178, '2026-12-02', 'E11.9', 'p012.synthetic@aarogyan.example', true],
  ['P013', 44, 126, '2026-12-03', 'E11.9', 'p013.synthetic@aarogyan.example', false],
  ['P014', 52, null, '2026-12-04', 'I10', 'p014.synthetic@aarogyan.example', true],
  ['P015', 35, 108, '2026-12-05', 'E11.9', null, false],
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function maskEmail(email) {
  if (typeof email !== 'string' || !email.includes('@')) return null;
  const [local, domain] = email.trim().split('@');
  if (!local || !domain) return null;
  const prefix = local.slice(0, 2);
  return `${prefix}${'*'.repeat(Math.max(2, local.length - prefix.length))}@${domain}`;
}

export function validateCandidateForInvitation(row) {
  const email = typeof row?.email === 'string' ? row.email.trim() : '';
  if (row?.glucose == null || !Number.isInteger(row.glucose) || row.glucose < 0 || row.glucose > 2000) {
    return {
      ready: false,
      status: 'validation error',
      reason: 'Missing or invalid fasting glucose value.',
      emailStatus: email ? (row?.emailVerified ? 'verified' : 'unverified') : 'missing',
      emailMasked: maskEmail(email),
    };
  }
  if (!email || !EMAIL_RE.test(email)) {
    return {
      ready: false,
      status: 'email missing',
      reason: 'Patient email address is missing or invalid in the invitation source.',
      emailStatus: 'missing',
      emailMasked: null,
    };
  }
  if (row?.emailVerified !== true) {
    return {
      ready: false,
      status: 'email unverified',
      reason: 'Patient email address is not verified in the invitation source.',
      emailStatus: 'unverified',
      emailMasked: maskEmail(email),
    };
  }
  return {
    ready: true,
    status: 'ready',
    reason: 'Verified synthetic email and clinical fields ready.',
    emailStatus: 'verified',
    emailMasked: maskEmail(email),
  };
}

export const adapter = {
  async read() {
    return fixtures.map(([id, age, glucose, date, diagnosis, email, emailVerified]) => ({
      id,
      age,
      glucose,
      date,
      diagnosis,
      email,
      emailVerified,
      active: true,
    }));
  },
};

export function validateQuery(q) {
  if (!q || !['AND', 'OR'].includes(q.operator) || !Array.isArray(q.groups) || !q.groups.length || q.groups.length > 4) {
    throw Error('Invalid query groups');
  }
  for (const g of q.groups) {
    if (!['AND', 'OR'].includes(g.operator) || !Array.isArray(g.rules) || !g.rules.length || g.rules.length > 8) {
      throw Error('Invalid rules');
    }
    for (const r of g.rules) {
      const f = fields[r.field];
      if (!f || !f.operators.includes(r.op)) throw Error('Unsupported field/operator');
      if (r.field === 'diagnosis' && (r.system !== SYSTEM || !['E11.9', 'I10'].includes(r.value))) {
        throw Error('Invalid diagnosis coding');
      }
      if (
        r.field === 'glucose' &&
        (r.unit !== f.unit || r.system !== f.system || r.code !== f.code || !Number.isInteger(r.value) || r.value < 0 || r.value > 2000)
      ) {
        throw Error('Invalid glucose');
      }
      if (
        r.field === 'observed' &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(r.value) ||
          !Number.isFinite(Date.parse(r.value)) ||
          new Date(r.value).toISOString().slice(0, 10) !== r.value)
      ) {
        throw Error('Invalid date');
      }
    }
  }
  return q;
}

const combine = (op, x) => (op === 'AND' ? x.every(Boolean) : x.some(Boolean));

export function matches(row, q) {
  return combine(
    q.operator,
    q.groups.map((g) =>
      combine(
        g.operator,
        g.rules.map((r) => {
          const v = row[r.field === 'observed' ? 'date' : r.field];
          return v != null && (r.op === 'eq' ? row.active && v === r.value : r.op === 'gte' ? v >= r.value : v <= r.value);
        })
      )
    )
  );
}

export function credentialInput(row) {
  if (!Number.isInteger(row.glucose) || row.glucose < 0 || row.glucose > 2000) {
    throw Error('Missing or invalid fasting glucose');
  }
  return {
    patientReference: '',
    patientName: '',
    age: row.age,
    fastingGlucoseMgDl: row.glucose,
    diagnosisCode: row.diagnosis === 'E11.9' ? 101 : 102,
    labDate: row.date,
    validityDays: 365,
  };
}
