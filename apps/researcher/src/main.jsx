import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { IconEmpty, IconInfo, IconLogout, IconRefresh, IconScience, IconVisibilityOff } from '../../shared/Icons.jsx';
import './styles.css';

const API = import.meta.env.VITE_API_URL || '';
const initial = {
  title: '',
  sponsor: '',
  minAge: 18,
  maxAge: 65,
  minBiomarker: 70,
  maxBiomarker: 140,
  requiredDiagnosis: 101,
};

function verificationPillClass(v) {
  if (v === 'ON_CHAIN') return 'status-pill--success';
  if (v === 'DEMO_ONLY') return 'status-pill--warning';
  return 'status-pill--cyan';
}

function App() {
  const [token, setToken] = useState(localStorage.getItem('bm-research-token') || '');
  const [user, setUser] = useState(null);
  const [email, setEmail] = useState('researcher@aarogyan.local');
  const [password, setPassword] = useState('Research@123');
  const [trials, setTrials] = useState([]);
  const [matches, setMatches] = useState([]);
  const [selectedTrialId, setSelectedTrialId] = useState(null);
  const [form, setForm] = useState(initial);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState('info');
  const [signingIn, setSigningIn] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const auth = () => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  });

  function notify(msg, tone = 'info') {
    setMessage(msg);
    setMessageTone(tone);
  }

  function logout() {
    localStorage.removeItem('bm-research-token');
    setToken('');
    setUser(null);
    setMatches([]);
    setSelectedTrialId(null);
  }

  async function refresh(explicitToken) {
    const t = typeof explicitToken === 'string' ? explicitToken : token;
    try {
      const trialsRes = await fetch(`${API}/api/trials`);
      if (trialsRes.ok) setTrials(await trialsRes.json());
      if (t) {
        const m = await fetch(`${API}/api/matches`, { headers: { Authorization: `Bearer ${t}` } });
        if (m.ok) {
          setMatches(await m.json());
        } else if (m.status === 401) {
          localStorage.removeItem('bm-research-token');
          setToken('');
          setUser(null);
          notify('Session expired. Please log in again.', 'error');
        } else {
          const x = await m.json().catch(() => ({}));
          notify(x.error || 'Could not refresh anonymous matches.', 'error');
        }
      }
    } catch (err) {
      notify(err.message || 'Could not reach API.', 'error');
    }
  }

  async function login(e) {
    e.preventDefault();
    setSigningIn(true);
    setMessage('');
    try {
      const r = await fetch(`${API}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const x = await r.json();
      if (!r.ok) {
        notify(x.error || 'Login failed', 'error');
        return;
      }
      if (x.user.role !== 'RESEARCHER') {
        notify('This account is not a Researcher account', 'error');
        return;
      }
      localStorage.setItem('bm-research-token', x.token);
      setToken(x.token);
      setUser(x.user);
      notify('Authenticated to Researcher Portal.', 'success');
      setTimeout(() => refresh(x.token), 0);
    } catch (err) {
      notify(err.message || 'Network error during login.', 'error');
    } finally {
      setSigningIn(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function restore() {
      try {
        await refresh(token);
        if (token) {
          const r = await fetch(`${API}/api/auth/me`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!r.ok) throw new Error('Session expired');
          const x = await r.json();
          if (x.user?.role !== 'RESEARCHER') throw new Error('Not a Researcher account');
          if (!cancelled) setUser(x.user);
        }
      } catch (e) {
        if (!cancelled) {
          localStorage.removeItem('bm-research-token');
          setToken('');
          setUser(null);
          notify(e.message || 'Could not restore session.', 'error');
        }
      }
    }
    restore();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!token || !user) return;
    const id = setInterval(() => {
      refresh(token).catch(() => {});
    }, 5000);
    return () => clearInterval(id);
  }, [token, user]);

  async function submit(e) {
    e.preventDefault();
    setPublishing(true);
    try {
      const body = Object.fromEntries(
        Object.entries(form).map(([k, v]) => (['title', 'sponsor'].includes(k) ? [k, v] : [k, Number(v)]))
      );
      const r = await fetch(`${API}/api/trials`, {
        method: 'POST',
        headers: auth(),
        body: JSON.stringify(body),
      });
      const x = await r.json();
      if (!r.ok) {
        notify(x.error || 'Could not create trial', 'error');
        return;
      }
      setForm(initial);
      notify(`Trial #${x.id} published to open registry.`, 'success');
      refresh(token);
    } catch (err) {
      notify(err.message || 'Could not create trial', 'error');
    } finally {
      setPublishing(false);
    }
  }

  if (!token || !user) {
    return (
      <div className="cyber-shell">
        <div className="ambient-glows" aria-hidden="true">
          <div className="ambient-glow ambient-glow--lime" />
          <div className="ambient-glow ambient-glow--cyan" />
        </div>

        <header className="topbar">
          <div className="topbar-inner">
            <div className="brand-cluster">
              <div className="brand-mark">
                <IconScience size={20} />
              </div>
              <div className="brand-titles">
                <span className="brand-title">AAROGYAN // Researcher Portal</span>
                <span className="brand-sub">TRIAL_NODE // ZERO_PII_STREAM</span>
              </div>
            </div>
            <span className="status-pill status-pill--lime">
              <span className="status-dot" />
              AUTH_REQUIRED
            </span>
          </div>
        </header>

        <main className="auth-stage">
          <form className="auth-card" onSubmit={login}>
            <div className="card-header card-header--divided">
              <div>
                <span className="eyebrow-mono">PORTAL_03 // RESEARCHER</span>
                <h1 className="headline-md">Researcher Portal Sign-In</h1>
              </div>
              <div className="brand-mark">
                <IconScience size={20} />
              </div>
            </div>

            <p className="body-muted">
              Authenticated research organizations can publish eligibility criteria and receive verified anonymous
              matches without raw patient records.
            </p>

            <div className="form-stack">
              <label className="field-group">
                <span className="field-label">Investigator Email</span>
                <input
                  className="input-control input-control--mono"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>

              <label className="field-group">
                <span className="field-label">Password</span>
                <input
                  className="input-control input-control--mono"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            </div>

            {message && (
              <div
                className={`callout-banner callout-banner--${messageTone === 'error' ? 'error' : 'lime'}`}
                role="alert"
              >
                <IconInfo size={16} />
                <span>{message}</span>
              </div>
            )}

            <button type="submit" className="btn btn--lime btn--lg btn--full" disabled={signingIn}>
              {signingIn ? 'Authenticating…' : 'Sign In to Researcher Portal'}
            </button>
          </form>
        </main>
      </div>
    );
  }

  const trialMatchCounts = {};
  for (const m of matches) {
    trialMatchCounts[m.trialId] = (trialMatchCounts[m.trialId] || 0) + 1;
  }
  const filteredMatches =
    selectedTrialId == null ? matches : matches.filter((m) => Number(m.trialId) === Number(selectedTrialId));

  return (
    <div className="cyber-shell">
      <div className="ambient-glows" aria-hidden="true">
        <div className="ambient-glow ambient-glow--lime" />
        <div className="ambient-glow ambient-glow--cyan" />
      </div>

      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-cluster">
            <div className="brand-mark">
              <IconScience size={20} />
            </div>
            <div className="brand-titles">
              <span className="brand-title">AAROGYAN // Researcher Portal</span>
              <span className="brand-sub">
                ORG: {user.organizationId || 'RESEARCH_ORG'} // PI: {user.displayName}
              </span>
            </div>
          </div>

          <div className="topbar-actions">
            <span className="status-pill status-pill--lime">
              <span className="status-dot" />
              AUTO_SYNC_5S
            </span>
            <button type="button" className="btn btn--sm" onClick={()=>refresh(token)}>
              <IconRefresh size={15} />
              Refresh Matches
            </button>
            <button type="button" className="btn btn--sm" onClick={logout}>
              <IconLogout size={15} />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="page-main">
        {message && (
          <div
            className={`callout-banner callout-banner--${
              messageTone === 'error' ? 'error' : messageTone === 'success' ? 'success' : 'lime'
            }`}
            role="status"
          >
            <IconInfo size={16} />
            <span style={{ flex: 1 }}>{message}</span>
            <button type="button" className="btn btn--sm" onClick={() => setMessage('')}>
              Dismiss
            </button>
          </div>
        )}

        <div className="researcher-grid">
          {/* Left: Create Trial Criteria Form + Open Trials */}
          <section className="researcher-col-left">
            <div className="surface-card">
              <div>
                <span className="eyebrow-mono">ZK_CRITERIA_BUILDER</span>
                <h1 className="headline-md">Publish Trial Criteria</h1>
              </div>

              <form className="form-stack" onSubmit={submit}>
                <label className="field-group">
                  <span className="field-label">Trial Title</span>
                  <input
                    className="input-control"
                    required
                    placeholder="e.g. Targeted Immunotherapy Phase II"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                  />
                </label>

                <label className="field-group">
                  <span className="field-label">Sponsor Organization</span>
                  <input
                    className="input-control"
                    required
                    placeholder="e.g. BioGenix Clinical Labs"
                    value={form.sponsor}
                    onChange={(e) => setForm({ ...form, sponsor: e.target.value })}
                  />
                </label>

                <div className="form-grid-2">
                  <label className="field-group">
                    <span className="field-label">Min Age</span>
                    <input
                      className="input-control input-control--mono"
                      type="number"
                      required
                      min="0"
                      max="120"
                      value={form.minAge}
                      onChange={(e) => setForm({ ...form, minAge: e.target.value })}
                    />
                  </label>
                  <label className="field-group">
                    <span className="field-label">Max Age</span>
                    <input
                      className="input-control input-control--mono"
                      type="number"
                      required
                      min="0"
                      max="120"
                      value={form.maxAge}
                      onChange={(e) => setForm({ ...form, maxAge: e.target.value })}
                    />
                  </label>
                </div>

                <div className="form-grid-2">
                  <label className="field-group">
                    <span className="field-label">Min Biomarker</span>
                    <input
                      className="input-control input-control--mono"
                      type="number"
                      required
                      min="0"
                      max="65535"
                      value={form.minBiomarker}
                      onChange={(e) => setForm({ ...form, minBiomarker: e.target.value })}
                    />
                  </label>
                  <label className="field-group">
                    <span className="field-label">Max Biomarker</span>
                    <input
                      className="input-control input-control--mono"
                      type="number"
                      required
                      min="0"
                      max="65535"
                      value={form.maxBiomarker}
                      onChange={(e) => setForm({ ...form, maxBiomarker: e.target.value })}
                    />
                  </label>
                </div>

                <label className="field-group">
                  <span className="field-label">Required Diagnosis Code</span>
                  <input
                    className="input-control input-control--mono"
                    type="number"
                    required
                    min="0"
                    max="65535"
                    value={form.requiredDiagnosis}
                    onChange={(e) => setForm({ ...form, requiredDiagnosis: e.target.value })}
                  />
                </label>

                <button type="submit" className="btn btn--lime btn--lg btn--full" disabled={publishing}>
                  {publishing ? 'Publishing…' : 'Publish Trial Criteria'}
                </button>
              </form>
            </div>

            {/* Open Trials List */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div className="card-header" style={{ alignItems: 'center' }}>
                <h2 className="headline-sm">Open Trials</h2>
                {selectedTrialId != null && (
                  <button type="button" className="btn btn--sm" onClick={() => setSelectedTrialId(null)}>
                    Show All Matches
                  </button>
                )}
              </div>

              {trials.length === 0 ? (
                <div className="empty-state">
                  <IconEmpty size={24} />
                  <span>No clinical trials published yet.</span>
                </div>
              ) : (
                <div className="trials-list">
                  {trials.map((t) => {
                    const count = trialMatchCounts[t.id] || 0;
                    const isSelected = Number(selectedTrialId) === Number(t.id);
                    return (
                      <button
                        type="button"
                        key={t.id}
                        className={`trial-card ${isSelected ? 'trial-card--selected' : ''}`}
                        onClick={() => setSelectedTrialId(isSelected ? null : t.id)}
                      >
                        <div className="trial-card-main">
                          <span className="trial-card-code">
                            TRIAL #{t.id} · {t.sponsor}
                          </span>
                          <span className="trial-card-title">{t.title}</span>
                          <span className="trial-card-meta tabular-nums">
                            Age {t.minAge}–{t.maxAge} · Biomarker {t.minBiomarker}–{t.maxBiomarker} · Dx{' '}
                            {t.requiredDiagnosis}
                          </span>
                        </div>
                        <span className="trial-match-count tabular-nums">
                          {count} {count === 1 ? 'match' : 'matches'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Right: Anonymous Verified Matches Table */}
          <section className="researcher-col-right">
            <div className="card-header" style={{ alignItems: 'center' }}>
              <div>
                <span className="eyebrow-mono">ZERO_PII_VERIFICATION_STREAM</span>
                <h2 className="headline-lg">Anonymous Verified Matches</h2>
              </div>
              <span className="status-pill status-pill--lime tabular-nums">
                {filteredMatches.length} {selectedTrialId != null ? `IN TRIAL #${selectedTrialId}` : 'TOTAL'}
              </span>
            </div>

            <div className="callout-banner callout-banner--lime">
              <IconVisibilityOff size={18} />
              <span>
                Privacy enforced: only trial ID, shortened ephemeral wallet, credential commitment, and verification
                status are visible. Patient names, MRNs, and clinical values never enter this portal.
              </span>
            </div>

            {filteredMatches.length === 0 ? (
              <div className="empty-state">
                <IconEmpty size={28} />
                <strong style={{ color: 'var(--on-surface)' }}>No anonymous matches submitted yet</strong>
                <span className="body-muted">
                  {selectedTrialId != null
                    ? `No verified proofs have been submitted for Trial #${selectedTrialId} yet.`
                    : 'Verified patient proofs will appear here automatically as they arrive.'}
                </span>
              </div>
            ) : (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Trial</th>
                      <th scope="col">Ephemeral Wallet</th>
                      <th scope="col">Credential Commitment</th>
                      <th scope="col">Status</th>
                      <th scope="col" className="text-right">
                        Verified
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMatches.map((m) => (
                      <tr key={m.matchId}>
                        <td className="mono-sm" style={{ color: 'var(--on-surface)' }}>
                          #{m.trialId}
                        </td>
                        <td className="mono-md tabular-nums" style={{ color: 'var(--primary)' }}>
                          {m.ephemeralPatient.slice(0, 8)}…{m.ephemeralPatient.slice(-6)}
                        </td>
                        <td className="mono-sm tabular-nums" style={{ color: 'var(--on-surface-variant)' }}>
                          {String(m.credentialCommitment).slice(0, 14)}…
                        </td>
                        <td>
                          <span className={`status-pill ${verificationPillClass(m.verification)}`}>
                            {m.verification}
                          </span>
                        </td>
                        <td className="text-right mono-sm tabular-nums" style={{ color: 'var(--on-surface-variant)' }}>
                          {m.verifiedAt ? new Date(m.verifiedAt).toLocaleTimeString() : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
