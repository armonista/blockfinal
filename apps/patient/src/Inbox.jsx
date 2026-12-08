import React, { useMemo, useRef, useState } from 'react';
import { IconCheckCircle, IconInfo, IconKey, IconLock, IconRefresh, IconShieldLock } from '../../shared/Icons.jsx';
import PasswordInput from '../../shared/PasswordInput.jsx';
import PasswordResetFlow from '../../shared/PasswordResetFlow.jsx';
import '../../shared/workflow.css';

const API = import.meta.env.VITE_API_URL || '';

const STATUS_PRIORITY = {
  ISSUED: 0,
  PENDING: 1,
  ACCEPTED: 2,
  FAILED: 3,
  CLAIMED: 4,
  DECLINED: 5,
};

async function patientApi(path, body, token) {
  const r = await fetch(`${API}/api/patient/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const x = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(x.error || 'Request failed');
  return x;
}

export function PatientAuth({ onAuthenticated }) {
  const initialResetToken =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('resetToken') || '' : '';
  const [mode, setMode] = useState(initialResetToken ? 'reset' : 'login');
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [account, setAccount] = useState('');
  const [activation, setActivation] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const lock = useRef(false);

  function returnToSignIn() {
    setMode('login');
    setResetToken('');
    setError('');
    setPassword('');
    setConfirmPassword('');
    if (typeof window !== 'undefined' && window.location.search.includes('resetToken=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (lock.current) return;
    setError('');
    setNotice('');

    if (mode === 'activate') {
      if (password.length < 12 || password.length > 72) {
        setError('Create a password between 12 and 72 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Password and confirm password do not match.');
        return;
      }
    }

    lock.current = true;
    setBusy(mode);
    try {
      if (mode === 'activate') {
        await patientApi('activate', {
          account: account.trim(),
          activation: activation.trim(),
          password,
        });
        // Consume & clear one-time code and password fields; require explicit sign-in with the new password
        setActivation('');
        setPassword('');
        setConfirmPassword('');
        setMode('login');
        setNotice(
          'Account activated and one-time activation code consumed. Sign in below with your Account ID and new password.'
        );
        return;
      }

      const sessionData = await patientApi('login', {
        account: account.trim(),
        password,
      });
      const list = await patientApi('invitations', undefined, sessionData.token);
      setPassword('');
      setConfirmPassword('');
      setActivation('');
      onAuthenticated(sessionData, list, 'Signed in to your Patient Privacy Wallet.');
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      lock.current = false;
      setBusy('');
    }
  }

  return (
    <main className="auth-stage">
      <div className="auth-card auth-card--patient">
        <div className="card-header card-header--divided">
          <div>
            <span className="eyebrow-mono">PORTAL_01 // PATIENT ACCESS</span>
            <h1 className="headline-lg">Patient Privacy Wallet</h1>
            <p className="body-muted" style={{ marginTop: '6px' }}>
              Sign in with your account or activate an emailed hospital invitation.
            </p>
          </div>
          <div className="brand-mark">
            <IconShieldLock size={20} />
          </div>
        </div>

        <div className="auth-mode-tabs" role="tablist" aria-label="Account access mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`auth-mode-tab ${mode === 'login' ? 'auth-mode-tab--active' : ''}`}
            disabled={!!busy}
            onClick={() => {
              setMode('login');
              setError('');
              setNotice('');
              setActivation('');
              setConfirmPassword('');
            }}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'activate'}
            className={`auth-mode-tab ${mode === 'activate' ? 'auth-mode-tab--active' : ''}`}
            disabled={!!busy}
            onClick={() => {
              setMode('activate');
              setError('');
              setNotice('');
            }}
          >
            Activate invitation
          </button>
        </div>

        {notice && (
          <div className="callout-banner callout-banner--success" role="status">
            <IconCheckCircle size={16} />
            <span>{notice}</span>
          </div>
        )}

        {mode === 'forgot' || mode === 'reset' ? (
          <PasswordResetFlow
            apiBase={API}
            mode="patient"
            view={mode}
            resetToken={resetToken}
            buttonClass="btn--cyan"
            initialAccountId={account}
            portalLabel="Patient Privacy Wallet"
            onBackToLogin={returnToSignIn}
            onResetSuccess={(data) => {
              if (data?.accountId) setAccount(data.accountId);
            }}
            onSwitchToForgot={() => {
              setResetToken('');
              setMode('forgot');
              if (typeof window !== 'undefined' && window.location.search.includes('resetToken=')) {
                window.history.replaceState({}, '', window.location.pathname);
              }
            }}
          />
        ) : (
        <form className="form-stack" onSubmit={handleSubmit}>
          <label className="field-group">
            <span className="field-label">Account ID</span>
            <input
              className="input-control input-control--mono"
              required
              autoComplete="username"
              value={account}
              disabled={!!busy}
              onChange={(e) => setAccount(e.target.value)}
              placeholder="Account ID from your invitation email"
            />
          </label>

          {mode === 'activate' && (
            <PasswordInput
              label="One-time activation code"
              hint="Authorizes first-time activation only and is consumed once used. Hospital staff never send a reusable password."
              className="input-control input-control--mono"
              required
              autoComplete="off"
              value={activation}
              disabled={!!busy}
              onChange={(e) => setActivation(e.target.value)}
              placeholder="Single-use code from your invitation email"
              toggleLabelShow="Show activation code"
              toggleLabelHide="Hide activation code"
            />
          )}

          <PasswordInput
            label={mode === 'activate' ? 'Create account password' : 'Account password'}
            className="input-control"
            required
            minLength={mode === 'activate' ? 12 : undefined}
            maxLength={72}
            autoComplete={mode === 'activate' ? 'new-password' : 'current-password'}
            value={password}
            disabled={!!busy}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'activate' ? 'Create password (12–72 characters)' : 'Enter your account password'}
            toggleLabelShow="Show account password"
            toggleLabelHide="Hide account password"
          />

          {mode === 'login' && (
            <div className="auth-link-row">
              <span className="field-hint">
                Use the account password created during activation.
              </span>
              <button
                type="button"
                className="btn-link"
                disabled={!!busy}
                onClick={() => {
                  setError('');
                  setNotice('');
                  setMode('forgot');
                }}
              >
                Forgot password?
              </button>
            </div>
          )}

          {mode === 'activate' && (
            <PasswordInput
              label="Confirm account password"
              hint="This password unlocks your Aarogyan account. You will set a separate local PIN later to encrypt your device wallet."
              className="input-control"
              required
              minLength={12}
              maxLength={72}
              autoComplete="new-password"
              value={confirmPassword}
              disabled={!!busy}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your new account password"
              toggleLabelShow="Show confirm account password"
              toggleLabelHide="Hide confirm account password"
            />
          )}

          {error && (
            <div className="callout-banner callout-banner--error" role="alert">
              <IconInfo size={16} />
              <span>{error}</span>
            </div>
          )}

          <button type="submit" className="btn btn--cyan btn--lg btn--full" disabled={!!busy}>
            <IconKey size={17} />
            {busy
              ? mode === 'activate'
                ? 'Activating account…'
                : 'Signing in…'
              : mode === 'activate'
              ? 'Activate account'
              : 'Sign in'}
          </button>
        </form>
        )}

        <div className="auth-workflow-footnote">
          <span className="mono-sm" style={{ color: 'var(--primary)' }}>
            INVITATION-ONLY ACCESS
          </span>
          <p className="field-hint" style={{ margin: 0 }}>
            1. Activate with your emailed Account ID and one-time code · 2. Sign in with your new password · 3. Claim your hospital credential into your device-encrypted wallet.
          </p>
        </div>
      </div>
    </main>
  );
}

export default function Inbox({
  session,
  invitations,
  onInvitationsChange,
  onClaim,
  pin,
  onPin,
  credential,
  effectiveCredStatus,
  hasSavedVault,
  lastClaimedInfo,
}) {
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const lock = useRef(false);

  const pinValid = Boolean(pin && pin !== '1234' && pin.length >= 6);

  async function refresh() {
    const rows = await patientApi('invitations', undefined, session?.token);
    onInvitationsChange(rows);
  }

  async function act(name, fn) {
    if (lock.current) return;
    lock.current = true;
    setBusy(name);
    setError('');
    setMessage('');
    try {
      await fn();
    } catch (err) {
      setError(err.message || 'Action failed');
    } finally {
      lock.current = false;
      setBusy('');
    }
  }

  const sortedInvitations = useMemo(() => {
    const now = Date.now();
    return [...(invitations || [])].sort((a, b) => {
      const aExp = now >= a.expires && ['PENDING', 'ISSUED'].includes(a.status);
      const bExp = now >= b.expires && ['PENDING', 'ISSUED'].includes(b.status);
      const pa = aExp ? 6 : STATUS_PRIORITY[a.status] ?? 9;
      const pb = bExp ? 6 : STATUS_PRIORITY[b.status] ?? 9;
      return pa - pb;
    });
  }, [invitations]);

  const actionableCount = useMemo(() => {
    const now = Date.now();
    return sortedInvitations.filter(
      (r) => !(now >= r.expires && ['PENDING', 'ISSUED'].includes(r.status)) && ['PENDING', 'ISSUED'].includes(r.status)
    ).length;
  }, [sortedInvitations]);

  const unlockedIssuer =
    credential?.issuerName || credential?.issuer?.name || credential?.issuer || lastClaimedInfo?.issuerName || null;
  const unlockedValidUntil = credential?.validUntil || lastClaimedInfo?.validUntil || null;

  return (
    <section
      id="inbox-section"
      className="surface-card surface-card--low inbox-panel"
      aria-busy={!!busy}
      aria-label="Hospital invitation inbox"
    >
      <div className="inbox-header">
        <div className="inbox-header-meta">
          <span className="eyebrow-mono" style={{ color: 'var(--on-surface-variant)' }}>
            INVITATION INBOX
          </span>
          <span className={`status-pill ${actionableCount > 0 ? 'status-pill--cyan' : ''}`}>
            {actionableCount > 0 ? `${actionableCount} ACTION NEEDED` : `${sortedInvitations.length} TOTAL`}
          </span>
        </div>

        <button
          type="button"
          className="btn btn--sm"
          disabled={!!busy}
          onClick={() => act('refresh', refresh)}
        >
          <IconRefresh size={14} />
          {busy === 'refresh' ? 'Refreshing…' : 'Refresh inbox'}
        </button>
      </div>

      {error && (
        <div className="callout-banner callout-banner--error" role="alert">
          <IconInfo size={16} />
          <span>{error}</span>
        </div>
      )}

      {message && (
        <div className="callout-banner callout-banner--success" role="status">
          <IconCheckCircle size={16} />
          <span>{message}</span>
        </div>
      )}

      {sortedInvitations.length === 0 ? (
        <div className="inbox-empty">
          <span className="body-muted" style={{ fontSize: '13px' }}>
            No hospital invitations yet. Refresh after hospital staff prepare an invitation for your account.
          </span>
        </div>
      ) : (
        <div className="inbox-list">
          {sortedInvitations.map((r) => {
            const expired = Date.now() >= r.expires && ['PENDING', 'ISSUED'].includes(r.status);
            const statusTone =
              expired || ['FAILED', 'DECLINED'].includes(r.status)
                ? 'status-pill--error'
                : ['ISSUED', 'CLAIMED'].includes(r.status)
                ? 'status-pill--lime'
                : 'status-pill--warning';

            const statusLabel = expired
              ? 'EXPIRED'
              : r.status === 'PENDING'
              ? 'PENDING REVIEW'
              : r.status === 'ACCEPTED'
              ? 'ACTIVATED · CREDENTIAL PENDING'
              : r.status === 'ISSUED'
              ? 'CREDENTIAL READY TO CLAIM'
              : r.status;

            return (
              <article
                className={`inbox-item ${!expired && r.status === 'ISSUED' ? 'inbox-item--ready' : ''}`}
                key={r.id}
              >
                <div className="inbox-item-main">
                  <div className="inbox-item-top">
                    <span className={`status-pill ${statusTone}`}>{statusLabel}</span>
                    <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                      INV #{String(r.id).slice(0, 8)}
                    </span>
                  </div>

                  {expired && (
                    <p className="body-muted" style={{ fontSize: '13px' }}>
                      This invitation or credential delivery window has expired. Contact hospital staff for a new invitation.
                    </p>
                  )}

                  {!expired && r.status === 'PENDING' && (
                    <p className="body-muted" style={{ fontSize: '13px' }}>
                      Your account is activated. Accept this invitation so hospital staff can issue your signed clinical credential.
                    </p>
                  )}

                  {!expired && r.status === 'ACCEPTED' && (
                    <p className="body-muted" style={{ fontSize: '13px' }}>
                      Account activated and invitation accepted. Hospital staff still need to sign and issue your credential before claiming is available.
                    </p>
                  )}

                  {!expired && r.status === 'ISSUED' && (
                    <p className="body-muted" style={{ fontSize: '13px' }}>
                      Hospital staff have issued your signed credential. Claim it directly into your device-encrypted wallet.
                    </p>
                  )}

                  {!expired && r.status === 'CLAIMED' && (
                    <div className="inbox-claimed-meta">
                      <div className="inbox-claimed-datum">
                        <span className="cred-attr-k">Issuer</span>
                        <span className="mono-sm" style={{ color: 'var(--on-surface)' }}>
                          {unlockedIssuer ||
                            (hasSavedVault
                              ? 'Unlock local wallet with PIN to view'
                              : 'Stored on claiming device')}
                        </span>
                      </div>
                      <div className="inbox-claimed-datum">
                        <span className="cred-attr-k">Validity</span>
                        <span className="mono-sm tabular-nums" style={{ color: 'var(--on-surface)' }}>
                          {unlockedValidUntil
                            ? `${new Date(unlockedValidUntil).toLocaleDateString()}${
                                credential ? ` · ${effectiveCredStatus}` : ''
                              }`
                            : credential
                            ? effectiveCredStatus
                            : hasSavedVault
                            ? 'Verified on wallet unlock'
                            : 'Check claiming device'}
                        </span>
                      </div>
                      <div className="inbox-claimed-datum">
                        <span className="cred-attr-k">Local wallet</span>
                        <span className="mono-sm" style={{ color: credential ? 'var(--accent-lime)' : 'var(--primary)' }}>
                          {credential
                            ? 'Unlocked in this browser'
                            : hasSavedVault
                            ? 'Encrypted on this device'
                            : 'Not stored in this browser'}
                        </span>
                      </div>
                    </div>
                  )}

                  {!expired && r.status === 'DECLINED' && (
                    <p className="body-muted" style={{ fontSize: '13px' }}>
                      You declined this invitation.
                    </p>
                  )}

                  {!expired && r.status === 'FAILED' && (
                    <p className="body-muted" style={{ fontSize: '13px' }}>
                      Hospital issuance failed. Hospital staff can retry issuing this credential from their portal.
                    </p>
                  )}
                </div>

                {!expired && r.status === 'PENDING' && (
                  <div className="inbox-item-actions">
                    <button
                      type="button"
                      className="btn btn--cyan btn--sm"
                      disabled={!!busy}
                      onClick={() =>
                        act('accept', async () => {
                          await patientApi(`invitations/${r.id}/accept`, {}, session?.token);
                          await refresh();
                          setMessage('Invitation accepted. Waiting for hospital staff to issue your credential.');
                        })
                      }
                    >
                      {busy === 'accept' ? 'Accepting…' : 'Accept invitation'}
                    </button>
                    <button
                      type="button"
                      className="btn btn--danger-soft btn--sm"
                      disabled={!!busy}
                      onClick={() =>
                        act('decline', async () => {
                          await patientApi(`invitations/${r.id}/decline`, {}, session?.token);
                          await refresh();
                          setMessage('Invitation declined.');
                        })
                      }
                    >
                      Decline
                    </button>
                  </div>
                )}

                {!expired && r.status === 'ACCEPTED' && (
                  <div className="inbox-item-actions">
                    <button
                      type="button"
                      className="btn btn--sm"
                      disabled={!!busy}
                      onClick={() => act('refresh', refresh)}
                    >
                      <IconRefresh size={14} />
                      Check status
                    </button>
                  </div>
                )}

                {!expired && r.status === 'ISSUED' && (
                  <div className="inbox-claim-box">
                    {!pinValid && (
                      <PasswordInput
                        groupClassName="inbox-pin-inline"
                        label="Local wallet PIN (6+ chars, separate from account password)"
                        labelClassName="field-hint"
                        className="input-control input-control--mono"
                        autoComplete="off"
                        value={pin === '1234' ? '' : pin}
                        disabled={!!busy}
                        onChange={(e) => onPin(e.target.value)}
                        placeholder="Set device PIN to encrypt"
                        toggleLabelShow="Show local wallet PIN"
                        toggleLabelHide="Hide local wallet PIN"
                      />
                    )}
                    <button
                      type="button"
                      className="btn btn--cyan"
                      disabled={!!busy || !pinValid}
                      onClick={() =>
                        act('claim', async () => {
                          const { token } = await patientApi(`invitations/${r.id}/token`, {}, session?.token);
                          const vc = await patientApi(`invitations/${r.id}/claim`, { token }, session?.token);
                          await onClaim(vc);
                          await patientApi(
                            `invitations/${r.id}/ack`,
                            { credentialId: vc.credentialSubject.credentialId },
                            session?.token
                          );
                          await refresh();
                          setMessage('Credential verified and saved to your encrypted local wallet.');
                        })
                      }
                    >
                      <IconLock size={15} />
                      {busy === 'claim' ? 'Claiming…' : 'Claim to Wallet'}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
