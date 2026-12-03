import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import QRCode from 'qrcode';
import {
  IconCopy,
  IconDownload,
  IconEmpty,
  IconHospital,
  IconInfo,
  IconLogout,
  IconRefresh,
  IconVerified,
} from '../../shared/Icons.jsx';
import './styles.css';

const API = import.meta.env.VITE_API_URL || '';

async function fetchWithRetry(url, options, retries = 1) {
  try {
    return await fetch(url, options);
  } catch (e) {
    if (retries > 0) {
      await new Promise((r) => setTimeout(r, 500));
      return fetchWithRetry(url, options, retries - 1);
    }
    throw e;
  }
}

const initial = {
  patientReference: '',
  patientName: '',
  age: 42,
  biomarker: 110,
  diagnosisCode: 101,
  validityDays: 365,
  sex: '',
  region: '',
  citizenship: '',
  hba1c: '',
  bmi: '',
  pregnant: false,
  cancer: false,
};

function App() {
  const [token, setToken] = useState(localStorage.getItem('bm-hospital-token') || '');
  const [user, setUser] = useState(null);
  const [email, setEmail] = useState('hospital@aarogyan.local');
  const [password, setPassword] = useState('Hospital@123');
  const [hospital, setHospital] = useState(null);
  const [form, setForm] = useState(initial);
  const [issued, setIssued] = useState(null);
  const [qr, setQr] = useState('');
  const [items, setItems] = useState([]);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState('info');
  const [issuing, setIssuing] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [loadingRegistry, setLoadingRegistry] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState(null);

  const headers = () => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  });

  function notify(msg, tone = 'info') {
    setMessage(msg);
    setMessageTone(tone);
  }

  function logout() {
    localStorage.removeItem('bm-hospital-token');
    setToken('');
    setUser(null);
    setHospital(null);
    setItems([]);
    setIssued(null);
    setQr('');
    setConfirmRevokeId(null);
  }

  async function refresh(t = token) {
    if (!t) return;
    setLoadingRegistry(true);
    try {
      const h = { Authorization: `Bearer ${t}` };
      const [a, b] = await Promise.all([
        fetch(`${API}/api/hospital/profile`, { headers: h }),
        fetch(`${API}/api/hospital/credentials`, { headers: h }),
      ]);
      if (a.status === 401 || b.status === 401) {
        logout();
        notify('Session expired. Please sign in again.', 'error');
        return;
      }
      if (a.ok) setHospital(await a.json());
      if (b.ok) setItems(await b.json());
    } catch (err) {
      notify(err.message || 'Could not load hospital registry.', 'error');
    } finally {
      setLoadingRegistry(false);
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
      if (x.user.role !== 'HOSPITAL') {
        notify('This account is not a Hospital account', 'error');
        return;
      }
      localStorage.setItem('bm-hospital-token', x.token);
      setToken(x.token);
      setUser(x.user);
      notify('Authenticated as authorized hospital issuer.', 'success');
      setTimeout(() => refresh(x.token), 0);
    } catch (err) {
      notify(err.message || 'Network error during login.', 'error');
    } finally {
      setSigningIn(false);
    }
  }

  useEffect(() => {
    if (!token) return;
    fetch(`${API}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((x) => {
        if (x.user?.role !== 'HOSPITAL') {
          logout();
          return;
        }
        setUser(x.user);
        refresh(token);
      })
      .catch(() => logout());
  }, []);

  async function issue(e) {
    e.preventDefault();
    setIssuing(true);
    notify('Issuing and signing credential…', 'info');
    try {
      const body = {
        ...form,
        age: Number(form.age),
        biomarker: Number(form.biomarker),
        diagnosisCode: Number(form.diagnosisCode),
        validityDays: Number(form.validityDays),
        hba1c: form.hba1c === '' ? null : Number(form.hba1c),
        bmi: form.bmi === '' ? null : Number(form.bmi),
      };
      const r = await fetchWithRetry(`${API}/api/hospital/credentials`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
      });
      const x = await r.json();
      if (!r.ok) {
        notify(x.error || 'Issue failed', 'error');
        return;
      }
      const code = x.handoffCode;
      setIssued({ ...x, transferCode: code });
      setQr(await QRCode.toDataURL(code, { width: 420, margin: 4, errorCorrectionLevel: 'Q' }));
      notify(`Credential ${x.credentialSubject.credentialId} signed successfully.`, 'success');
      refresh();
    } catch (err) {
      notify(err.message || 'Credential issuance failed.', 'error');
    } finally {
      setIssuing(false);
    }
  }

  async function revoke(id) {
    try {
      const r = await fetch(`${API}/api/hospital/credentials/${encodeURIComponent(id)}/revoke`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ reason: 'Revoked by hospital operator' }),
      });
      const x = await r.json();
      setConfirmRevokeId(null);
      if (r.ok) {
        notify(`${id} revoked in Trust Registry.`, 'success');
      } else {
        notify(x.error || 'Revocation failed', 'error');
      }
      refresh();
    } catch (err) {
      notify(err.message || 'Revocation failed', 'error');
    }
  }

  function download() {
    if (!issued) return;
    const blob = new Blob([JSON.stringify(issued, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${issued.credentialSubject.credentialId}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function copyCode() {
    const code = issued?.transferCode;
    if (!code) return notify('No transfer code is available. Issue a new credential first.', 'error');
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(code);
        notify('Credential transfer code copied.', 'success');
        return;
      }
      throw new Error('Clipboard API unavailable');
    } catch (_err) {
      try {
        const ta = document.createElement('textarea');
        ta.value = code;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, ta.value.length);
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) {
          notify('Credential transfer code copied.', 'success');
          return;
        }
      } catch {}
      notify(`Copy this transfer code manually: ${code}`, 'info');
    }
  }

  if (!token || !user) {
    return (
      <div className="cyber-shell">
        <div className="ambient-glows" aria-hidden="true">
          <div className="ambient-glow ambient-glow--cyan" />
          <div className="ambient-glow ambient-glow--violet" />
        </div>

        <header className="topbar">
          <div className="topbar-inner">
            <div className="brand-cluster">
              <div className="brand-mark">
                <IconHospital size={20} />
              </div>
              <div className="brand-titles">
                <span className="brand-title">AAROGYAN // Hospital Issuer</span>
                <span className="brand-sub">ISSUER_NODE // CREDENTIAL_AUTHORITY</span>
              </div>
            </div>
            <span className="status-pill status-pill--cyan">
              <span className="status-dot" />
              AUTH_REQUIRED
            </span>
          </div>
        </header>

        <main className="auth-stage">
          <form className="auth-card" onSubmit={login}>
            <div className="card-header card-header--divided">
              <div>
                <span className="eyebrow-mono">PORTAL_02 // HOSPITAL_ISSUER</span>
                <h1 className="headline-md">Hospital Issuer Sign-In</h1>
              </div>
              <div className="brand-mark">
                <IconHospital size={20} />
              </div>
            </div>

            <p className="body-muted">
              Only approved hospital operators can sign patient credentials or revoke issued records.
            </p>

            <div className="form-stack">
              <label className="field-group">
                <span className="field-label">Operator Email</span>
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
                className={`callout-banner callout-banner--${messageTone === 'error' ? 'error' : 'cyan'}`}
                role="alert"
              >
                <IconInfo size={16} />
                <span>{message}</span>
              </div>
            )}

            <button type="submit" className="btn btn--cyan btn--lg btn--full" disabled={signingIn}>
              {signingIn ? 'Authenticating…' : 'Sign In to Issuer Workspace'}
            </button>
          </form>
        </main>
      </div>
    );
  }

  return (
    <div className="cyber-shell">
      <div className="ambient-glows" aria-hidden="true">
        <div className="ambient-glow ambient-glow--cyan" />
        <div className="ambient-glow ambient-glow--violet" />
      </div>

      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-cluster">
            <div className="brand-mark">
              <IconHospital size={20} />
            </div>
            <div className="brand-titles">
              <span className="brand-title">AAROGYAN // Hospital Issuer</span>
              <span className="brand-sub">
                ORG: {hospital?.name || user.organizationId} // STAFF: {user.displayName}
              </span>
            </div>
          </div>

          <div className="topbar-actions">
            <span className="status-pill status-pill--cyan" role="status">
              <span className="status-dot" />
              SIGNING_KEY_ACTIVE
            </span>
            <button type="button" className="btn btn--sm" onClick={logout}>
              <IconLogout size={15} />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="page-main">
        {hospital && (
          <section className="hospital-identity-bar" aria-label="Authorized hospital identity">
            <div className="hospital-identity-meta">
              <strong style={{ color: 'var(--on-surface)' }}>{hospital.name}</strong>
              <span className="status-pill status-pill--cyan">{hospital.hospitalId}</span>
            </div>
            <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
              SIGNER: {hospital.signerAddress}
            </span>
          </section>
        )}

        {message && (
          <div
            className={`callout-banner callout-banner--${
              messageTone === 'error' ? 'error' : messageTone === 'success' ? 'success' : 'cyan'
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

        <div className="hospital-grid">
          {/* Left: Credential Issuance Form */}
          <section className="hospital-col-left">
            <div>
              <span className="eyebrow-mono">ISSUANCE_WORKSPACE</span>
              <h1 className="headline-lg">Issue Signed Patient Credential</h1>
              <p className="body-muted" style={{ marginTop: '6px' }}>
                Signed clinical fields are packaged exclusively into the patient&apos;s one-time QR &amp; JSON handoff.
                The central registry retains only status metadata.
              </p>
            </div>

            <form className="surface-card" onSubmit={issue}>
              <div className="form-grid-2">
                <label className="field-group">
                  <span className="field-label">Hospital Patient / MRN Reference</span>
                  <input
                    className="input-control input-control--mono"
                    required
                    placeholder="MRN-2026-0412"
                    value={form.patientReference}
                    onChange={(e) => setForm({ ...form, patientReference: e.target.value })}
                  />
                </label>

                <label className="field-group">
                  <span className="field-label">Patient Full Name</span>
                  <input
                    className="input-control"
                    required
                    placeholder="Patient full name"
                    value={form.patientName}
                    onChange={(e) => setForm({ ...form, patientName: e.target.value })}
                  />
                </label>
              </div>

              <div className="form-grid-2">
                <label className="field-group">
                  <span className="field-label">Patient Age</span>
                  <input
                    className="input-control input-control--mono"
                    type="number"
                    required
                    min="0"
                    max="120"
                    value={form.age}
                    onChange={(e) => setForm({ ...form, age: e.target.value })}
                  />
                </label>

                <label className="field-group">
                  <span className="field-label">Biomarker Value</span>
                  <input
                    className="input-control input-control--mono"
                    type="number"
                    required
                    min="0"
                    max="65535"
                    value={form.biomarker}
                    onChange={(e) => setForm({ ...form, biomarker: e.target.value })}
                  />
                </label>
              </div>

              <div className="form-grid-2">
                <label className="field-group">
                  <span className="field-label">Diagnosis Code</span>
                  <input
                    className="input-control input-control--mono"
                    type="number"
                    required
                    min="0"
                    max="65535"
                    value={form.diagnosisCode}
                    onChange={(e) => setForm({ ...form, diagnosisCode: e.target.value })}
                  />
                </label>

                <label className="field-group">
                  <span className="field-label">Validity (Days)</span>
                  <input
                    className="input-control input-control--mono"
                    type="number"
                    required
                    min="1"
                    max="3650"
                    value={form.validityDays}
                    onChange={(e) => setForm({ ...form, validityDays: e.target.value })}
                  />
                </label>
              </div>

              <div className="optional-divider">
                <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                  OPTIONAL_CLINICAL_ATTRIBUTES
                </span>
              </div>

              <div className="form-grid-2">
                <label className="field-group">
                  <span className="field-label">Sex</span>
                  <select
                    className="input-control"
                    value={form.sex}
                    onChange={(e) => setForm({ ...form, sex: e.target.value })}
                  >
                    <option value="">Select (optional)</option>
                    {['Female', 'Male', 'Intersex', 'Other', 'Prefer not to say'].map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field-group">
                  <span className="field-label">Region / State</span>
                  <input
                    className="input-control"
                    maxLength={120}
                    placeholder="Region / state"
                    value={form.region}
                    onChange={(e) => setForm({ ...form, region: e.target.value })}
                  />
                </label>
              </div>

              <div className="form-grid-2">
                <label className="field-group">
                  <span className="field-label">HbA1c (%)</span>
                  <input
                    className="input-control input-control--mono"
                    type="number"
                    min="0"
                    max="30"
                    step="0.1"
                    placeholder="6.4"
                    value={form.hba1c}
                    onChange={(e) => setForm({ ...form, hba1c: e.target.value })}
                  />
                </label>

                <label className="field-group">
                  <span className="field-label">BMI (kg/m²)</span>
                  <input
                    className="input-control input-control--mono"
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    placeholder="24.5"
                    value={form.bmi}
                    onChange={(e) => setForm({ ...form, bmi: e.target.value })}
                  />
                </label>
              </div>

              <label className="field-group">
                <span className="field-label">Citizenship</span>
                <input
                  className="input-control"
                  maxLength={120}
                  placeholder="Optional"
                  value={form.citizenship}
                  onChange={(e) => setForm({ ...form, citizenship: e.target.value })}
                />
              </label>

              <div className="clinical-flags-row">
                <label className="flag-toggle">
                  <input
                    type="checkbox"
                    checked={form.pregnant}
                    onChange={(e) => setForm({ ...form, pregnant: e.target.checked })}
                  />
                  <span>Pregnant</span>
                </label>

                <label className="flag-toggle">
                  <input
                    type="checkbox"
                    checked={form.cancer}
                    onChange={(e) => setForm({ ...form, cancer: e.target.checked })}
                  />
                  <span>Cancer</span>
                </label>
              </div>

              <div className="callout-banner callout-banner--cyan">
                <IconInfo size={17} />
                <span>
                  Central Trust Registry stores only credential ID, issuer hash, and Active/Revoked status.
                </span>
              </div>

              <button type="submit" className="btn btn--cyan btn--lg btn--full" disabled={issuing}>
                <IconVerified size={18} />
                {issuing ? 'Signing Credential…' : 'Sign & Generate Patient QR'}
              </button>
            </form>
          </section>

          {/* Right: One-Time QR Handoff + Credential Status Registry */}
          <section className="hospital-col-right">
            <div className={`surface-card surface-card--glass ${issued ? 'surface-card--lime' : ''}`}>
              <div className="card-header card-header--divided">
                <div>
                  <span
                    className="eyebrow-mono"
                    style={{ color: issued ? 'var(--accent-lime)' : 'var(--on-surface-variant)' }}
                  >
                    {issued ? 'HANDOFF_READY // ONE_TIME_QR' : 'PATIENT_HANDOFF // STANDBY'}
                  </span>
                  <h2 className="headline-md">
                    {issued ? `Credential Issued: ${issued.credentialSubject.credentialId}` : 'One-Time QR Handoff'}
                  </h2>
                </div>
                {issued && (
                  <span className="status-pill status-pill--success" role="status">
                    <span className="status-dot" />
                    SIGNED
                  </span>
                )}
              </div>

              {!issued ? (
                <div className="empty-state">
                  <IconEmpty size={26} />
                  <span>
                    Issue a signed patient credential to generate a one-time transfer QR and claim code.
                  </span>
                </div>
              ) : (
                <>
                  <p className="body-muted">
                    Digitally signed by <strong style={{ color: 'var(--on-surface)' }}>{hospital?.name || issued.issuerName}</strong> ·
                    Expires <span className="tabular-nums">{new Date(issued.validUntil).toLocaleDateString()}</span>
                  </p>

                  <div className="handoff-layout">
                    {qr && (
                      <div className="qr-frame">
                        <img className="qr-image" src={qr} alt="Patient credential QR" />
                      </div>
                    )}

                    <div className="handoff-details">
                      <span className="eyebrow-mono" style={{ color: 'var(--on-surface-variant)' }}>
                        TRANSFER_CODE (ONE-TIME CLAIM)
                      </span>
                      <div className="transfer-code-box tabular-nums">{issued.transferCode}</div>
                      <p className="field-hint" style={{ margin: 0 }}>
                        QR contains a short one-time claim token only. It cannot be reused after the patient claims it.
                      </p>
                      <div className="handoff-actions">
                        <button type="button" className="btn" onClick={copyCode}>
                          <IconCopy size={16} />
                          Copy Transfer Code
                        </button>
                        <button type="button" className="btn" onClick={download}>
                          <IconDownload size={16} />
                          Download JSON
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Credential Status Registry Table */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div className="card-header" style={{ alignItems: 'center' }}>
                <div>
                  <h2 className="headline-sm">Credential Status Registry</h2>
                  <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                    METADATA_ONLY // NO_RAW_CLINICAL_DATA
                  </span>
                </div>
                <button type="button" className="btn btn--sm" onClick={() => refresh()} disabled={loadingRegistry}>
                  <IconRefresh size={15} />
                  {loadingRegistry ? 'Syncing…' : 'Refresh'}
                </button>
              </div>

              {items.length === 0 ? (
                <div className="empty-state">
                  <IconEmpty size={24} />
                  <span>{loadingRegistry ? 'Loading credentials…' : 'No credentials issued yet.'}</span>
                </div>
              ) : (
                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">Credential ID</th>
                        <th scope="col">Issued</th>
                        <th scope="col">Expires</th>
                        <th scope="col">Status</th>
                        <th scope="col" className="text-right">
                          Action
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((x) => (
                        <tr key={x.credentialId}>
                          <td className="mono-md tabular-nums" style={{ color: 'var(--primary)' }}>
                            {x.credentialId}
                          </td>
                          <td className="mono-sm tabular-nums" style={{ color: 'var(--on-surface-variant)' }}>
                            {new Date(x.issuedAt).toLocaleDateString()}
                          </td>
                          <td className="mono-sm tabular-nums" style={{ color: 'var(--on-surface-variant)' }}>
                            {new Date(x.expiresAt).toLocaleDateString()}
                          </td>
                          <td>
                            <span
                              className={`status-pill ${
                                x.status === 'ACTIVE' ? 'status-pill--success' : 'status-pill--error'
                              }`}
                            >
                              {x.status}
                            </span>
                          </td>
                          <td className="text-right">
                            {x.status === 'ACTIVE' ? (
                              <button
                                type="button"
                                className="btn btn--sm btn--danger-soft"
                                onClick={() => setConfirmRevokeId(x.credentialId)}
                              >
                                Revoke
                              </button>
                            ) : (
                              <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                                —
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {confirmRevokeId && (
                <div className="revoke-confirm-banner" role="alertdialog" aria-label="Confirm credential revocation">
                  <span style={{ fontSize: '13px', flex: '1 1 240px' }}>
                    Confirm revocation of <strong className="mono-sm">{confirmRevokeId}</strong>? Existing
                    zero-knowledge proofs will fail future verification.
                  </span>
                  <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                    <button type="button" className="btn btn--sm" onClick={() => setConfirmRevokeId(null)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn--sm btn--danger"
                      onClick={() => revoke(confirmRevokeId)}
                    >
                      Confirm Revoke
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
