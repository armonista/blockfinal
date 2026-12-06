import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { IconAdd, IconAdmin, IconEmpty, IconInfo, IconLogout, IconRefresh } from '../../shared/Icons.jsx';
import PasswordInput from '../../shared/PasswordInput.jsx';
import PasswordResetFlow from '../../shared/PasswordResetFlow.jsx';
import './styles.css';

const API = import.meta.env.VITE_API_URL || '';

function statusTone(status) {
  if (status === 'APPROVED') return 'status-pill--success';
  if (status === 'PENDING') return 'status-pill--warning';
  return 'status-pill--error';
}

function auditActionClass(action) {
  if (/VERIFIED|APPROVED|CREATED|ISSUED/i.test(action)) return 'audit-action audit-action--lime';
  if (/REVOKED|REJECTED|SUSPENDED|DISABLED/i.test(action)) return 'audit-action audit-action--error';
  return 'audit-action audit-action--violet';
}

function formatDetails(details) {
  if (!details || typeof details !== 'object') return '—';
  const entries = Object.entries(details);
  if (entries.length === 0) return '—';
  return entries
    .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
}

function App() {
  const initialResetToken =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('resetToken') || '' : '';
  const [token, setToken] = useState(localStorage.getItem('bm-admin-token') || '');
  const [user, setUser] = useState(null);
  const [authView, setAuthView] = useState(initialResetToken ? 'reset' : 'login');
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [email, setEmail] = useState('admin@aarogyan.local');
  const [password, setPassword] = useState('Admin@123');
  const [orgs, setOrgs] = useState([]);
  const [users, setUsers] = useState([]);
  const [audit, setAudit] = useState([]);
  const [summary, setSummary] = useState(null);
  const [showRegister, setShowRegister] = useState(false);
  const [form, setForm] = useState({ type: 'HOSPITAL', name: '', publicKey: '' });
  const [userForm, setUserForm] = useState({
    email: '',
    password: '',
    displayName: '',
    role: 'HOSPITAL',
    organizationId: '',
  });
  const [status, setStatus] = useState('');
  const [statusType, setStatusType] = useState('info');
  const [loading, setLoading] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const headers = (t = token) => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${t}`,
  });

  function notify(msg, tone = 'info') {
    setStatus(msg);
    setStatusType(tone);
  }

  function logout() {
    localStorage.removeItem('bm-admin-token');
    setToken('');
    setUser(null);
    setOrgs([]);
    setUsers([]);
    setAudit([]);
    setSummary(null);
  }

  async function load(t = token) {
    if (!t) return;
    setLoading(true);
    try {
      const [o, u, a, s] = await Promise.all(
        ['/api/admin/organizations', '/api/admin/users', '/api/admin/audit', '/api/admin/summary'].map((p) =>
          fetch(`${API}${p}`, { headers: headers(t) })
        )
      );
      if (o.status === 401 || u.status === 401 || a.status === 401 || s.status === 401) {
        logout();
        notify('Session expired. Sign in again to continue.', 'error');
        return;
      }
      if (!o.ok || !u.ok || !a.ok || !s.ok) {
        notify('Could not refresh full Trust Registry data.', 'error');
        return;
      }
      setOrgs(await o.json());
      setUsers(await u.json());
      setAudit(await a.json());
      setSummary(await s.json());
    } catch (err) {
      notify(err.message || 'Failed to reach Trust Registry API.', 'error');
    } finally {
      setLoading(false);
    }
  }

  async function login(e) {
    e.preventDefault();
    setSigningIn(true);
    setStatus('');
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
      if (x.user.role !== 'ADMIN') {
        notify('This account is not an Admin account', 'error');
        return;
      }
      localStorage.setItem('bm-admin-token', x.token);
      setToken(x.token);
      setUser(x.user);
      notify('Authenticated to Trust Registry.', 'success');
      setTimeout(() => load(x.token), 0);
    } catch (err) {
      notify(err.message || 'Network error while signing in.', 'error');
    } finally {
      setSigningIn(false);
    }
  }

  useEffect(() => {
    if (!token) return;
    fetch(`${API}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((x) => {
        if (x.user?.role !== 'ADMIN') {
          logout();
          return;
        }
        setUser(x.user);
        load(token);
      })
      .catch(() => logout());
  }, []);

  async function register(e) {
    e.preventDefault();
    try {
      const r = await fetch(`${API}/api/admin/organizations`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(form),
      });
      const x = await r.json();
      if (!r.ok) {
        notify(x.error || 'Registration failed', 'error');
        return;
      }
      setForm({ type: 'HOSPITAL', name: '', publicKey: '' });
      setShowRegister(false);
      notify(`Organization "${x.name}" registered as PENDING.`, 'success');
      load();
    } catch (err) {
      notify(err.message || 'Registration failed', 'error');
    }
  }

  async function change(id, nextStatus) {
    try {
      const r = await fetch(`${API}/api/admin/organizations/${id}/status`, {
        method: 'PATCH',
        headers: headers(),
        body: JSON.stringify({ status: nextStatus }),
      });
      const x = await r.json();
      if (!r.ok) {
        notify(x.error || 'Status update failed', 'error');
        return;
      }
      notify(`Organization updated to ${nextStatus}.`, 'success');
      load();
    } catch (err) {
      notify(err.message || 'Status update failed', 'error');
    }
  }

  async function createUser(e) {
    e.preventDefault();
    try {
      const r = await fetch(`${API}/api/admin/users`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(userForm),
      });
      const x = await r.json();
      if (!r.ok) {
        notify(x.error || 'User creation failed', 'error');
        return;
      }
      setUserForm({ email: '', password: '', displayName: '', role: 'HOSPITAL', organizationId: '' });
      notify(`Staff account "${x.displayName}" provisioned.`, 'success');
      load();
    } catch (err) {
      notify(err.message || 'User creation failed', 'error');
    }
  }

  async function toggleUser(u) {
    try {
      const r = await fetch(`${API}/api/admin/users/${u.id}/active`, {
        method: 'PATCH',
        headers: headers(),
        body: JSON.stringify({ active: !u.active }),
      });
      const x = await r.json();
      if (!r.ok) {
        notify(x.error || 'Could not update staff account.', 'error');
        return;
      }
      notify(`${u.displayName} is now ${x.active ? 'ACTIVE' : 'DISABLED'}.`, 'success');
      load();
    } catch (err) {
      notify(err.message || 'Could not update staff account.', 'error');
    }
  }

  function returnToSignIn() {
    setAuthView('login');
    setResetToken('');
    setStatus('');
    if (typeof window !== 'undefined' && window.location.search.includes('resetToken=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }

  if (!token || !user || authView === 'reset') {
    const authHeadline =
      authView === 'forgot'
        ? 'Reset Admin Password'
        : authView === 'reset'
        ? 'Set New Admin Password'
        : 'Admin Console Sign-In';

    return (
      <div className="cyber-shell">
        <div className="ambient-glows" aria-hidden="true">
          <div className="ambient-glow ambient-glow--violet" />
          <div className="ambient-glow ambient-glow--cyan" />
        </div>

        <header className="topbar">
          <div className="topbar-inner">
            <div className="brand-cluster">
              <div className="brand-mark">
                <IconAdmin size={20} />
              </div>
              <div className="brand-titles">
                <span className="brand-title">AAROGYAN // Trust Registry Admin</span>
                <span className="brand-sub">GOVERNANCE_NODE // ROOT_AUTHORITY</span>
              </div>
            </div>
            <span className="status-pill status-pill--violet">
              <span className="status-dot" />
              AUTH_REQUIRED
            </span>
          </div>
        </header>

        <main className="auth-stage">
          <div className="auth-card">
            <div className="card-header card-header--divided">
              <div>
                <span className="eyebrow-mono">PORTAL_04 // TRUST_REGISTRY</span>
                <h1 className="headline-md">{authHeadline}</h1>
              </div>
              <div className="brand-mark">
                <IconAdmin size={20} />
              </div>
            </div>

            {authView !== 'login' ? (
              <PasswordResetFlow
                apiBase={API}
                mode="user"
                view={authView}
                resetToken={resetToken}
                buttonClass="btn--violet"
                initialEmail={email}
                portalLabel="Trust Registry Admin"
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
                  Authenticate to manage approved organizations, provision staff accounts, and inspect the immutable audit log.
                </p>

                <div className="form-stack">
                  <label className="field-group">
                    <span className="field-label">Administrator Email</span>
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
                    toggleLabelShow="Show administrator password"
                    toggleLabelHide="Hide administrator password"
                  />
                </div>

                <div className="auth-link-row">
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      setStatus('');
                      setAuthView('forgot');
                    }}
                  >
                    Forgot password?
                  </button>
                </div>

                {status && (
                  <div className={`callout-banner callout-banner--${statusType === 'error' ? 'error' : 'violet'}`} role="alert">
                    <IconInfo size={16} />
                    <span>{status}</span>
                  </div>
                )}

                <button type="submit" className="btn btn--violet btn--lg btn--full" disabled={signingIn}>
                  {signingIn ? 'Authenticating…' : 'Authenticate to Trust Registry'}
                </button>
              </form>
            )}
          </div>
        </main>
      </div>
    );
  }

  const hospitalsList = orgs.filter((o) => o.type === 'HOSPITAL');
  const researchList = orgs.filter((o) => o.type === 'RESEARCH_ORG');
  const approvedHospitals = hospitalsList.filter((o) => o.status === 'APPROVED').length;
  const pendingHospitals = hospitalsList.filter((o) => o.status === 'PENDING').length;
  const approvedResearch = researchList.filter((o) => o.status === 'APPROVED').length;
  const suspendedResearch = researchList.filter((o) => o.status === 'SUSPENDED').length;
  const activeUsers = users.filter((u) => u.active).length;
  const disabledUsers = users.length - activeUsers;

  const orgNameById = Object.fromEntries(orgs.map((o) => [o.id, o.name]));
  const selectable = orgs.filter(
    (o) =>
      o.status === 'APPROVED' &&
      ((userForm.role === 'HOSPITAL' && o.type === 'HOSPITAL') ||
        (userForm.role === 'RESEARCHER' && o.type === 'RESEARCH_ORG'))
  );

  return (
    <div className="cyber-shell">
      <div className="ambient-glows" aria-hidden="true">
        <div className="ambient-glow ambient-glow--violet" />
        <div className="ambient-glow ambient-glow--cyan" />
      </div>

      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-cluster">
            <div className="brand-mark">
              <IconAdmin size={20} />
            </div>
            <div className="brand-titles">
              <span className="brand-title">AAROGYAN // Trust Registry Admin</span>
              <span className="brand-sub">GOVERNANCE_NODE // {user.displayName}</span>
            </div>
          </div>

          <div className="topbar-actions">
            <span className="status-pill status-pill--violet" role="status">
              <span className="status-dot" />
              {loading ? 'SYNCING_REGISTRY' : 'AUDIT_SYNC_LIVE'}
            </span>
            <button type="button" className="btn btn--sm" onClick={() => load()} disabled={loading}>
              <IconRefresh size={15} />
              Refresh
            </button>
            <button type="button" className="btn btn--sm" onClick={logout}>
              <IconLogout size={15} />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="page-main">
        {status && (
          <div
            className={`callout-banner callout-banner--${
              statusType === 'error' ? 'error' : statusType === 'success' ? 'success' : 'violet'
            }`}
            role="status"
          >
            <IconInfo size={16} />
            <span style={{ flex: 1 }}>{status}</span>
            <button type="button" className="btn btn--sm" onClick={() => setStatus('')}>
              Dismiss
            </button>
          </div>
        )}

        {/* Overview Counts */}
        <section className="admin-kpi-grid" aria-label="Registry summary">
          <article className="kpi-card">
            <span className="kpi-label">HOSPITALS</span>
            <span className="kpi-value tabular-nums">{summary ? summary.hospitals : '—'}</span>
            <span className="kpi-sub kpi-sub--lime tabular-nums">
              {summary ? `${approvedHospitals} APPROVED · ${pendingHospitals} PENDING` : 'LOADING...'}
            </span>
          </article>

          <article className="kpi-card">
            <span className="kpi-label">RESEARCH ORGS</span>
            <span className="kpi-value tabular-nums">{summary ? summary.researchOrganizations : '—'}</span>
            <span className="kpi-sub tabular-nums">
              {summary ? `${approvedResearch} APPROVED · ${suspendedResearch} SUSPENDED` : 'LOADING...'}
            </span>
          </article>

          <article className="kpi-card">
            <span className="kpi-label">STAFF ACCOUNTS</span>
            <span className="kpi-value tabular-nums">{summary ? summary.users : '—'}</span>
            <span className="kpi-sub tabular-nums">
              {summary ? `${activeUsers} ACTIVE · ${disabledUsers} DISABLED` : 'LOADING...'}
            </span>
          </article>

          <article className="kpi-card kpi-card--highlight">
            <span className="kpi-label">VERIFIED MATCHES</span>
            <span className="kpi-value tabular-nums">{summary ? summary.matches : '—'}</span>
            <span className="kpi-sub tabular-nums">
              {summary ? `${summary.credentials} CREDENTIALS · ${summary.trials} TRIALS` : 'ZERO_PII_EXPOSED'}
            </span>
          </article>
        </section>

        {/* Organization Registration & Approval */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div className="admin-section-header">
            <div>
              <span className="eyebrow-mono">TRUST_REGISTRY // ENTITIES</span>
              <h2 className="headline-md">Organization Registration &amp; Approval</h2>
            </div>
            <button
              type="button"
              className="btn btn--violet"
              onClick={() => setShowRegister((prev) => !prev)}
            >
              <IconAdd size={16} />
              {showRegister ? 'Close Registration Form' : 'Register Organization'}
            </button>
          </div>

          {showRegister && (
            <form className="surface-card surface-card--violet" onSubmit={register}>
              <div className="card-header">
                <div>
                  <span className="eyebrow-mono">NEW_ENTITY_ONBOARDING</span>
                  <h3 className="headline-sm">Register Pending Organization</h3>
                </div>
              </div>

              <div className="form-grid-2">
                <label className="field-group">
                  <span className="field-label">Organization Role</span>
                  <select
                    className="input-control"
                    value={form.type}
                    onChange={(e) => setForm({ ...form, type: e.target.value })}
                  >
                    <option value="HOSPITAL">HOSPITAL (Issuer)</option>
                    <option value="RESEARCH_ORG">RESEARCH_ORG (Trial Sponsor)</option>
                  </select>
                </label>

                <label className="field-group">
                  <span className="field-label">Organization Name</span>
                  <input
                    className="input-control"
                    required
                    placeholder="e.g. Apollo Clinical Oncology"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </label>
              </div>

              <label className="field-group">
                <span className="field-label">Public Key / DID (optional)</span>
                <textarea
                  className="input-control input-control--mono"
                  placeholder="did:pkh:... or 0x..."
                  value={form.publicKey}
                  onChange={(e) => setForm({ ...form, publicKey: e.target.value })}
                />
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn" onClick={() => setShowRegister(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn--violet">
                  Register as Pending
                </button>
              </div>
            </form>
          )}

          {orgs.length === 0 ? (
            <div className="empty-state">
              <IconEmpty size={26} />
              <span>{loading ? 'Loading organizations…' : 'No organizations registered yet.'}</span>
            </div>
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Organization</th>
                    <th scope="col">Role</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="text-right">
                      Governance
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {orgs.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <span className="org-name">{o.name}</span>
                        <span className="org-id">{o.id}</span>
                      </td>
                      <td className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                        {o.type === 'HOSPITAL' ? 'HOSPITAL_ISSUER' : o.type}
                      </td>
                      <td>
                        <span className={`status-pill ${statusTone(o.status)}`}>{o.status}</span>
                      </td>
                      <td className="text-right">
                        <div className="action-row">
                          {o.status !== 'APPROVED' && (
                            <button
                              type="button"
                              className="btn btn--sm btn--success-soft"
                              onClick={() => change(o.id, 'APPROVED')}
                            >
                              {o.status === 'PENDING' ? 'Approve' : 'Reinstate'}
                            </button>
                          )}
                          {o.status === 'APPROVED' && (
                            <button
                              type="button"
                              className="btn btn--sm"
                              onClick={() => change(o.id, 'SUSPENDED')}
                            >
                              Suspend
                            </button>
                          )}
                          {o.status !== 'REJECTED' && (
                            <button
                              type="button"
                              className="btn btn--sm btn--danger-soft"
                              onClick={() => change(o.id, 'REJECTED')}
                            >
                              Reject
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Staff Provisioning + Staff Directory */}
        <section className="admin-split">
          <div className="surface-card">
            <div>
              <span className="eyebrow-mono">ACCESS_PROVISIONING</span>
              <h3 className="headline-sm">Create Staff Account</h3>
            </div>

            <form className="form-stack" onSubmit={createUser}>
              <label className="field-group">
                <span className="field-label">Role</span>
                <select
                  className="input-control"
                  value={userForm.role}
                  onChange={(e) => setUserForm({ ...userForm, role: e.target.value, organizationId: '' })}
                >
                  <option value="HOSPITAL">HOSPITAL</option>
                  <option value="RESEARCHER">RESEARCHER</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
              </label>

              <label className="field-group">
                <span className="field-label">Staff Full Name</span>
                <input
                  className="input-control"
                  required
                  placeholder="Dr. K. Mehta"
                  value={userForm.displayName}
                  onChange={(e) => setUserForm({ ...userForm, displayName: e.target.value })}
                />
              </label>

              <label className="field-group">
                <span className="field-label">Email</span>
                <input
                  className="input-control input-control--mono"
                  type="email"
                  required
                  placeholder="staff@organization.org"
                  value={userForm.email}
                  onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                />
              </label>

              <PasswordInput
                label="Temporary Password"
                className="input-control input-control--mono"
                required
                placeholder="Minimum 8 characters"
                value={userForm.password}
                onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                toggleLabelShow="Show temporary password"
                toggleLabelHide="Hide temporary password"
              />

              {userForm.role !== 'ADMIN' && (
                <label className="field-group">
                  <span className="field-label">Approved Organization</span>
                  <select
                    className="input-control"
                    required
                    value={userForm.organizationId}
                    onChange={(e) => setUserForm({ ...userForm, organizationId: e.target.value })}
                  >
                    <option value="">Select approved organization</option>
                    {selectable.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <button type="submit" className="btn btn--violet btn--lg btn--full">
                Provision Staff Account
              </button>
            </form>
          </div>

          <div className="surface-card surface-card--low">
            <div className="card-header">
              <div>
                <span className="eyebrow-mono">STAFF_DIRECTORY</span>
                <h3 className="headline-sm">Staff Accounts</h3>
              </div>
              <span className="status-pill">{users.length} TOTAL</span>
            </div>

            {users.length === 0 ? (
              <div className="empty-state">
                <IconEmpty size={24} />
                <span>No staff accounts found.</span>
              </div>
            ) : (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">User</th>
                      <th scope="col">Role</th>
                      <th scope="col">Organization</th>
                      <th scope="col" className="text-right">
                        Access
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <span className="org-name">{u.displayName}</span>
                          <span className="org-id">{u.email}</span>
                        </td>
                        <td className="mono-sm" style={{ color: 'var(--tertiary)' }}>
                          {u.role}
                        </td>
                        <td className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                          {u.organizationId ? orgNameById[u.organizationId] || u.organizationId : '—'}
                        </td>
                        <td className="text-right">
                          <div className="action-row">
                            <span className={`status-pill ${u.active ? 'status-pill--success' : 'status-pill--error'}`}>
                              {u.active ? 'ACTIVE' : 'DISABLED'}
                            </span>
                            <button type="button" className="btn btn--sm" onClick={() => toggleUser(u)}>
                              {u.active ? 'Disable' : 'Enable'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {/* Trust Registry Audit Log */}
        <section className="surface-card surface-card--low">
          <div className="card-header">
            <div>
              <span className="eyebrow-mono">TRUST_REGISTRY_EVENTS</span>
              <h3 className="headline-sm">Trust Registry Audit Log</h3>
            </div>
            <span className="mono-sm" style={{ color: 'var(--tertiary)' }}>
              IMMUTABLE_STREAM
            </span>
          </div>

          {audit.length === 0 ? (
            <div className="empty-state">
              <IconEmpty size={24} />
              <span>No audit events recorded yet.</span>
            </div>
          ) : (
            <div className="audit-stream">
              {audit.slice(0, 50).map((x) => (
                <div className="audit-item" key={x.id}>
                  <span className={auditActionClass(x.action)}>{x.action}</span>
                  <span className="audit-details">
                    {x.actorRole ? `[${x.actorRole}] ` : ''}
                    {formatDetails(x.details)}
                  </span>
                  <span className="audit-time tabular-nums">{new Date(x.timestamp).toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
