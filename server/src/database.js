import 'dotenv/config';
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';
import bcrypt from 'bcryptjs';
import {
  compileCriteriaForCircuit,
  hashCriteria,
  normalizeAndValidateCriteria,
} from '../../apps/shared/criteria.js';
import { computeRulesCommitment } from './zkPoseidon.js';

const require = createRequire(import.meta.url);
const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
const SQL = await initSqlJs({ locateFile: () => wasmPath });

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultDbFile = path.join(here, '..', 'data', 'aarogyan.sqlite');
const dbFile = defaultDbFile; // Always keep SQLite in this project's server/data folder.
const dataDir = path.dirname(dbFile);
fs.mkdirSync(dataDir, { recursive: true });

export const db = fs.existsSync(dbFile)
  ? new SQL.Database(fs.readFileSync(dbFile))
  : new SQL.Database();

function persist() {
  const bytes = Buffer.from(db.export());
  const tmp = `${dbFile}.tmp`;
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, dbFile);
}

let inTransaction = false;
export function atomic(fn) {
  if (inTransaction) throw Error("Nested transaction");
  db.run("BEGIN"); inTransaction = true;
  try { const result = fn(); db.run("COMMIT"); persist(); return result; }
  catch(e) { try { db.run("ROLLBACK"); } catch {} throw e; }
  finally { inTransaction = false; }
}
export function run(sql, params = []) {
  db.run(sql, params);
  if (!inTransaction) persist();
}

export function get(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    return stmt.step() ? stmt.getAsObject() : null;
  } finally {
    stmt.free();
  }
}

export function all(sql, params = []) {
  const stmt = db.prepare(sql);
  const rows = [];
  try {
    stmt.bind(params);
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function hasColumn(table, column) {
  const cols = all(`PRAGMA table_info(${table})`);
  return cols.some((c) => c.name === column);
}

function ensureColumn(table, column, definition) {
  if (!hasColumn(table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

function execSchema() {
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK(type IN ('HOSPITAL','RESEARCH_ORG')),
      name TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('PENDING','APPROVED','REJECTED','SUSPENDED')),
      public_key TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      approved_at TEXT
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('ADMIN','HOSPITAL','RESEARCHER')),
      organization_id TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY(organization_id) REFERENCES organizations(id)
    );
    CREATE TABLE IF NOT EXISTS trials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      organization_id TEXT NOT NULL,
      title TEXT NOT NULL,
      sponsor TEXT NOT NULL,
      min_age INTEGER NOT NULL,
      max_age INTEGER NOT NULL,
      min_biomarker INTEGER NOT NULL,
      max_biomarker INTEGER NOT NULL,
      required_diagnosis INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_at TEXT NOT NULL,
      FOREIGN KEY(organization_id) REFERENCES organizations(id)
    );
    CREATE TABLE IF NOT EXISTS trial_revisions (
      id TEXT PRIMARY KEY,
      trial_id INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      schema_version INTEGER NOT NULL DEFAULT 2,
      status TEXT NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','ARCHIVED')),
      protocol_description TEXT NOT NULL DEFAULT '',
      criteria_json TEXT NOT NULL,
      criteria_hash TEXT NOT NULL,
      criteria_hash_field TEXT NOT NULL,
      rules_commitment TEXT NOT NULL,
      zk_rule_count INTEGER NOT NULL DEFAULT 0,
      has_review_rules INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      created_at TEXT NOT NULL,
      published_at TEXT,
      UNIQUE(trial_id, revision),
      FOREIGN KEY(trial_id) REFERENCES trials(id)
    );
    CREATE TABLE IF NOT EXISTS credentials (
      credential_id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      issuer_hospital_id TEXT NOT NULL,
      issuer_name TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      credential_commitment TEXT NOT NULL,
      issued_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      revoked_at TEXT,
      revocation_reason TEXT,
      FOREIGN KEY(organization_id) REFERENCES organizations(id)
    );
    CREATE TABLE IF NOT EXISTS matches (
      match_id TEXT PRIMARY KEY,
      trial_id INTEGER NOT NULL,
      ephemeral_patient TEXT NOT NULL,
      credential_commitment TEXT NOT NULL,
      verified_at TEXT NOT NULL,
      verification TEXT NOT NULL,
      tx_hash TEXT,
      block_number INTEGER,
      FOREIGN KEY(trial_id) REFERENCES trials(id)
    );
    CREATE TABLE IF NOT EXISTS audit (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      actor_user_id TEXT,
      actor_role TEXT,
      organization_id TEXT,
      details_json TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS patient_accounts (
      id TEXT PRIMARY KEY,
      org TEXT NOT NULL,
      recipient TEXT NOT NULL,
      password TEXT,
      activation TEXT,
      expires INTEGER,
      activated_at TEXT,
      email_verified INTEGER NOT NULL DEFAULT 1,
      created_at TEXT,
      UNIQUE(org, recipient)
    );
    CREATE TABLE IF NOT EXISTS invitations (
      id TEXT PRIMARY KEY,
      org TEXT NOT NULL,
      account TEXT NOT NULL,
      batch TEXT NOT NULL,
      status TEXT NOT NULL,
      credential TEXT,
      expires INTEGER,
      delivery TEXT,
      nonce TEXT,
      nonceExpires INTEGER,
      nonceSession TEXT,
      activation_hash TEXT,
      activation_expires_at INTEGER,
      activation_used_at INTEGER,
      email_status TEXT NOT NULL DEFAULT 'QUEUED',
      email_delivery_status TEXT NOT NULL DEFAULT 'PENDING',
      email_provider TEXT,
      email_provider_id TEXT,
      email_last_error TEXT,
      email_sent_at INTEGER,
      email_delivered_at INTEGER,
      resend_count INTEGER NOT NULL DEFAULT 0,
      last_resend_at INTEGER,
      created_at INTEGER,
      UNIQUE(batch, account)
    );
    CREATE TABLE IF NOT EXISTS email_events (
      id TEXT PRIMARY KEY,
      invitation_id TEXT,
      provider TEXT NOT NULL,
      provider_message_id TEXT,
      event_type TEXT NOT NULL,
      status TEXT NOT NULL,
      detail TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      subject_type TEXT NOT NULL CHECK(subject_type IN ('USER','PATIENT')),
      subject_id TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_password_resets_code_hash ON password_resets(code_hash);
  `);

  // Non-destructive additive migrations for existing databases
  ensureColumn('trials', 'protocol_description', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('trials', 'latest_revision', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('trials', 'schema_version', 'INTEGER NOT NULL DEFAULT 1');

  ensureColumn('credentials', 'credential_schema_version', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('credentials', 'present_mask', 'INTEGER NOT NULL DEFAULT 7');

  ensureColumn('matches', 'trial_revision', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('matches', 'criteria_hash', 'TEXT');
  ensureColumn('matches', 'rules_commitment', 'TEXT');
  ensureColumn('matches', 'eligibility_status', "TEXT NOT NULL DEFAULT 'LEGACY_V1'");
  ensureColumn('matches', 'schema_version', 'INTEGER NOT NULL DEFAULT 1');

  ensureColumn('patient_accounts', 'activated_at', 'TEXT');
  ensureColumn('patient_accounts', 'email_verified', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('patient_accounts', 'created_at', 'TEXT');

  ensureColumn('invitations', 'delivery', 'TEXT');
  ensureColumn('invitations', 'nonce', 'TEXT');
  ensureColumn('invitations', 'nonceExpires', 'INTEGER');
  ensureColumn('invitations', 'nonceSession', 'TEXT');
  ensureColumn('invitations', 'activation_hash', 'TEXT');
  ensureColumn('invitations', 'activation_expires_at', 'INTEGER');
  ensureColumn('invitations', 'activation_used_at', 'INTEGER');
  ensureColumn('invitations', 'email_status', "TEXT NOT NULL DEFAULT 'QUEUED'");
  ensureColumn('invitations', 'email_delivery_status', "TEXT NOT NULL DEFAULT 'PENDING'");
  ensureColumn('invitations', 'email_provider', 'TEXT');
  ensureColumn('invitations', 'email_provider_id', 'TEXT');
  ensureColumn('invitations', 'email_last_error', 'TEXT');
  ensureColumn('invitations', 'email_sent_at', 'INTEGER');
  ensureColumn('invitations', 'email_delivered_at', 'INTEGER');
  ensureColumn('invitations', 'resend_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('invitations', 'last_resend_at', 'INTEGER');
  ensureColumn('invitations', 'created_at', 'INTEGER');

  db.run('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)', ['schema_version', '3']);
  persist();
}

execSchema();

const now = new Date().toISOString();
if (!get('SELECT id FROM organizations WHERE id=?', ['org-hospital-demo'])) {
  run(`INSERT INTO organizations(id,type,name,status,public_key,created_at,approved_at) VALUES(?,?,?,?,?,?,?)`,
    ['org-hospital-demo', 'HOSPITAL', 'AAROGYAN Demo Hospital', 'APPROVED', '', now, now]);
}
if (!get('SELECT id FROM organizations WHERE id=?', ['org-research-demo'])) {
  run(`INSERT INTO organizations(id,type,name,status,public_key,created_at,approved_at) VALUES(?,?,?,?,?,?,?)`,
    ['org-research-demo', 'RESEARCH_ORG', 'AAROGYAN Demo Research Centre', 'APPROVED', '', now, now]);
}

async function seedUser(email, password, displayName, role, organizationId = null) {
  if (get('SELECT id FROM users WHERE email=?', [email])) return;
  const hash = await bcrypt.hash(password, 10);
  run(`INSERT INTO users(id,email,password_hash,display_name,role,organization_id,active,created_at) VALUES(?,?,?,?,?,?,1,?)`,
    [crypto.randomUUID(), email, hash, displayName, role, organizationId, now]);
}
await seedUser('admin@aarogyan.local', 'Admin@123', 'AAROGYAN Administrator', 'ADMIN', null);
await seedUser('hospital@aarogyan.local', 'Hospital@123', 'Demo Hospital Operator', 'HOSPITAL', 'org-hospital-demo');
await seedUser('researcher@aarogyan.local', 'Research@123', 'Demo Researcher', 'RESEARCHER', 'org-research-demo');

// Preserve explicit Legacy v1 trial #1001 if DB has no trials yet
if (!get('SELECT id FROM trials LIMIT 1')) {
  run(`INSERT INTO trials(id,organization_id,title,sponsor,min_age,max_age,min_biomarker,max_biomarker,required_diagnosis,status,created_at,protocol_description,latest_revision,schema_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      1001,
      'org-research-demo',
      'Metabolic Health Study (Legacy v1)',
      'Demo Research Institute',
      18,
      65,
      70,
      140,
      101,
      'OPEN',
      '2026-10-04T00:00:00.000Z',
      'Legacy fixed-schema metabolic study (v1 credential & circuit compatibility).',
      1,
      1,
    ]);
}

// Seed one sample v2 versioned trial (#1002) if no v2 trial exists yet
if (!get('SELECT id FROM trials WHERE schema_version=2 LIMIT 1')) {
  const sampleCriteria = {
    schemaVersion: 2,
    rootOperator: 'AND',
    groups: [
      {
        id: 'core-eligibility',
        label: 'Core Metabolic & Glycemic Inclusion',
        operator: 'AND',
        rules: [
          { id: 'r1', attributeId: 'age_years', operator: 'between', min: 21, max: 65 },
          { id: 'r2', attributeId: 'fasting_glucose_mg_dl', operator: 'between', min: 80, max: 180 },
          { id: 'r3', attributeId: 'diagnosis_code', operator: 'in', values: [101, 104] },
          { id: 'r4', attributeId: 'hba1c_percent', operator: '<=', value: 9.5 },
        ],
      },
      {
        id: 'safety-exclusions',
        label: 'Safety Exclusions',
        operator: 'AND',
        rules: [
          { id: 'r5', attributeId: 'pregnant', operator: 'is_false' },
        ],
      },
    ],
  };
  const validated = normalizeAndValidateCriteria(sampleCriteria);
  const compiled = compileCriteriaForCircuit(validated.criteria);
  const { criteriaHash, criteriaHashField } = hashCriteria(validated.criteria);
  const v2CreatedAt = '2026-12-01T00:00:00.000Z';

  run(`INSERT INTO trials(organization_id,title,sponsor,min_age,max_age,min_biomarker,max_biomarker,required_diagnosis,status,created_at,protocol_description,latest_revision,schema_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      'org-research-demo',
      'Precision Glycemic Control Trial (v2)',
      'AAROGYAN Demo Research Centre',
      21,
      65,
      80,
      180,
      101,
      'OPEN',
      v2CreatedAt,
      'Adults aged 21–65 with Type 2 Diabetes or Cardiovascular Disorder, fasting glucose 80–180 mg/dL, verified HbA1c <= 9.5%, and verified non-pregnant status.',
      1,
      2,
    ]);

  const seededV2 = get(
    `SELECT id FROM trials WHERE organization_id=? AND created_at=? AND title=? ORDER BY id DESC LIMIT 1`,
    ['org-research-demo', v2CreatedAt, 'Precision Glycemic Control Trial (v2)']
  );
  const seededV2Id = Number(seededV2.id);

  const rulesCommitment = await computeRulesCommitment(compiled, {
    trialId: seededV2Id,
    revision: 1,
    criteriaHashField,
  });

  run(`INSERT INTO trial_revisions(id,trial_id,revision,schema_version,status,protocol_description,criteria_json,criteria_hash,criteria_hash_field,rules_commitment,zk_rule_count,has_review_rules,created_by,created_at,published_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      crypto.randomUUID(),
      seededV2Id,
      1,
      2,
      'PUBLISHED',
      'Adults aged 21–65 with Type 2 Diabetes or Cardiovascular Disorder, fasting glucose 80–180 mg/dL, verified HbA1c <= 9.5%, and verified non-pregnant status.',
      JSON.stringify(validated.criteria),
      criteriaHash,
      criteriaHashField,
      rulesCommitment,
      validated.zkRuleCount,
      validated.hasReviewRules ? 1 : 0,
      'seed',
      v2CreatedAt,
      v2CreatedAt,
    ]);
}

// Seed team-shared demo credential, cohort invitation batch (P006–P008), and sample match
// so every developer starts with identical baseline UI state while keeping P001–P005 uninvited for live tests.
const demoCredentialId = 'BMVC-2026-DEMO0006';
const demoNowMs = Date.now();
const demoIssuedAt = new Date(demoNowMs - 2 * 3600 * 1000).toISOString();
const demoCredExpiresAt = new Date(demoNowMs + 365 * 24 * 3600 * 1000).toISOString();
const demoPayloadHash = '0x' + createHash('sha256').update(`${demoCredentialId}:P006:org-hospital-demo`).digest('hex');
const demoCredentialCommitment = '14195803523610255694059206845826120201398572670052195469901404819008496298103';

if (!get('SELECT credential_id FROM credentials LIMIT 1')) {
  run(
    `INSERT INTO credentials(credential_id,organization_id,issuer_hospital_id,issuer_name,payload_hash,credential_commitment,issued_at,expires_at,status,credential_schema_version,present_mask)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    [
      demoCredentialId,
      'org-hospital-demo',
      'HOSP-DEMO-001',
      'AAROGYAN Demo Hospital',
      demoPayloadHash,
      demoCredentialCommitment,
      demoIssuedAt,
      demoCredExpiresAt,
      'ACTIVE',
      2,
      7,
    ]
  );
}

if (!get('SELECT id FROM invitations LIMIT 1')) {
  const recipientKey = process.env.JWT_SECRET || 'synthetic-development-only';
  const hmacRecipient = (patientId) =>
    createHmac('sha256', recipientKey).update(`org-hospital-demo:${patientId}`).digest('hex');
  const demoPatientPassHash = await bcrypt.hash('DemoPatient!2026', 10);
  const demoBatchId = 'demo-batch-2026-cohort';
  const demoInvExpiry = demoNowMs + 7 * 24 * 3600 * 1000;
  const demoActExpiry = demoNowMs + 48 * 3600 * 1000;
  const demoCreatedMs = demoNowMs - 2 * 3600 * 1000;

  const seedInvitations = [
    {
      accountId: '00000000-0000-4000-8000-000000000006',
      patientId: 'P006',
      invId: '00000000-0000-4000-8100-000000000006',
      passwordHash: demoPatientPassHash,
      activatedAt: demoIssuedAt,
      status: 'CLAIMED',
      credential: demoCredentialId,
      emailStatus: 'ACTIVATED',
      emailDeliveryStatus: 'NOT_SENT_LOCAL_PREVIEW',
      activationHash: null,
      activationUsedAt: demoCreatedMs + 60000,
    },
    {
      accountId: '00000000-0000-4000-8000-000000000007',
      patientId: 'P007',
      invId: '00000000-0000-4000-8100-000000000007',
      passwordHash: demoPatientPassHash,
      activatedAt: demoIssuedAt,
      status: 'ACCEPTED',
      credential: null,
      emailStatus: 'ACTIVATED',
      emailDeliveryStatus: 'NOT_SENT_LOCAL_PREVIEW',
      activationHash: null,
      activationUsedAt: demoCreatedMs + 120000,
    },
    {
      accountId: '00000000-0000-4000-8000-000000000008',
      patientId: 'P008',
      invId: '00000000-0000-4000-8100-000000000008',
      passwordHash: null,
      activatedAt: null,
      status: 'PENDING',
      credential: null,
      emailStatus: 'LOCAL_PREVIEW',
      emailDeliveryStatus: 'NOT_SENT_LOCAL_PREVIEW',
      activationHash: createHash('sha256').update('demo-pending-p008').digest('hex'),
      activationUsedAt: null,
    },
  ];

  for (const row of seedInvitations) {
    const rec = hmacRecipient(row.patientId);
    if (!get('SELECT id FROM patient_accounts WHERE org=? AND recipient=?', ['org-hospital-demo', rec])) {
      run(
        `INSERT INTO patient_accounts(id,org,recipient,password,activation,expires,activated_at,email_verified,created_at)
         VALUES(?,?,?,?,NULL,?,?,1,?)`,
        [row.accountId, 'org-hospital-demo', rec, row.passwordHash, demoInvExpiry, row.activatedAt, demoIssuedAt]
      );
      run(
        `INSERT INTO invitations(
          id,org,account,batch,status,credential,expires,activation_hash,activation_expires_at,activation_used_at,
          email_status,email_delivery_status,email_provider,email_sent_at,resend_count,created_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)`,
        [
          row.invId,
          'org-hospital-demo',
          row.accountId,
          demoBatchId,
          row.status,
          row.credential,
          demoInvExpiry,
          row.activationHash,
          demoActExpiry,
          row.activationUsedAt,
          row.emailStatus,
          row.emailDeliveryStatus,
          'local_preview',
          demoCreatedMs,
          demoCreatedMs,
        ]
      );
    }
  }
}

if (!get('SELECT match_id FROM matches LIMIT 1')) {
  const sampleTrial = get('SELECT id FROM trials WHERE schema_version=2 ORDER BY id ASC LIMIT 1');
  const sampleRev = sampleTrial
    ? get('SELECT revision, criteria_hash, rules_commitment FROM trial_revisions WHERE trial_id=? AND status=? ORDER BY revision DESC LIMIT 1', [
        sampleTrial.id,
        'PUBLISHED',
      ])
    : null;
  if (sampleTrial && sampleRev) {
    run(
      `INSERT INTO matches(match_id,trial_id,trial_revision,criteria_hash,rules_commitment,eligibility_status,schema_version,ephemeral_patient,credential_commitment,verified_at,verification,tx_hash,block_number)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        '00000000-0000-4000-9000-000000000001',
        sampleTrial.id,
        sampleRev.revision,
        sampleRev.criteria_hash,
        sampleRev.rules_commitment,
        'DEMO_ONLY',
        2,
        '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        demoCredentialCommitment,
        demoIssuedAt,
        'DEMO_ONLY',
        null,
        null,
      ]
    );
  }
}

export function audit(action, actor = {}, details = {}) {
  run(`INSERT INTO audit(id,action,actor_user_id,actor_role,organization_id,details_json,timestamp) VALUES(?,?,?,?,?,?,?)`, [
    crypto.randomUUID(),
    action,
    actor.userId || null,
    actor.role || null,
    actor.organizationId || null,
    JSON.stringify(details),
    new Date().toISOString(),
  ]);
}

export function dbPath() {
  return dbFile;
}
