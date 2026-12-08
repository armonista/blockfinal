import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ATTRIBUTE_BY_ID,
  ATTRIBUTE_REGISTRY,
  MAX_IN_SET_CODES,
  MAX_ZK_GROUPS,
  MAX_ZK_RULES,
  formatRuleSummary,
  normalizeAndValidateCriteria,
} from '../../shared/criteria.js';
import {
  IconAdd,
  IconEmpty,
  IconInfo,
  IconLock,
  IconLogout,
  IconRefresh,
  IconScience,
  IconVisibilityOff,
} from '../../shared/Icons.jsx';
import PasswordInput from '../../shared/PasswordInput.jsx';
import PasswordResetFlow from '../../shared/PasswordResetFlow.jsx';
import './styles.css';

const API = import.meta.env.VITE_API_URL || '';

function makeDefaultRule(attributeId = 'age_years') {
  const attr = ATTRIBUTE_BY_ID[attributeId] || ATTRIBUTE_REGISTRY[0];
  const id = `r-${Math.random().toString(36).slice(2, 7)}`;
  if (attr.support === 'review_only') {
    return { id, attributeId: attr.id, operator: 'review_required', note: '' };
  }
  if (attr.support === 'unsupported') {
    return { id, attributeId: attr.id, operator: 'unsupported', note: '' };
  }
  if (attr.dataType === 'number') {
    if (attr.id === 'age_years') return { id, attributeId: attr.id, operator: 'between', min: 18, max: 65 };
    if (attr.id === 'fasting_glucose_mg_dl') {
      return { id, attributeId: attr.id, operator: 'between', min: 70, max: 140 };
    }
    if (attr.id === 'hba1c_percent') return { id, attributeId: attr.id, operator: '<=', value: 9.0 };
    return { id, attributeId: attr.id, operator: 'between', min: attr.min, max: attr.max };
  }
  if (attr.dataType === 'boolean') {
    return { id, attributeId: attr.id, operator: 'is_false' };
  }
  if (attr.dataType === 'coded') {
    const firstCode = attr.options?.[0]?.code ?? 101;
    return { id, attributeId: attr.id, operator: '==', value: firstCode, values: [firstCode] };
  }
  if (attr.dataType === 'date') {
    const today = new Date().toISOString().slice(0, 10);
    return { id, attributeId: attr.id, operator: 'on_or_after', value: today, min: today, max: today };
  }
  return { id, attributeId: attr.id, operator: '==' };
}

function makeInitialForm() {
  return {
    title: '',
    sponsor: '',
    protocolDescription: '',
    criteria: {
      schemaVersion: 2,
      rootOperator: 'AND',
      groups: [
        {
          id: 'group-1',
          label: 'Core Clinical Inclusion',
          operator: 'AND',
          rules: [
            makeDefaultRule('age_years'),
            makeDefaultRule('fasting_glucose_mg_dl'),
            makeDefaultRule('diagnosis_code'),
          ],
        },
      ],
    },
  };
}

function verificationPillClass(v) {
  if (v === 'ON_CHAIN') return 'status-pill--success';
  if (v === 'DEMO_ONLY') return 'status-pill--warning';
  return 'status-pill--cyan';
}

function eligibilityPillClass(status) {
  if (status === 'VERIFIED_ELIGIBLE') return 'status-pill--success';
  if (status === 'REQUIRES_HUMAN_REVIEW') return 'status-pill--warning';
  return 'status-pill--cyan';
}

function App() {
  const initialResetToken =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('resetToken') || '' : '';
  const [token, setToken] = useState(localStorage.getItem('bm-research-token') || '');
  const [user, setUser] = useState(null);
  const [authView, setAuthView] = useState(initialResetToken ? 'reset' : 'login');
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [email, setEmail] = useState('researcher@aarogyan.local');
  const [password, setPassword] = useState('Research@123');
  const [trials, setTrials] = useState([]);
  const [matches, setMatches] = useState([]);
  const [selectedTrialId, setSelectedTrialId] = useState(null);
  const [editingTarget, setEditingTarget] = useState(null); // null | { mode: 'editDraft' | 'newRevision', trialId, revision? }
  const [form, setForm] = useState(makeInitialForm);
  const [customCodeInputs, setCustomCodeInputs] = useState({});
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState('info');
  const [signingIn, setSigningIn] = useState(false);
  const [saving, setSaving] = useState(false);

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
    setEditingTarget(null);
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

  // Live validation & circuit budget preview
  const preview = useMemo(() => {
    try {
      const res = normalizeAndValidateCriteria(form.criteria);
      return { valid: true, error: '', ...res };
    } catch (err) {
      return {
        valid: false,
        error: err.message,
        zkRuleCount: 0,
        reviewRuleCount: 0,
        unsupportedRuleCount: 0,
        hasReviewRules: false,
        criteria: form.criteria,
      };
    }
  }, [form.criteria]);

  function updateCriteria(updater) {
    setForm((prev) => ({ ...prev, criteria: updater(prev.criteria) }));
  }

  function addGroup() {
    updateCriteria((c) => ({
      ...c,
      groups: [
        ...c.groups,
        {
          id: `group-${c.groups.length + 1}-${Date.now().toString(36)}`,
          label: `Rule Group ${c.groups.length + 1}`,
          operator: 'AND',
          rules: [makeDefaultRule('hba1c_percent')],
        },
      ],
    }));
  }

  function removeGroup(gi) {
    updateCriteria((c) => ({
      ...c,
      groups: c.groups.filter((_, idx) => idx !== gi),
    }));
  }

  function updateGroup(gi, patch) {
    updateCriteria((c) => ({
      ...c,
      groups: c.groups.map((g, idx) => (idx === gi ? { ...g, ...patch } : g)),
    }));
  }

  function addRule(gi) {
    updateCriteria((c) => ({
      ...c,
      groups: c.groups.map((g, idx) =>
        idx === gi ? { ...g, rules: [...g.rules, makeDefaultRule('hba1c_percent')] } : g
      ),
    }));
  }

  function removeRule(gi, ri) {
    updateCriteria((c) => ({
      ...c,
      groups: c.groups.map((g, idx) =>
        idx === gi ? { ...g, rules: g.rules.filter((_, rIdx) => rIdx !== ri) } : g
      ),
    }));
  }

  function replaceRuleAttribute(gi, ri, attributeId) {
    updateCriteria((c) => ({
      ...c,
      groups: c.groups.map((g, idx) =>
        idx === gi
          ? {
              ...g,
              rules: g.rules.map((r, rIdx) => (rIdx === ri ? makeDefaultRule(attributeId) : r)),
            }
          : g
      ),
    }));
  }

  function updateRule(gi, ri, patch) {
    updateCriteria((c) => ({
      ...c,
      groups: c.groups.map((g, idx) =>
        idx === gi
          ? {
              ...g,
              rules: g.rules.map((r, rIdx) => (rIdx === ri ? { ...r, ...patch } : r)),
            }
          : g
      ),
    }));
  }

  function toggleSetCode(gi, ri, code) {
    const rule = form.criteria.groups[gi]?.rules[ri];
    if (!rule) return;
    const current = Array.isArray(rule.values) ? [...rule.values] : [];
    const exists = current.includes(code);
    let next;
    if (exists) {
      next = current.filter((x) => x !== code);
    } else {
      if (current.length >= MAX_IN_SET_CODES) {
        notify(`At most ${MAX_IN_SET_CODES} codes can be selected per rule.`, 'error');
        return;
      }
      next = [...current, code];
    }
    updateRule(gi, ri, { values: next });
  }

  function startEditDraft(trial, rev) {
    setEditingTarget({ mode: 'editDraft', trialId: trial.id, revision: rev.revision });
    setForm({
      title: trial.title,
      sponsor: trial.sponsor,
      protocolDescription: rev.protocolDescription || trial.protocolDescription || '',
      criteria: structuredClone(rev.criteria),
    });
    notify(`Loaded Trial #${trial.id} Draft Revision #${rev.revision} into builder.`, 'info');
  }

  function startNewRevision(trial, rev) {
    setEditingTarget({ mode: 'newRevision', trialId: trial.id, baseRevision: rev.revision });
    setForm({
      title: trial.title,
      sponsor: trial.sponsor,
      protocolDescription: rev.protocolDescription || trial.protocolDescription || '',
      criteria: structuredClone(rev.criteria),
    });
    notify(
      `Cloning published Revision #${rev.revision} of Trial #${trial.id} into a new editable revision.`,
      'info'
    );
  }

  function cancelEditing() {
    setEditingTarget(null);
    setForm(makeInitialForm());
  }

  async function saveTrialOrRevision(publishNow) {
    if (!preview.valid) {
      notify(preview.error, 'error');
      return;
    }
    setSaving(true);
    try {
      if (!editingTarget) {
        if (!form.title.trim() || !form.sponsor.trim()) {
          notify('Trial Title and Sponsor Organization are required.', 'error');
          return;
        }
        const r = await fetch(`${API}/api/trials`, {
          method: 'POST',
          headers: auth(),
          body: JSON.stringify({
            title: form.title.trim(),
            sponsor: form.sponsor.trim(),
            protocolDescription: form.protocolDescription.trim(),
            publishNow,
            criteria: preview.criteria,
          }),
        });
        const x = await r.json();
        if (!r.ok) {
          notify(x.error || 'Could not create trial', 'error');
          return;
        }
        setForm(makeInitialForm());
        notify(
          `Trial #${x.id} created (${publishNow ? 'Revision #1 PUBLISHED' : 'Revision #1 saved as DRAFT'}).`,
          'success'
        );
        refresh(token);
      } else if (editingTarget.mode === 'editDraft') {
        const { trialId, revision } = editingTarget;
        const r = await fetch(`${API}/api/trials/${trialId}/revisions/${revision}`, {
          method: 'PUT',
          headers: auth(),
          body: JSON.stringify({
            protocolDescription: form.protocolDescription.trim(),
            criteria: preview.criteria,
          }),
        });
        const x = await r.json();
        if (!r.ok) {
          notify(x.error || 'Could not update draft revision', 'error');
          return;
        }
        if (publishNow) {
          const pubRes = await fetch(`${API}/api/trials/${trialId}/revisions/${revision}/publish`, {
            method: 'POST',
            headers: auth(),
          });
          const pubJson = await pubRes.json();
          if (!pubRes.ok) {
            notify(pubJson.error || 'Saved draft, but publish failed', 'error');
            refresh(token);
            return;
          }
          cancelEditing();
          notify(`Trial #${trialId} Revision #${revision} published immutably.`, 'success');
        } else {
          notify(`Saved changes to Trial #${trialId} Draft Revision #${revision}.`, 'success');
        }
        refresh(token);
      } else if (editingTarget.mode === 'newRevision') {
        const { trialId } = editingTarget;
        const r = await fetch(`${API}/api/trials/${trialId}/revisions`, {
          method: 'POST',
          headers: auth(),
          body: JSON.stringify({
            protocolDescription: form.protocolDescription.trim(),
            publishNow,
            criteria: preview.criteria,
          }),
        });
        const x = await r.json();
        if (!r.ok) {
          notify(x.error || 'Could not create revision', 'error');
          return;
        }
        cancelEditing();
        notify(
          `Created Trial #${trialId} Revision #${x.revision} (${publishNow ? 'PUBLISHED' : 'DRAFT'}).`,
          'success'
        );
        refresh(token);
      }
    } catch (err) {
      notify(err.message || 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function publishExistingDraft(trialId, revision) {
    try {
      const r = await fetch(`${API}/api/trials/${trialId}/revisions/${revision}/publish`, {
        method: 'POST',
        headers: auth(),
      });
      const x = await r.json();
      if (!r.ok) {
        notify(x.error || 'Could not publish draft revision', 'error');
        return;
      }
      notify(`Trial #${trialId} Revision #${revision} is now PUBLISHED and immutable.`, 'success');
      refresh(token);
    } catch (err) {
      notify(err.message || 'Publish failed', 'error');
    }
  }

  function returnToSignIn() {
    setAuthView('login');
    setResetToken('');
    setMessage('');
    if (typeof window !== 'undefined' && window.location.search.includes('resetToken=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }

  if (!token || !user || authView === 'reset') {
    const authHeadline =
      authView === 'forgot'
        ? 'Reset Researcher Password'
        : authView === 'reset'
        ? 'Set New Researcher Password'
        : 'Researcher Portal Sign-In';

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
          <div className="auth-card">
            <div className="card-header card-header--divided">
              <div>
                <span className="eyebrow-mono">PORTAL_03 // RESEARCHER</span>
                <h1 className="headline-md">{authHeadline}</h1>
              </div>
              <div className="brand-mark">
                <IconScience size={20} />
              </div>
            </div>

            {authView !== 'login' ? (
              <PasswordResetFlow
                apiBase={API}
                mode="user"
                view={authView}
                resetToken={resetToken}
                buttonClass="btn--lime"
                initialEmail={email}
                portalLabel="Researcher Portal"
                onBackToLogin={returnToSignIn}
                onSwitchToForgot={() => {
                  setResetToken('');
                  setAuthView('forgot');
                  if (typeof window !== 'undefined' && window.location.search.includes('resetToken=')) {
                    window.history.replaceState({}, '', window.location.pathname);
                  }
                }}
              />
            ) : (
              <form className="form-stack" onSubmit={login}>
                <p className="body-muted">
                  Authenticated research organizations can author versioned eligibility criteria and receive anonymous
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

                  <PasswordInput
                    label="Password"
                    className="input-control input-control--mono"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    toggleLabelShow="Show investigator password"
                    toggleLabelHide="Hide investigator password"
                  />
                </div>

                <div className="auth-link-row">
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      setMessage('');
                      setAuthView('forgot');
                    }}
                  >
                    Forgot password?
                  </button>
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
            )}
          </div>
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

  const verifiedEligibleCount = filteredMatches.filter((m) => m.eligibilityStatus === 'VERIFIED_ELIGIBLE').length;
  const reviewRequiredCount = filteredMatches.filter(
    (m) => m.eligibilityStatus === 'REQUIRES_HUMAN_REVIEW'
  ).length;
  const legacyCount = filteredMatches.filter((m) => m.eligibilityStatus === 'LEGACY_V1').length;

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
          {/* Left: Structured Criteria Builder + Open Trials & Revision History */}
          <section className="researcher-col-left">
            <div className="surface-card">
              <div className="card-header card-header--divided">
                <div>
                  <span className="eyebrow-mono">
                    {editingTarget
                      ? editingTarget.mode === 'editDraft'
                        ? `EDITING_DRAFT // TRIAL #${editingTarget.trialId} REV #${editingTarget.revision}`
                        : `NEW_REVISION // TRIAL #${editingTarget.trialId} (FROM REV #${editingTarget.baseRevision})`
                      : 'ZK_CRITERIA_BUILDER // SCHEMA_V2'}
                  </span>
                  <h1 className="headline-md">
                    {editingTarget ? 'Revise Trial Eligibility Criteria' : 'Build & Publish Trial Criteria'}
                  </h1>
                </div>
                {editingTarget && (
                  <button type="button" className="btn btn--sm" onClick={cancelEditing}>
                    New Trial Instead
                  </button>
                )}
              </div>

              <div className="form-stack">
                {!editingTarget && (
                  <div className="form-grid-2">
                    <label className="field-group">
                      <span className="field-label">Trial Title</span>
                      <input
                        className="input-control"
                        required
                        placeholder="e.g. Precision Glycemic Cohort"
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
                  </div>
                )}

                <label className="field-group">
                  <span className="field-label">
                    Protocol Description (Human-Readable Summary Only — Never Evaluated Automatically)
                  </span>
                  <textarea
                    className="input-control"
                    rows={2}
                    placeholder="Optional clinical context for patients and coordinators..."
                    value={form.protocolDescription}
                    onChange={(e) => setForm({ ...form, protocolDescription: e.target.value })}
                  />
                </label>

                {/* Root AND / OR combinator */}
                <div className="card-header" style={{ alignItems: 'center' }}>
                  <label className="field-group" style={{ flex: 1 }}>
                    <span className="field-label">Combine Rule Groups With</span>
                    <select
                      className="input-control"
                      value={form.criteria.rootOperator}
                      onChange={(e) => updateCriteria((c) => ({ ...c, rootOperator: e.target.value }))}
                    >
                      <option value="AND">ALL Groups Must Pass (AND)</option>
                      <option value="OR">ANY Group May Pass (OR)</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    className="btn btn--sm"
                    style={{ marginTop: '20px' }}
                    onClick={addGroup}
                  >
                    <IconAdd size={15} />
                    Add Rule Group
                  </button>
                </div>

                {/* Rule Groups */}
                {form.criteria.groups.map((g, gi) => (
                  <div className="builder-group-card" key={g.id}>
                    <div className="builder-group-head">
                      <input
                        className="input-control"
                        style={{ flex: '1 1 180px', minHeight: '36px' }}
                        aria-label={`Group ${gi + 1} label`}
                        value={g.label}
                        onChange={(e) => updateGroup(gi, { label: e.target.value })}
                      />
                      <select
                        className="input-control input-control--mono"
                        style={{ width: 'auto', minHeight: '36px' }}
                        aria-label={`Group ${gi + 1} operator`}
                        value={g.operator}
                        onChange={(e) => updateGroup(gi, { operator: e.target.value })}
                      >
                        <option value="AND">Match ALL rules (AND)</option>
                        <option value="OR">Match ANY rule (OR)</option>
                      </select>
                      {form.criteria.groups.length > 1 && (
                        <button type="button" className="btn btn--sm btn--danger-soft" onClick={() => removeGroup(gi)}>
                          Remove
                        </button>
                      )}
                    </div>

                    {g.rules.map((r, ri) => {
                      const attr = ATTRIBUTE_BY_ID[r.attributeId] || ATTRIBUTE_REGISTRY[0];
                      const supportClass =
                        attr.support === 'review_only'
                          ? 'builder-rule-card--review'
                          : attr.support === 'unsupported'
                          ? 'builder-rule-card--unsupported'
                          : '';
                      const codeInputKey = `${gi}-${ri}`;

                      return (
                        <div className={`builder-rule-card ${supportClass}`} key={r.id}>
                          <div className="builder-rule-row">
                            <select
                              className="input-control"
                              value={r.attributeId}
                              onChange={(e) => replaceRuleAttribute(gi, ri, e.target.value)}
                            >
                              <optgroup label="ZK-Verifiable (Hospital-Signed & Circuit-Proven)">
                                {ATTRIBUTE_REGISTRY.filter((a) => a.support === 'zk_verifiable').map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.label} {a.unit && a.dataType === 'number' ? `(${a.unit})` : ''}
                                  </option>
                                ))}
                              </optgroup>
                              <optgroup label="Human Review Only (Not ZK-Verified)">
                                {ATTRIBUTE_REGISTRY.filter((a) => a.support === 'review_only').map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.label}
                                  </option>
                                ))}
                              </optgroup>
                              <optgroup label="Unsupported (No Trusted Credential Data)">
                                {ATTRIBUTE_REGISTRY.filter((a) => a.support === 'unsupported').map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.label}
                                  </option>
                                ))}
                              </optgroup>
                            </select>

                            {attr.support === 'zk_verifiable' ? (
                              <select
                                className="input-control input-control--mono"
                                value={r.operator}
                                onChange={(e) => updateRule(gi, ri, { operator: e.target.value })}
                              >
                                {attr.operators.map((op) => (
                                  <option key={op} value={op}>
                                    {op === 'is_true'
                                      ? 'Must be Yes (Verified)'
                                      : op === 'is_false'
                                      ? 'Must be No (Verified)'
                                      : op === 'between'
                                      ? 'Between (inclusive)'
                                      : op === 'between_dates'
                                      ? 'Between Dates'
                                      : op === 'on_or_after'
                                      ? 'On or After Date'
                                      : op === 'on_or_before'
                                      ? 'On or Before Date'
                                      : op}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span
                                className={`status-pill ${
                                  attr.support === 'review_only' ? 'status-pill--warning' : 'status-pill--error'
                                }`}
                              >
                                {attr.support === 'review_only' ? 'REQUIRES_HUMAN_REVIEW' : 'UNSUPPORTED'}
                              </span>
                            )}

                            {g.rules.length > 1 && (
                              <button
                                type="button"
                                className="btn btn--sm btn--danger-soft"
                                onClick={() => removeRule(gi, ri)}
                              >
                                ×
                              </button>
                            )}
                          </div>

                          {/* Typed Value Editors */}
                          {attr.support === 'zk_verifiable' && attr.dataType === 'number' && (
                            <div className="form-grid-2">
                              {r.operator === 'between' ? (
                                <>
                                  <label className="field-group">
                                    <span className="field-label">Min ({attr.unit})</span>
                                    <input
                                      type="number"
                                      step={attr.step || 1}
                                      min={attr.min}
                                      max={attr.max}
                                      className="input-control input-control--mono"
                                      value={r.min ?? ''}
                                      onChange={(e) => updateRule(gi, ri, { min: e.target.value })}
                                    />
                                  </label>
                                  <label className="field-group">
                                    <span className="field-label">Max ({attr.unit})</span>
                                    <input
                                      type="number"
                                      step={attr.step || 1}
                                      min={attr.min}
                                      max={attr.max}
                                      className="input-control input-control--mono"
                                      value={r.max ?? ''}
                                      onChange={(e) => updateRule(gi, ri, { max: e.target.value })}
                                    />
                                  </label>
                                </>
                              ) : (
                                <label className="field-group">
                                  <span className="field-label">Value ({attr.unit})</span>
                                  <input
                                    type="number"
                                    step={attr.step || 1}
                                    min={attr.min}
                                    max={attr.max}
                                    className="input-control input-control--mono"
                                    value={r.value ?? ''}
                                    onChange={(e) => updateRule(gi, ri, { value: e.target.value })}
                                  />
                                </label>
                              )}
                            </div>
                          )}

                          {attr.support === 'zk_verifiable' && attr.dataType === 'coded' && (
                            <>
                              {r.operator === '==' || r.operator === '!=' ? (
                                <div className="form-grid-2">
                                  <select
                                    className="input-control input-control--mono"
                                    value={
                                      attr.options?.some((o) => o.code === Number(r.value))
                                        ? String(r.value)
                                        : 'custom'
                                    }
                                    onChange={(e) => {
                                      if (e.target.value !== 'custom') {
                                        updateRule(gi, ri, { value: Number(e.target.value) });
                                      }
                                    }}
                                  >
                                    {attr.options?.map((o) => (
                                      <option key={o.code} value={o.code}>
                                        {o.label}
                                      </option>
                                    ))}
                                    {attr.id === 'diagnosis_code' && <option value="custom">Custom code…</option>}
                                  </select>
                                  {attr.id === 'diagnosis_code' && (
                                    <input
                                      type="number"
                                      min="0"
                                      max="65535"
                                      className="input-control input-control--mono"
                                      value={r.value ?? 101}
                                      onChange={(e) => updateRule(gi, ri, { value: Number(e.target.value) })}
                                    />
                                  )}
                                </div>
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                  <div className="code-chips">
                                    {attr.options?.map((o) => {
                                      const active = (r.values || []).includes(o.code);
                                      return (
                                        <button
                                          type="button"
                                          key={o.code}
                                          className={`code-chip ${active ? 'code-chip--active' : ''}`}
                                          onClick={() => toggleSetCode(gi, ri, o.code)}
                                        >
                                          {o.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                  {attr.id === 'diagnosis_code' && (
                                    <div style={{ display: 'flex', gap: '6px' }}>
                                      <input
                                        type="number"
                                        min="0"
                                        max="65535"
                                        placeholder="Add custom code (0–65535)"
                                        className="input-control input-control--mono"
                                        style={{ minHeight: '34px' }}
                                        value={customCodeInputs[codeInputKey] || ''}
                                        onChange={(e) =>
                                          setCustomCodeInputs((p) => ({ ...p, [codeInputKey]: e.target.value }))
                                        }
                                      />
                                      <button
                                        type="button"
                                        className="btn btn--sm"
                                        onClick={() => {
                                          const n = Number(customCodeInputs[codeInputKey]);
                                          if (Number.isInteger(n) && n >= 0 && n <= 65535) {
                                            toggleSetCode(gi, ri, n);
                                            setCustomCodeInputs((p) => ({ ...p, [codeInputKey]: '' }));
                                          }
                                        }}
                                      >
                                        Add
                                      </button>
                                    </div>
                                  )}
                                  <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                                    Selected ({(r.values || []).length}/{MAX_IN_SET_CODES}):{' '}
                                    {(r.values || []).join(', ') || 'None'}
                                  </span>
                                </div>
                              )}
                            </>
                          )}

                          {attr.support === 'zk_verifiable' && attr.dataType === 'date' && (
                            <div className="form-grid-2">
                              {r.operator === 'between_dates' ? (
                                <>
                                  <label className="field-group">
                                    <span className="field-label">From Date</span>
                                    <input
                                      type="date"
                                      className="input-control input-control--mono"
                                      value={r.min || ''}
                                      onChange={(e) => updateRule(gi, ri, { min: e.target.value })}
                                    />
                                  </label>
                                  <label className="field-group">
                                    <span className="field-label">To Date</span>
                                    <input
                                      type="date"
                                      className="input-control input-control--mono"
                                      value={r.max || ''}
                                      onChange={(e) => updateRule(gi, ri, { max: e.target.value })}
                                    />
                                  </label>
                                </>
                              ) : (
                                <label className="field-group">
                                  <span className="field-label">Assessment Date</span>
                                  <input
                                    type="date"
                                    className="input-control input-control--mono"
                                    value={r.value || ''}
                                    onChange={(e) => updateRule(gi, ri, { value: e.target.value })}
                                  />
                                </label>
                              )}
                            </div>
                          )}

                          {attr.support !== 'zk_verifiable' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                              <span className="field-hint">{attr.trustedSource}</span>
                              <input
                                type="text"
                                className="input-control"
                                placeholder="Coordinator review note (e.g. Verify informed consent & region eligibility)"
                                value={r.note || ''}
                                onChange={(e) => updateRule(gi, ri, { note: e.target.value })}
                              />
                            </div>
                          )}

                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                              Source: {attr.trustedSource}
                            </span>
                            <span
                              className={`status-pill ${
                                attr.support === 'zk_verifiable'
                                  ? 'status-pill--lime'
                                  : attr.support === 'review_only'
                                  ? 'status-pill--warning'
                                  : 'status-pill--error'
                              }`}
                            >
                              {attr.support === 'zk_verifiable' ? 'ZK_VERIFIABLE' : 'HUMAN_REVIEW'}
                            </span>
                          </div>
                        </div>
                      );
                    })}

                    <button type="button" className="btn btn--sm" onClick={() => addRule(gi)}>
                      <IconAdd size={14} />
                      Add Rule to {g.label || `Group ${gi + 1}`}
                    </button>
                  </div>
                ))}

                {/* Live Criteria Preview & Validation */}
                <div className="preview-box">
                  <div className="card-header" style={{ alignItems: 'center' }}>
                    <span className="eyebrow-mono">CRITERIA_PREVIEW // CIRCUIT_BUDGET</span>
                    <span className="mono-sm tabular-nums" style={{ color: 'var(--accent-lime)' }}>
                      ZK RULES: {preview.zkRuleCount}/{MAX_ZK_RULES} · GROUPS: {form.criteria.groups.length}/
                      {MAX_ZK_GROUPS}
                    </span>
                  </div>

                  {!preview.valid ? (
                    <div className="callout-banner callout-banner--error">
                      <IconInfo size={16} />
                      <span>{preview.error}</span>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        {preview.criteria.groups.map((g, gi) => (
                          <div key={g.id} className="mono-sm" style={{ color: 'var(--on-surface)' }}>
                            <strong style={{ color: 'var(--accent-lime)' }}>
                              {gi > 0 ? `${preview.criteria.rootOperator} ` : ''}({g.label || `Group ${gi + 1}`})
                            </strong>
                            : {g.rules.map(formatRuleSummary).join(` ${g.operator} `)}
                          </div>
                        ))}
                      </div>

                      <div
                        className={`callout-banner ${
                          preview.zkRuleCount === 0
                            ? 'callout-banner--error'
                            : preview.hasReviewRules
                            ? 'callout-banner--warning'
                            : 'callout-banner--success'
                        }`}
                      >
                        <IconInfo size={16} />
                        <span>
                          {preview.zkRuleCount === 0
                            ? 'No ZK-verifiable rules: automated ZK proofs cannot be generated for this revision.'
                            : preview.hasReviewRules
                            ? 'Includes Human Review / Unsupported rules: matches will be labeled REQUIRES_HUMAN_REVIEW, never VERIFIED_ELIGIBLE.'
                            : 'All rules are ZK-verifiable: valid patient proofs will be labeled VERIFIED_ELIGIBLE.'}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ flex: 1 }}
                    disabled={saving || !preview.valid}
                    onClick={() => saveTrialOrRevision(false)}
                  >
                    {editingTarget?.mode === 'editDraft' ? 'Save Draft' : 'Save as Draft Revision'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--lime"
                    style={{ flex: 1 }}
                    disabled={saving || !preview.valid}
                    onClick={() => saveTrialOrRevision(true)}
                  >
                    <IconLock size={15} />
                    {editingTarget ? 'Publish Immutable Revision' : 'Create & Publish Rev #1'}
                  </button>
                </div>
              </div>
            </div>

            {/* Open Trials & Revision History */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div className="card-header" style={{ alignItems: 'center' }}>
                <h2 className="headline-sm">Open Trials &amp; Revision History</h2>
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
                    const revs = t.revisions || [];

                    return (
                      <div key={t.id} className={`trial-card ${isSelected ? 'trial-card--selected' : ''}`}>
                        <div className="trial-card-top">
                          <div
                            className="trial-card-main"
                            style={{ cursor: 'pointer', flex: 1 }}
                            onClick={() => setSelectedTrialId(isSelected ? null : t.id)}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span className="trial-card-code">
                                TRIAL #{t.id} · {t.sponsor}
                              </span>
                              <span
                                className={`status-pill ${
                                  t.schemaVersion === 2 ? 'status-pill--lime' : 'status-pill--cyan'
                                }`}
                              >
                                {t.schemaVersion === 2 ? `SCHEMA_V2 · REV #${t.latestRevision}` : 'LEGACY_V1'}
                              </span>
                            </div>
                            <span className="trial-card-title">{t.title}</span>
                            {t.schemaVersion === 1 ? (
                              <span className="trial-card-meta tabular-nums">
                                Age {t.minAge}–{t.maxAge} · Glucose {t.minBiomarker}–{t.maxBiomarker} mg/dL · Dx{' '}
                                {t.requiredDiagnosis}
                              </span>
                            ) : (
                              <span className="trial-card-meta">
                                {t.activeRevision
                                  ? `${t.activeRevision.zkRuleCount} ZK rules · Hash ${t.activeRevision.criteriaHash.slice(
                                      0,
                                      12
                                    )}…`
                                  : 'No published revision yet'}
                              </span>
                            )}
                          </div>
                          <span className="trial-match-count tabular-nums">
                            {count} {count === 1 ? 'match' : 'matches'}
                          </span>
                        </div>

                        {/* Revision History for v2 trials */}
                        {t.schemaVersion === 2 && revs.length > 0 && (
                          <div className="revision-list">
                            {revs.map((rev) => (
                              <div className="revision-row" key={rev.id}>
                                <div className="card-header" style={{ alignItems: 'center' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                    <strong className="mono-sm" style={{ color: 'var(--on-surface)' }}>
                                      Revision #{rev.revision}
                                    </strong>
                                    <span
                                      className={`status-pill ${
                                        rev.status === 'PUBLISHED' ? 'status-pill--lime' : 'status-pill--warning'
                                      }`}
                                    >
                                      {rev.status === 'PUBLISHED' ? 'PUBLISHED (IMMUTABLE)' : rev.status}
                                    </span>
                                    {rev.hasReviewRules && (
                                      <span className="status-pill status-pill--warning">INCLUDES_REVIEW</span>
                                    )}
                                  </div>
                                  <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                                    SHA256: {rev.criteriaHash.slice(0, 12)}…
                                  </span>
                                </div>

                                <div className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                                  {(rev.criteria?.groups || [])
                                    .map((g) => g.rules.map(formatRuleSummary).join(` ${g.operator} `))
                                    .join(` ${rev.criteria?.rootOperator || 'AND'} `)}
                                </div>

                                {user.organizationId === t.organizationId && (
                                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                    {rev.status === 'DRAFT' ? (
                                      <>
                                        <button
                                          type="button"
                                          className="btn btn--sm"
                                          onClick={() => startEditDraft(t, rev)}
                                        >
                                          Edit Draft
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn--sm btn--lime"
                                          onClick={() => publishExistingDraft(t.id, rev.revision)}
                                        >
                                          Publish Revision
                                        </button>
                                      </>
                                    ) : (
                                      <button
                                        type="button"
                                        className="btn btn--sm"
                                        onClick={() => startNewRevision(t, rev)}
                                      >
                                        Create New Revision from #{rev.revision}
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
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
                <h2 className="headline-lg">Anonymous Matches</h2>
              </div>
              <span className="status-pill status-pill--lime tabular-nums">
                {filteredMatches.length} {selectedTrialId != null ? `IN TRIAL #${selectedTrialId}` : 'TOTAL'}
              </span>
            </div>

            <div className="match-summary-strip">
              <div className="match-stat">
                <span className="mono-sm" style={{ color: 'var(--accent-lime)' }}>
                  VERIFIED ELIGIBLE
                </span>
                <strong className="headline-md tabular-nums">{verifiedEligibleCount}</strong>
              </div>
              <div className="match-stat">
                <span className="mono-sm" style={{ color: 'var(--warning)' }}>
                  REQUIRES REVIEW
                </span>
                <strong className="headline-md tabular-nums">{reviewRequiredCount}</strong>
              </div>
              <div className="match-stat">
                <span className="mono-sm" style={{ color: 'var(--accent-cyan)' }}>
                  LEGACY V1
                </span>
                <strong className="headline-md tabular-nums">{legacyCount}</strong>
              </div>
            </div>

            <div className="callout-banner callout-banner--lime">
              <IconVisibilityOff size={18} />
              <span>
                Privacy enforced: only trial ID, revision hash, shortened ephemeral wallet, credential commitment, and
                eligibility/verification status are visible. Patient names, MRNs, and clinical values never enter this
                portal.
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
                      <th scope="col">Trial / Rev</th>
                      <th scope="col">Ephemeral Wallet</th>
                      <th scope="col">Commitment</th>
                      <th scope="col">Eligibility</th>
                      <th scope="col">Proof</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMatches.map((m) => (
                      <tr key={m.matchId}>
                        <td>
                          <span className="mono-sm" style={{ color: 'var(--on-surface)', display: 'block' }}>
                            #{m.trialId} · rev {m.trialRevision || 1}
                          </span>
                          {m.criteriaHash && (
                            <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                              {m.criteriaHash.slice(0, 8)}…
                            </span>
                          )}
                        </td>
                        <td className="mono-md tabular-nums" style={{ color: 'var(--primary)' }}>
                          {m.ephemeralPatient.slice(0, 8)}…{m.ephemeralPatient.slice(-6)}
                        </td>
                        <td className="mono-sm tabular-nums" style={{ color: 'var(--on-surface-variant)' }}>
                          {String(m.credentialCommitment).slice(0, 12)}…
                        </td>
                        <td>
                          <span className={`status-pill ${eligibilityPillClass(m.eligibilityStatus)}`}>
                            {m.eligibilityStatus || 'LEGACY_V1'}
                          </span>
                        </td>
                        <td>
                          <span className={`status-pill ${verificationPillClass(m.verification)}`}>
                            {m.verification}
                          </span>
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
