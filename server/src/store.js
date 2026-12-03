import {
  compileCriteriaForCircuit,
  hashCriteria,
  normalizeAndValidateCriteria,
} from '../../apps/shared/criteria.js';
import { all, audit, get, run } from './database.js';
import { computeRulesCommitment } from './zkPoseidon.js';

function mapRevision(r) {
  if (!r) return null;
  const criteria = JSON.parse(r.criteria_json);
  return {
    id: r.id,
    trialId: Number(r.trial_id),
    revision: Number(r.revision),
    schemaVersion: Number(r.schema_version || 2),
    status: r.status,
    protocolDescription: r.protocol_description || '',
    criteria,
    criteriaHash: r.criteria_hash,
    criteriaHashField: r.criteria_hash_field,
    rulesCommitment: r.rules_commitment,
    compiledRules: compileCriteriaForCircuit(criteria),
    zkRuleCount: Number(r.zk_rule_count || 0),
    hasReviewRules: Boolean(r.has_review_rules),
    createdBy: r.created_by || null,
    createdAt: r.created_at,
    publishedAt: r.published_at || null,
  };
}

function mapTrial(x, revisions = null) {
  if (!x) return null;
  const schemaVersion = Number(x.schema_version || 1);
  const revList = revisions ?? listTrialRevisionsSync(Number(x.id));
  const publishedRevisions = revList.filter((r) => r.status === 'PUBLISHED');
  const activeRevision = publishedRevisions[0] || revList[0] || null;

  return {
    id: Number(x.id),
    organizationId: x.organization_id,
    title: x.title,
    sponsor: x.sponsor,
    schemaVersion,
    minAge: Number(x.min_age),
    maxAge: Number(x.max_age),
    minBiomarker: Number(x.min_biomarker),
    maxBiomarker: Number(x.max_biomarker),
    requiredDiagnosis: Number(x.required_diagnosis),
    protocolDescription: x.protocol_description || '',
    latestRevision: Number(x.latest_revision || 1),
    status: x.status,
    createdAt: x.created_at,
    activeRevision,
    revisions: revList,
  };
}

function listTrialRevisionsSync(trialId) {
  return all(
    'SELECT * FROM trial_revisions WHERE trial_id=? ORDER BY revision DESC',
    [Number(trialId)]
  ).map(mapRevision);
}

export async function listTrials() {
  return all('SELECT * FROM trials ORDER BY id DESC').map((t) => mapTrial(t));
}

export async function getTrial(id) {
  return mapTrial(get('SELECT * FROM trials WHERE id=?', [Number(id)]));
}

export async function listTrialRevisions(trialId) {
  return listTrialRevisionsSync(trialId);
}

export async function getTrialRevision(trialId, revision) {
  return mapRevision(
    get('SELECT * FROM trial_revisions WHERE trial_id=? AND revision=?', [
      Number(trialId),
      Number(revision),
    ])
  );
}

function assertResearcherOwnsTrial(trial, actor) {
  if (!actor?.organizationId) {
    const err = new Error('Researcher is not assigned to an organization');
    err.statusCode = 403;
    throw err;
  }
  const org = get('SELECT id,status,type FROM organizations WHERE id=?', [actor.organizationId]);
  if (!org || org.type !== 'RESEARCH_ORG' || org.status !== 'APPROVED') {
    const err = new Error('Approved research organization required');
    err.statusCode = 403;
    throw err;
  }
  if (trial && trial.organizationId !== actor.organizationId) {
    const err = new Error('You do not own this trial');
    err.statusCode = 403;
    throw err;
  }
}

function legacyBoundsFromCriteria(criteria) {
  let minAge = 0,
    maxAge = 120,
    minBio = 0,
    maxBio = 2000,
    dx = 0;
  for (const g of criteria.groups || []) {
    for (const r of g.rules || []) {
      if (r.attributeId === 'age_years' && r.operator === 'between') {
        minAge = r.min;
        maxAge = r.max;
      } else if (r.attributeId === 'fasting_glucose_mg_dl' && r.operator === 'between') {
        minBio = r.min;
        maxBio = r.max;
      } else if (r.attributeId === 'diagnosis_code' && r.operator === '==') {
        dx = r.value;
      } else if (r.attributeId === 'diagnosis_code' && r.operator === 'in' && r.values?.length) {
        dx = r.values[0];
      }
    }
  }
  return { minAge, maxAge, minBio, maxBio, dx };
}

export async function createTrial(input, actor) {
  assertResearcherOwnsTrial(null, actor);
  const createdAt = new Date().toISOString();

  // Explicit Legacy v1 creation path (for backward compatibility & regression API script)
  if (!input.criteria) {
    run(
      `INSERT INTO trials(organization_id,title,sponsor,min_age,max_age,min_biomarker,max_biomarker,required_diagnosis,status,created_at,protocol_description,latest_revision,schema_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        actor.organizationId,
        input.title,
        input.sponsor,
        input.minAge,
        input.maxAge,
        input.minBiomarker,
        input.maxBiomarker,
        input.requiredDiagnosis,
        'OPEN',
        createdAt,
        input.protocolDescription || '',
        1,
        1,
      ]
    );
    const trial = mapTrial(
      get(
        `SELECT * FROM trials WHERE organization_id=? AND created_at=? AND title=? ORDER BY id DESC LIMIT 1`,
        [actor.organizationId, createdAt, input.title]
      )
    );
    if (!trial) throw new Error('Trial was inserted but could not be reloaded');
    audit('TRIAL_CREATED', actor, { trialId: trial.id, title: trial.title, schemaVersion: 1 });
    return trial;
  }

  // Schema v2 versioned flexible criteria trial
  const validated = normalizeAndValidateCriteria(input.criteria);
  const compiled = compileCriteriaForCircuit(validated.criteria);
  const { criteriaHash, criteriaHashField } = hashCriteria(validated.criteria);
  const bounds = legacyBoundsFromCriteria(validated.criteria);
  const publishNow = input.publishNow !== false;
  const trialStatus = publishNow ? 'OPEN' : 'DRAFT';
  const revStatus = publishNow ? 'PUBLISHED' : 'DRAFT';

  run(
    `INSERT INTO trials(organization_id,title,sponsor,min_age,max_age,min_biomarker,max_biomarker,required_diagnosis,status,created_at,protocol_description,latest_revision,schema_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      actor.organizationId,
      input.title,
      input.sponsor,
      bounds.minAge,
      bounds.maxAge,
      bounds.minBio,
      bounds.maxBio,
      bounds.dx,
      trialStatus,
      createdAt,
      input.protocolDescription || '',
      1,
      2,
    ]
  );

  const inserted = get(
    `SELECT * FROM trials WHERE organization_id=? AND created_at=? AND title=? ORDER BY id DESC LIMIT 1`,
    [actor.organizationId, createdAt, input.title]
  );
  if (!inserted) throw new Error('Trial was inserted but could not be reloaded');

  const trialId = Number(inserted.id);
  const rulesCommitment = await computeRulesCommitment(compiled, {
    trialId,
    revision: 1,
    criteriaHashField,
  });

  run(
    `INSERT INTO trial_revisions(id,trial_id,revision,schema_version,status,protocol_description,criteria_json,criteria_hash,criteria_hash_field,rules_commitment,zk_rule_count,has_review_rules,created_by,created_at,published_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      crypto.randomUUID(),
      trialId,
      1,
      2,
      revStatus,
      input.protocolDescription || '',
      JSON.stringify(validated.criteria),
      criteriaHash,
      criteriaHashField,
      rulesCommitment,
      validated.zkRuleCount,
      validated.hasReviewRules ? 1 : 0,
      actor.userId || null,
      createdAt,
      publishNow ? createdAt : null,
    ]
  );

  audit('TRIAL_CREATED', actor, {
    trialId,
    title: input.title,
    schemaVersion: 2,
    revision: 1,
    revStatus,
    criteriaHash,
  });
  if (publishNow) {
    audit('TRIAL_REVISION_PUBLISHED', actor, { trialId, revision: 1, criteriaHash });
  }
  return getTrial(trialId);
}

export async function createTrialRevision(trialId, input, actor) {
  const trial = await getTrial(trialId);
  if (!trial) {
    const err = new Error('Trial not found');
    err.statusCode = 404;
    throw err;
  }
  assertResearcherOwnsTrial(trial, actor);
  if (trial.schemaVersion !== 2) {
    const err = new Error('Legacy v1 trials cannot be edited with v2 revisions. Create a new v2 trial.');
    err.statusCode = 400;
    throw err;
  }

  const validated = normalizeAndValidateCriteria(input.criteria);
  const compiled = compileCriteriaForCircuit(validated.criteria);
  const { criteriaHash, criteriaHashField } = hashCriteria(validated.criteria);
  const nextRevision = Number(trial.latestRevision || 1) + 1;
  const publishNow = Boolean(input.publishNow);
  const revStatus = publishNow ? 'PUBLISHED' : 'DRAFT';
  const now = new Date().toISOString();

  const rulesCommitment = await computeRulesCommitment(compiled, {
    trialId,
    revision: nextRevision,
    criteriaHashField,
  });

  run(
    `INSERT INTO trial_revisions(id,trial_id,revision,schema_version,status,protocol_description,criteria_json,criteria_hash,criteria_hash_field,rules_commitment,zk_rule_count,has_review_rules,created_by,created_at,published_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      crypto.randomUUID(),
      trialId,
      nextRevision,
      2,
      revStatus,
      input.protocolDescription ?? trial.protocolDescription ?? '',
      JSON.stringify(validated.criteria),
      criteriaHash,
      criteriaHashField,
      rulesCommitment,
      validated.zkRuleCount,
      validated.hasReviewRules ? 1 : 0,
      actor.userId || null,
      now,
      publishNow ? now : null,
    ]
  );

  run('UPDATE trials SET latest_revision=?, status=CASE WHEN ? THEN ? ELSE status END WHERE id=?', [
    nextRevision,
    publishNow ? 1 : 0,
    'OPEN',
    trialId,
  ]);

  audit('TRIAL_REVISION_CREATED', actor, {
    trialId,
    revision: nextRevision,
    status: revStatus,
    criteriaHash,
  });
  if (publishNow) {
    audit('TRIAL_REVISION_PUBLISHED', actor, { trialId, revision: nextRevision, criteriaHash });
  }
  return getTrialRevision(trialId, nextRevision);
}

export async function updateDraftRevision(trialId, revision, input, actor) {
  const trial = await getTrial(trialId);
  if (!trial) {
    const err = new Error('Trial not found');
    err.statusCode = 404;
    throw err;
  }
  assertResearcherOwnsTrial(trial, actor);

  const existing = await getTrialRevision(trialId, revision);
  if (!existing) {
    const err = new Error('Trial revision not found');
    err.statusCode = 404;
    throw err;
  }
  if (existing.status !== 'DRAFT') {
    const err = new Error(
      `Revision ${revision} is ${existing.status} and immutable. Create a new revision instead.`
    );
    err.statusCode = 409;
    throw err;
  }

  const validated = normalizeAndValidateCriteria(input.criteria);
  const compiled = compileCriteriaForCircuit(validated.criteria);
  const { criteriaHash, criteriaHashField } = hashCriteria(validated.criteria);
  const rulesCommitment = await computeRulesCommitment(compiled, {
    trialId,
    revision,
    criteriaHashField,
  });

  run(
    `UPDATE trial_revisions SET protocol_description=?, criteria_json=?, criteria_hash=?, criteria_hash_field=?, rules_commitment=?, zk_rule_count=?, has_review_rules=? WHERE trial_id=? AND revision=?`,
    [
      input.protocolDescription ?? existing.protocolDescription,
      JSON.stringify(validated.criteria),
      criteriaHash,
      criteriaHashField,
      rulesCommitment,
      validated.zkRuleCount,
      validated.hasReviewRules ? 1 : 0,
      trialId,
      revision,
    ]
  );

  audit('TRIAL_DRAFT_UPDATED', actor, { trialId, revision, criteriaHash });
  return getTrialRevision(trialId, revision);
}

export async function publishTrialRevision(trialId, revision, actor) {
  const trial = await getTrial(trialId);
  if (!trial) {
    const err = new Error('Trial not found');
    err.statusCode = 404;
    throw err;
  }
  assertResearcherOwnsTrial(trial, actor);

  const existing = await getTrialRevision(trialId, revision);
  if (!existing) {
    const err = new Error('Trial revision not found');
    err.statusCode = 404;
    throw err;
  }
  if (existing.status === 'PUBLISHED') {
    const err = new Error(`Revision ${revision} is already published.`);
    err.statusCode = 409;
    throw err;
  }

  const now = new Date().toISOString();
  run(`UPDATE trial_revisions SET status='PUBLISHED', published_at=? WHERE trial_id=? AND revision=?`, [
    now,
    trialId,
    revision,
  ]);
  run(`UPDATE trials SET status='OPEN', protocol_description=? WHERE id=?`, [
    existing.protocolDescription,
    trialId,
  ]);

  audit('TRIAL_REVISION_PUBLISHED', actor, {
    trialId,
    revision,
    criteriaHash: existing.criteriaHash,
  });
  return getTrialRevision(trialId, revision);
}
