import React, { useEffect, useRef, useState } from 'react';
import '../../shared/workflow.css';

const API = import.meta.env.VITE_API_URL || '';

const defaults = {
  diagnosis: { field: 'diagnosis', op: 'eq', value: 'E11.9', system: 'http://hl7.org/fhir/sid/icd-10-cm' },
  glucose: { field: 'glucose', op: 'gte', value: 80, unit: 'mg/dL', system: 'http://loinc.org', code: '1558-6' },
  observed: { field: 'observed', op: 'gte', value: '2026-11-01' },
};

const labels = {
  diagnosis: 'Active diagnosis',
  glucose: 'Fasting glucose (mg/dL)',
  observed: 'Observation date (UTC)',
};

const ops = {
  eq: 'Equals',
  gte: 'At least / on or after',
  lte: 'At most / on or before',
};

const initial = {
  operator: 'AND',
  groups: [{ operator: 'AND', rules: [{ ...defaults.diagnosis }] }],
};

const statusTone = (s) =>
  ['ready', 'ISSUED', 'CLAIMED', 'ACCEPTED', 'SENT', 'ACTIVATED', 'DELIVERED', 'verified'].includes(s)
    ? 'good'
    : ['FAILED', 'failed', 'validation error', 'email missing', 'email unverified', 'DECLINED', 'EXPIRED', 'BOUNCED', 'missing', 'unverified'].includes(s)
    ? 'bad'
    : 'warn';

const deliveryLabels = {
  PENDING: 'Queued for dispatch',
  PROVIDER_ACCEPTED: 'Accepted by Resend (awaiting delivery webhook)',
  SMTP_ACCEPTED: 'Sent via SMTP mail server',
  DELIVERED: 'Confirmed delivered',
  DELAYED: 'Delivery delayed',
  BOUNCED: 'Bounced by recipient mail server',
  FAILED: 'Delivery failed',
  PROVIDER_ERROR: 'Provider rejected request',
  NOT_SENT_LOCAL_PREVIEW: 'Local dev preview only — no real email sent',
  BLOCKED_UNVERIFIED_EMAIL: 'Blocked: email missing or unverified',
  ALREADY_ACTIVATED: 'Account already activated',
  NOT_CONFIGURED: 'Email provider not configured',
};

function Status({ value }) {
  return (
    <span className="wf-status" data-tone={statusTone(value)}>
      {String(value).replaceAll('_', ' ')}
    </span>
  );
}

function Field({ label, children }) {
  return (
    <label className="field-group">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

function Logic({ value, onChange }) {
  return (
    <select className="input-control" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="AND">AND — all conditions</option>
      <option value="OR">OR — any condition</option>
    </select>
  );
}

function QueryBuilder({ query, onChange }) {
  function edit(fn) {
    const x = structuredClone(query);
    fn(x);
    onChange(x);
  }
  return (
    <div className="wf-stack">
      <Field label="Combine rule groups">
        <Logic value={query.operator} onChange={(v) => edit((x) => (x.operator = v))} />
      </Field>
      {query.groups.map((g, i) => (
        <fieldset className="wf-group" key={i}>
          <legend>GROUP {i + 1}</legend>
          <Field label="Match within group">
            <Logic value={g.operator} onChange={(v) => edit((x) => (x.groups[i].operator = v))} />
          </Field>
          {g.rules.map((r, j) => (
            <div className="wf-rule" key={j}>
              <Field label="Clinical field">
                <select
                  className="input-control"
                  value={r.field}
                  onChange={(e) => edit((x) => (x.groups[i].rules[j] = { ...defaults[e.target.value] }))}
                >
                  {Object.keys(defaults).map((f) => (
                    <option key={f} value={f}>
                      {labels[f]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Operator">
                <select
                  className="input-control"
                  value={r.op}
                  onChange={(e) => edit((x) => (x.groups[i].rules[j].op = e.target.value))}
                >
                  {(r.field === 'diagnosis' ? ['eq'] : ['gte', 'lte']).map((o) => (
                    <option key={o} value={o}>
                      {ops[o]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={r.field === 'diagnosis' ? 'ICD-10-CM code' : 'Value'}>
                {r.field === 'diagnosis' ? (
                  <select
                    className="input-control"
                    value={r.value}
                    onChange={(e) => edit((x) => (x.groups[i].rules[j].value = e.target.value))}
                  >
                    <option value="E11.9">E11.9 — Type 2 diabetes</option>
                    <option value="I10">I10 — Hypertension</option>
                  </select>
                ) : (
                  <input
                    className="input-control"
                    type={r.field === 'glucose' ? 'number' : 'date'}
                    min={r.field === 'glucose' ? 0 : undefined}
                    max={r.field === 'glucose' ? 2000 : undefined}
                    step={r.field === 'glucose' ? 1 : undefined}
                    required
                    value={r.value}
                    onChange={(e) =>
                      edit(
                        (x) =>
                          (x.groups[i].rules[j].value =
                            r.field === 'glucose' && e.target.value !== '' ? Number(e.target.value) : e.target.value)
                      )
                    }
                  />
                )}
              </Field>
              <button
                type="button"
                className="btn btn--danger-soft"
                disabled={g.rules.length === 1}
                onClick={() => edit((x) => x.groups[i].rules.splice(j, 1))}
              >
                Remove rule
              </button>
            </div>
          ))}
          <div className="wf-actions">
            <button
              type="button"
              className="btn btn--sm"
              disabled={g.rules.length >= 8}
              onClick={() => edit((x) => x.groups[i].rules.push({ ...defaults.diagnosis }))}
            >
              + Add rule
            </button>
            <button
              type="button"
              className="btn btn--sm btn--danger-soft"
              disabled={query.groups.length === 1}
              onClick={() => edit((x) => x.groups.splice(i, 1))}
            >
              Remove group
            </button>
          </div>
        </fieldset>
      ))}
      <div>
        <button
          type="button"
          className="btn"
          disabled={query.groups.length >= 4}
          onClick={() => edit((x) => x.groups.push({ operator: 'AND', rules: [{ ...defaults.diagnosis }] }))}
        >
          + Add group
        </button>
      </div>
    </div>
  );
}

function formatTs(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleString();
}

export default function Cohort({ token }) {
  const [q, setQ] = useState(initial);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState([]);
  const [issued, setIssued] = useState([]);
  const [batches, setBatches] = useState([]);
  const [emailConfig, setEmailConfig] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const lock = useRef(false);

  async function call(path, body) {
    const r = await fetch(API + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const x = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(x.error || 'Request failed');
    return x;
  }

  async function refresh() {
    const [batchRows, emailCfg] = await Promise.all([
      call('/api/hospital/batches'),
      call('/api/hospital/email-status').catch(() => null),
    ]);
    setBatches(batchRows);
    if (emailCfg) setEmailConfig(emailCfg);
  }

  async function act(name, fn) {
    if (lock.current) return;
    lock.current = true;
    setBusy(name);
    setError('');
    setMessage('');
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy('');
    }
  }

  useEffect(() => {
    if (token) void act('refresh', refresh);
  }, [token]);

  const ready = result?.rows.filter((r) => r.status === 'ready') || [];

  async function handleResend(invitationId) {
    await act(`resend:${invitationId}`, async () => {
      const res = await call(`/api/hospital/invitations/${invitationId}/resend`, {});
      setIssued((prev) => [
        {
          patient: `Resent (${res.emailMasked || 'verified email'})`,
          account: res.account,
          invitation: res.id,
          status: 'PENDING',
          activationExpiresAt: res.activationExpiresAt,
          emailStatus: res.emailStatus,
          emailDeliveryStatus: res.emailDeliveryStatus,
          emailProvider: res.emailProvider,
          realEmailSent: res.realEmailSent,
          emailMasked: res.emailMasked,
          emailPreview: res.emailPreview,
          error: res.error,
        },
        ...prev.filter((p) => p.invitation !== res.id),
      ]);
      await refresh();
      setMessage(
        res.realEmailSent
          ? `New activation code sent to ${res.emailMasked}. Any previous code was invalidated.`
          : 'New activation code generated as a local dev preview (no real email sent). Previous code invalidated.'
      );
    });
  }

  return (
    <section className="surface-card workflow" aria-busy={!!busy}>
      <header className="card-header card-header--divided">
        <div>
          <span className="eyebrow-mono">HOSPITAL // READ-ONLY EHR &amp; INVITATIONS</span>
          <h2 className="headline-lg">Cohort search &amp; email invitations</h2>
          <p className="wf-muted">
            Identify synthetic candidates, send single-use activation invitations by email, and issue credentials after patient activation.
          </p>
        </div>
        <div className="wf-actions">
          <span className="wf-status" data-tone="warn">
            SYNTHETIC DATA ONLY
          </span>
          {emailConfig && (
            <span className="wf-status" data-tone={emailConfig.configured ? 'good' : 'warn'}>
              {emailConfig.configured ? 'RESEND EMAIL CONFIGURED' : 'LOCAL PREVIEW ONLY (NO REAL EMAIL)'}
            </span>
          )}
        </div>
      </header>

      {emailConfig && !emailConfig.configured && (
        <div className="wf-message wf-muted">
          <strong>Local email preview mode:</strong> Server SMTP (<code>SMTP_HOST</code> / <code>SMTP_USER</code> /{' '}
          <code>SMTP_PASS</code>) or Resend (<code>RESEND_API_KEY</code> / <code>EMAIL_FROM</code>) settings are not
          configured, so real emails are not sent. Invitation dispatches return a clearly labeled local preview for
          development testing.
        </div>
      )}

      <p className="wf-muted">
        Active ICD-10-CM diagnosis · Fasting glucose LOINC 1558-6, mg/dL · Observation date UTC · Verified source email required
      </p>

      <form
        className="wf-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void act('search', async () => {
            const x = await call('/api/hospital/cohort/search', q);
            setResult(x);
            setSelected(x.rows.filter((r) => r.status === 'ready').map((r) => r.id));
          });
        }}
      >
        <fieldset disabled={!!busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <QueryBuilder
            query={q}
            onChange={(x) => {
              setQ(x);
              setResult(null);
              setSelected([]);
            }}
          />
        </fieldset>
        <span className="field-label">READ-ONLY QUERY PREVIEW</span>
        <pre className="wf-preview">
          {q.groups
            .map(
              (g) =>
                '(' +
                g.rules
                  .map((r) => `${labels[r.field]} ${{ eq: '=', gte: '≥', lte: '≤' }[r.op]} ${r.value}`)
                  .join(' ' + g.operator + ' ') +
                ')'
            )
            .join(' ' + q.operator + ' ')}
        </pre>
        <div>
          <button className="btn btn--cyan" disabled={!!busy}>
            {busy === 'search' ? 'Searching…' : 'Search cohort'}
          </button>
        </div>
      </form>

      {error && (
        <div className="wf-message wf-error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="wf-message wf-success" role="status">
          {message}
        </div>
      )}

      {result && (
        <div className="wf-stack">
          <h3 className="headline-md">Candidate review</h3>
          <div className="wf-grid">
            {[
              ['Candidates', result.rows.length],
              ['Ready to invite', ready.length],
              ['Blocked / errors', result.rows.length - ready.length],
              ['Selected', selected.length],
            ].map(([l, v]) => (
              <div className="wf-stat" key={l}>
                <span className="wf-muted">{l}</span>
                <strong className="wf-count">{v}</strong>
              </div>
            ))}
          </div>

          <div className="wf-actions">
            <button
              type="button"
              className="btn btn--sm"
              disabled={!!busy || !ready.length}
              onClick={() => setSelected(ready.map((r) => r.id))}
            >
              Select ready
            </button>
            <button
              type="button"
              className="btn btn--sm"
              disabled={!!busy || !selected.length}
              onClick={() => setSelected([])}
            >
              Clear selection
            </button>
          </div>

          <div className="wf-table">
            <table>
              <thead>
                <tr>
                  <th>Select</th>
                  <th>Patient</th>
                  <th>Diagnosis</th>
                  <th>Glucose (mg/dL)</th>
                  <th>Observation</th>
                  <th>Source email</th>
                  <th>Validation</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <input
                        aria-label={`Select ${r.id}`}
                        type="checkbox"
                        disabled={!!busy || r.status !== 'ready'}
                        checked={selected.includes(r.id)}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked ? [...selected, r.id] : selected.filter((x) => x !== r.id)
                          )
                        }
                      />
                    </td>
                    <td>
                      <code>{r.id}</code>
                    </td>
                    <td>{r.diagnosis}</td>
                    <td>{r.glucose ?? 'Missing'}</td>
                    <td>{r.date}</td>
                    <td>
                      <div className="wf-stack" style={{ gap: '4px' }}>
                        <span>{r.emailMasked || 'Missing'}</span>
                        <Status value={r.emailStatus || (r.emailVerified ? 'verified' : 'unverified')} />
                      </div>
                    </td>
                    <td>
                      <div className="wf-stack" style={{ gap: '4px' }}>
                        <Status value={r.status} />
                        {r.status !== 'ready' && r.validationReason && (
                          <span className="wf-muted">{r.validationReason}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!result.rows.length && <p className="wf-muted">No candidates match these conditions.</p>}
          </div>

          <p className="wf-muted">
            Candidates missing clinical values or a verified email cannot receive an invitation. Emails include only the opaque Account ID and a single-use activation code—never clinical data or passwords.
          </p>

          <div>
            <button
              type="button"
              className="btn btn--cyan"
              disabled={!!busy || !selected.length}
              onClick={() =>
                void act('prepare', async () => {
                  const rows = await call(`/api/hospital/cohort/${result.batch}/issue`, { selected });
                  setIssued((prev) => [
                    ...rows,
                    ...prev.filter((p) => !rows.some((r) => r.invitation && r.invitation === p.invitation)),
                  ]);
                  const sentCount = rows.filter((r) => r.realEmailSent).length;
                  const previewCount = rows.filter((r) => r.emailPreview).length;
                  const failCount = rows.filter((r) => r.status === 'failed' || r.emailStatus === 'FAILED').length;
                  setMessage(
                    `Invitation run finished: ${sentCount} sent via email provider, ${previewCount} local preview(s) (no real email sent), ${failCount} failed/blocked.`
                  );
                  await refresh();
                })
              }
            >
              {busy === 'prepare' ? 'Sending invitations…' : `Send email invitations (${selected.length})`}
            </button>
          </div>
        </div>
      )}

      {issued.length > 0 && (
        <div className="wf-stack">
          <h3 className="headline-md">Invitation email dispatch results</h3>
          {issued.map((r, i) => (
            <div className="wf-group" key={r.invitation || i}>
              <div className="wf-actions">
                <strong>{r.patient}</strong>
                <Status value={r.emailStatus || r.status} />
                {r.emailDeliveryStatus && (
                  <span className="wf-muted">{deliveryLabels[r.emailDeliveryStatus] || r.emailDeliveryStatus}</span>
                )}
              </div>
              {r.error && <p className="wf-error">{r.error}</p>}
              {r.account && (
                <div>
                  Account ID: <code className="wf-secret">{r.account}</code>
                  {r.emailMasked && <span className="wf-muted"> · Recipient: {r.emailMasked}</span>}
                </div>
              )}
              {r.activationExpiresAt && (
                <p className="wf-muted">Activation code expires: {formatTs(r.activationExpiresAt)}</p>
              )}
              {r.accountActivated && (
                <p className="wf-muted">Account already activated. Invitation added to patient&apos;s inbox.</p>
              )}
              {r.emailPreview && (
                <div className="wf-stack" style={{ gap: '8px' }}>
                  <div className="wf-message wf-muted" style={{ borderColor: 'var(--warning)' }}>
                    <strong>LOCAL EMAIL PREVIEW — NO REAL EMAIL SENT:</strong> {r.emailPreview.notice}
                  </div>
                  <pre className="wf-preview">
                    {[
                      `To: ${r.emailPreview.toMasked || 'synthetic-recipient'}`,
                      `Subject: ${r.emailPreview.subject}`,
                      '',
                      r.emailPreview.text,
                    ].join('\n')}
                  </pre>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="card-header card-header--divided">
        <div>
          <h3 className="headline-md">Batch issuance &amp; email status</h3>
          <p className="wf-muted">
            Track activation email status, resend expired or failed activation codes safely, and issue signed credentials after patient acceptance.
          </p>
        </div>
        <button type="button" className="btn" disabled={!!busy} onClick={() => void act('refresh', refresh)}>
          {busy === 'refresh' ? 'Refreshing…' : 'Refresh batch status'}
        </button>
      </div>

      {!batches.length && <p className="wf-muted">No invitation batches yet.</p>}

      {[...new Set(batches.map((b) => b.batch))].map((id) => {
        const rows = batches.filter((b) => b.batch === id);
        const eligible = rows.filter((b) => ['ACCEPTED', 'FAILED'].includes(b.status) && b.accountActivated).length;
        return (
          <div className="wf-group" key={id}>
            <div className="wf-actions">
              <strong>Batch</strong>
              <code>{id}</code>
            </div>
            <div className="wf-table">
              <table>
                <thead>
                  <tr>
                    <th>Patient / Recipient</th>
                    <th>Account</th>
                    <th>Invitation</th>
                    <th>Email &amp; delivery status</th>
                    <th>Activation expires</th>
                    <th>Credential</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((b) => {
                    const canResend =
                      !b.accountActivated && !['DECLINED', 'CLAIMED', 'ISSUED'].includes(b.status);
                    return (
                      <tr key={b.id}>
                        <td>
                          <div className="wf-stack" style={{ gap: '2px' }}>
                            <strong>{b.patientId || 'Synthetic'}</strong>
                            <span className="wf-muted">{b.emailMasked || '—'}</span>
                          </div>
                        </td>
                        <td>
                          <code>{b.account}</code>
                        </td>
                        <td>
                          <Status value={b.status} />
                        </td>
                        <td>
                          <div className="wf-stack" style={{ gap: '4px' }}>
                            <Status value={b.emailStatus || 'QUEUED'} />
                            <span className="wf-muted">
                              {deliveryLabels[b.emailDeliveryStatus] || b.emailDeliveryStatus}
                              {b.resendCount > 0 ? ` · Resent ${b.resendCount}×` : ''}
                            </span>
                            {b.emailLastError && <span className="wf-error">{b.emailLastError}</span>}
                          </div>
                        </td>
                        <td>
                          {b.accountActivated
                            ? 'Activated'
                            : b.activationExpiresAt
                            ? formatTs(b.activationExpiresAt)
                            : '—'}
                        </td>
                        <td>
                          <code>{b.credential || '—'}</code>
                        </td>
                        <td>
                          {canResend ? (
                            <button
                              type="button"
                              className="btn btn--sm"
                              disabled={!!busy}
                              onClick={() => void handleResend(b.id)}
                            >
                              {busy === `resend:${b.id}` ? 'Resending…' : 'Resend email'}
                            </button>
                          ) : (
                            <span className="wf-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div>
              <button
                type="button"
                className="btn btn--cyan"
                disabled={!!busy || !eligible}
                onClick={() =>
                  void act('issue', async () => {
                    const out = await call(`/api/hospital/batches/${id}/issue`, {});
                    await refresh();
                    setMessage(
                      `${out.filter((r) => r.status === 'ISSUED').length} issued; ${out.filter((r) => r.status === 'FAILED').length} failed.`
                    );
                    if (out.some((r) => r.error)) {
                      setError(out.filter((r) => r.error).map((r) => r.error).join('; '));
                    }
                  })
                }
              >
                Issue accepted / retry failed ({eligible})
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}
