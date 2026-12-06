import Cohort from './Cohort.jsx';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import QRCode from 'qrcode';
import { DIAGNOSIS_OPTIONS, SEX_OPTIONS } from '../../shared/criteria.js';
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
import PasswordInput from '../../shared/PasswordInput.jsx';
import PasswordResetFlow from '../../shared/PasswordResetFlow.jsx';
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
  patientAccountId: '',
  patientReference: '',
  patientName: '',
  age: 42,
  fastingGlucoseMgDl: 110,
  diagnosisCode: 101,
  validityDays: 365,
  sex: '',
  region: '',
  citizenship: '',
  hba1c: '',
  bmi: '',
  labDate: '',
  pregnantStatus: 'unknown',
  cancerStatus: 'unknown',
};

function App() {
  const initialResetToken =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('resetToken') || '' : '';
  const [token, setToken] = useState(localStorage.getItem('bm-hospital-token') || '');
  const [user, setUser] = useState(null);
  const [authView, setAuthView] = useState(initialResetToken ? 'reset' : 'login');
  const [resetToken, setResetToken] = useState(initialResetToken);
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
    notify('Issuing and signing Schema v2 credential…', 'info');
    try {
      const glucose = Number(form.fastingGlucoseMgDl);
      const body = {
        patientAccountId: form.patientAccountId.trim(),
        patientReference: form.patientReference,
        patientName: form.patientName,
        age: Number(form.age),
        fastingGlucoseMgDl: glucose,
        biomarker: glucose,
        diagnosisCode: Number(form.diagnosisCode),
        validityDays: Number(form.validityDays),
        sex: form.sex,
        region: form.region,
        citizenship: form.citizenship,
        hba1c: form.hba1c === '' ? null : Number(form.hba1c),
        bmi: form.bmi === '' ? null : Number(form.bmi),
        labDate: form.labDate || null,
        pregnantStatus: form.pregnantStatus,
        cancerStatus: form.cancerStatus,
        pregnant: form.pregnantStatus === 'true',
        cancer: form.cancerStatus === 'true',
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
      const code = x.handoffCode || null;
      setIssued({ ...x, transferCode: code });
      if (code) {
        setQr(await QRCode.toDataURL(code, { width: 420, margin: 4, errorCorrectionLevel: 'Q' }));
      } else {
        setQr('');
      }
      notify(
        code
          ? `Credential ${x.credentialSubject.credentialId} signed with patient-bound one-time QR.`
          : `Credential ${x.credentialSubject.credentialId} signed for JSON export (provide an activated Patient Account ID to bind a one-time QR).`,
        'success'
      );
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
        ? 'Reset Hospital Password'
        : authView === 'reset'
        ? 'Set New Hospital Password'
        : 'Hospital Issuer Sign-In';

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
          <div className="auth-card">
            <div className="card-header card-header--divided">
              <div>
                <span className="eyebrow-mono">PORTAL_02 // HOSPITAL_ISSUER</span>
                <h1 className="headline-md">{authHeadline}</h1>
              </div>
              <div className="brand-mark">
                <IconHospital size={20} />
              </div>
            </div>

            {authView !== 'login' ? (
              <PasswordResetFlow
                apiBase={API}
                mode="user"
                view={authView}
                resetToken={resetToken}
                buttonClass="btn--cyan"
                initialEmail={email}
                portalLabel="Hospital Issuer"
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

                  <PasswordInput
                    label="Password"
                    className="input-control input-control--mono"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    toggleLabelShow="Show operator password"
                    toggleLabelHide="Hide operator password"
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
            )}
          </div>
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
              CREDENTIAL_SCHEMA_V2
            </span>
            <button type="button" className="btn btn--sm" onClick={logout}>
              <IconLogout size={15} />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="page-main"><Cohort token={token}/>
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
              <span className="eyebrow-mono">ISSUANCE_WORKSPACE // POSEIDON_V2_BINDING</span>
              <h1 className="headline-lg">Issue Signed Patient Credential</h1>
              <p className="body-muted" style={{ marginTop: '6px' }}>
                Verified clinical fields are bound to a Schema v2 Poseidon(12) commitment and returned exclusively in
                the patient&apos;s one-time QR &amp; JSON handoff.
              </p>
            </div>

            <form className="surface-card" onSubmit={issue}>
              <label className="field-group">
                <span className="field-label">Target Patient Account ID (optional — required for QR claim)</span>
                <input
                  className="input-control input-control--mono"
                  placeholder="Activated patient Account ID (for patient-bound one-time QR)"
                  value={form.patientAccountId}
                  onChange={(e) => setForm({ ...form, patientAccountId: e.target.value })}
                />
                <span className="field-hint">
                  Leave blank to sign and download JSON only. Unauthenticated bearer QR handoffs are disabled; binding an activated Account ID restricts QR claim to that patient.
                </span>
              </label>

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

              <div className="optional-divider">
                <span className="schema-tag">ZK_BOUND_REQUIRED_FIELDS</span>
              </div>

              <div className="form-grid-2">
                <label className="field-group">
                  <span className="field-label">Patient Age (years)</span>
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
                  <span className="field-label">Fasting Blood Glucose (mg/dL)</span>
                  <input
                    className="input-control input-control--mono"
                    type="number"
                    required
                    min="0"
                    max="2000"
                    value={form.fastingGlucoseMgDl}
                    onChange={(e) => setForm({ ...form, fastingGlucoseMgDl: e.target.value })}
                  />
                  <span className="field-hint">Explicit unit replaces legacy generic &ldquo;biomarker&rdquo;.</span>
                </label>
              </div>

              <div className="form-grid-2">
                <label className="field-group">
                  <span className="field-label">Primary Diagnosis Code</span>
                  <select
                    className="input-control input-control--mono"
                    value={
                      DIAGNOSIS_OPTIONS.some((d) => d.code === Number(form.diagnosisCode))
                        ? String(form.diagnosisCode)
                        : 'custom'
                    }
                    onChange={(e) => {
                      if (e.target.value !== 'custom') setForm({ ...form, diagnosisCode: Number(e.target.value) });
                    }}
                  >
                    {DIAGNOSIS_OPTIONS.map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.label}
                      </option>
                    ))}
                    <option value="custom">Custom numeric code…</option>
                  </select>
                  <input
                    className="input-control input-control--mono"
                    type="number"
                    required
                    min="0"
                    max="65535"
                    aria-label="Numeric diagnosis code"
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
                <span className="schema-tag">ZK_BOUND_OPTIONAL_CLINICAL_ATTRIBUTES</span>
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
                    placeholder="Leave blank if unmeasured"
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
                    placeholder="Leave blank if unmeasured"
                    value={form.bmi}
                    onChange={(e) => setForm({ ...form, bmi: e.target.value })}
                  />
                </label>
              </div>

              <div className="form-grid-2">
                <label className="field-group">
                  <span className="field-label">Administrative Sex</span>
                  <select
                    className="input-control"
                    value={form.sex}
                    onChange={(e) => setForm({ ...form, sex: e.target.value })}
                  >
                    <option value="">Not provided (unverified)</option>
                    {SEX_OPTIONS.map((x) => (
                      <option key={x.code} value={x.label}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field-group">
                  <span className="field-label">Lab Assessment Date</span>
                  <input
                    className="input-control input-control--mono"
                    type="date"
                    value={form.labDate}
                    onChange={(e) => setForm({ ...form, labDate: e.target.value })}
                  />
                </label>
              </div>

              <div className="form-grid-2">
                <label className="field-group">
                  <span className="field-label">Pregnancy Status (Clinically Verified)</span>
                  <select
                    className="input-control"
                    value={form.pregnantStatus}
                    onChange={(e) => setForm({ ...form, pregnantStatus: e.target.value })}
                  >
                    <option value="unknown">Not Assessed / Unknown (excluded from ZK)</option>
                    <option value="false">Verified Negative (No)</option>
                    <option value="true">Verified Positive (Yes)</option>
                  </select>
                </label>

                <label className="field-group">
                  <span className="field-label">Active Malignancy / Cancer (Verified)</span>
                  <select
                    className="input-control"
                    value={form.cancerStatus}
                    onChange={(e) => setForm({ ...form, cancerStatus: e.target.value })}
                  >
                    <option value="unknown">Not Assessed / Unknown (excluded from ZK)</option>
                    <option value="false">Verified Negative (No)</option>
                    <option value="true">Verified Positive (Yes)</option>
                  </select>
                </label>
              </div>

              <div className="optional-divider">
                <span className="schema-tag schema-tag--review">SIGNED_VC_ONLY // HUMAN_REVIEW_METADATA</span>
              </div>

              <div className="form-grid-2">
                <label className="field-group">
                  <span className="field-label">Region / State (Review-Only)</span>
                  <input
                    className="input-control"
                    maxLength={120}
                    placeholder="Optional — not ZK-bound"
                    value={form.region}
                    onChange={(e) => setForm({ ...form, region: e.target.value })}
                  />
                </label>

                <label className="field-group">
                  <span className="field-label">Citizenship (Review-Only)</span>
                  <input
                    className="input-control"
                    maxLength={120}
                    placeholder="Optional — not ZK-bound"
                    value={form.citizenship}
                    onChange={(e) => setForm({ ...form, citizenship: e.target.value })}
                  />
                </label>
              </div>

              <div className="callout-banner callout-banner--cyan">
                <IconInfo size={17} />
                <span>
                  Central Trust Registry stores only credential ID, schema version, presence mask, Poseidon commitment,
                  and Active/Revoked status. Blank/Unknown optional attributes cannot falsely pass ZK rules.
                </span>
              </div>

              <button type="submit" className="btn btn--cyan btn--lg btn--full" disabled={issuing}>
                <IconVerified size={18} />
                {issuing ? 'Signing Credential…' : form.patientAccountId.trim() ? 'Sign & Generate Patient-Bound QR' : 'Sign Credential (JSON Export)'}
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
                    {issued ? (issued.transferCode ? 'PATIENT_BOUND_QR // ONE_TIME' : 'SIGNED_VC // JSON_EXPORT_ONLY') : 'PATIENT_HANDOFF // STANDBY'}
                  </span>
                  <h2 className="headline-md">
                    {issued ? `Credential Issued: ${issued.credentialSubject.credentialId}` : 'Patient-Bound QR & JSON Export'}
                  </h2>
                </div>
                {issued && (
                  <span className="status-pill status-pill--success" role="status">
                    <span className="status-dot" />
                    SIGNED_V2
                  </span>
                )}
              </div>

              {!issued ? (
                <div className="empty-state">
                  <IconEmpty size={26} />
                  <span>
                    Issue a signed patient credential to download JSON, or specify an activated Patient Account ID for a patient-bound one-time QR.
                  </span>
                </div>
              ) : (
                <>
                  <p className="body-muted">
                    Digitally signed by{' '}
                    <strong style={{ color: 'var(--on-surface)' }}>{hospital?.name || issued.issuerName}</strong> ·
                    Expires <span className="tabular-nums">{new Date(issued.validUntil).toLocaleDateString()}</span> ·
                    Presence Mask <code className="mono-sm">0x{Number(issued.credentialSubject.presentMask).toString(16)}</code>
                  </p>

                  {issued.transferCode ? (
                    <div className="handoff-layout">
                      {qr && (
                        <div className="qr-frame">
                          <img className="qr-image" src={qr} alt="Patient-bound credential QR" />
                        </div>
                      )}

                      <div className="handoff-details">
                        <span className="eyebrow-mono" style={{ color: 'var(--on-surface-variant)' }}>
                          PATIENT_BOUND_TRANSFER_CODE (ONE-TIME CLAIM)
                        </span>
                        <div className="transfer-code-box tabular-nums">{issued.transferCode}</div>
                        <p className="field-hint" style={{ margin: 0 }}>
                          Bound to Patient Account <code>{issued.boundToAccountId}</code>. Expires in 10 minutes, requires that patient to be signed in, and cannot be reused.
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
                  ) : (
                    <div className="form-stack">
                      <div className="callout-banner callout-banner--warning">
                        <IconInfo size={16} />
                        <span>
                          {issued.handoffDisabledReason || 'No QR claim code generated without an activated Patient Account ID.'}
                        </span>
                      </div>
                      <div className="handoff-actions">
                        <button type="button" className="btn" onClick={download}>
                          <IconDownload size={16} />
                          Download Signed JSON
                        </button>
                      </div>
                    </div>
                  )}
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
                        <th scope="col">Schema</th>
                        <th scope="col">Issued</th>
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
                          <td className="mono-sm" style={{ color: 'var(--accent-cyan)' }}>
                            v{x.credentialSchemaVersion || 1}
                          </td>
                          <td className="mono-sm tabular-nums" style={{ color: 'var(--on-surface-variant)' }}>
                            {new Date(x.issuedAt).toLocaleDateString()}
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
