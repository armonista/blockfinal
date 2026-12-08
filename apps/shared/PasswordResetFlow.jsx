import React, { useEffect, useState } from 'react';
import { IconCheckCircle, IconInfo, IconKey } from './Icons.jsx';
import PasswordInput from './PasswordInput.jsx';

/**
 * Shared Forgot Password + Reset Password workflow for all Aarogyan portals.
 * - mode='user' uses /api/auth/* (8–72 char rule)
 * - mode='patient' uses /api/patient/* (12–72 char rule, optional Account ID)
 */
export default function PasswordResetFlow({
  apiBase = '',
  mode = 'user',
  view, // 'forgot' | 'reset'
  resetToken = '',
  buttonClass = 'btn--cyan',
  initialEmail = '',
  initialAccountId = '',
  portalLabel = 'Aarogyan',
  onBackToLogin,
  onResetSuccess,
  onSwitchToForgot,
}) {
  const isPatient = mode === 'patient';
  const minLen = isPatient ? 12 : 8;
  const maxLen = 72;
  const prefix = isPatient ? '/api/patient' : '/api/auth';

  const [email, setEmail] = useState(initialEmail);
  const [accountId, setAccountId] = useState(initialAccountId);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [validating, setValidating] = useState(view === 'reset');
  const [tokenValid, setTokenValid] = useState(view !== 'reset');
  const [done, setDone] = useState(false);
  const [notice, setNotice] = useState('');
  const [configHint, setConfigHint] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    setNotice('');
    setConfigHint('');
    setDone(false);
    setNewPassword('');
    setConfirmPassword('');
    if (view !== 'reset') {
      setValidating(false);
      setTokenValid(true);
      return;
    }

    if (!resetToken) {
      setValidating(false);
      setTokenValid(false);
      setError('Missing password reset token.');
      return;
    }

    let cancelled = false;
    setValidating(true);
    fetch(`${apiBase}${prefix}/reset-password/validate?token=${encodeURIComponent(resetToken)}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok || !data.valid) {
          setTokenValid(false);
          setError(data.error || 'This password reset link is invalid, expired, or has already been used.');
        } else {
          setTokenValid(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTokenValid(false);
          setError('Could not verify the reset link. Please check your connection and try again.');
        }
      })
      .finally(() => {
        if (!cancelled) setValidating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [apiBase, prefix, view, resetToken]);

  async function handleForgotSubmit(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    setConfigHint('');
    setBusy(true);
    try {
      const payload = {
        email: email.trim(),
        portalOrigin: window.location.origin,
      };
      if (isPatient && accountId.trim()) {
        payload.account = accountId.trim();
      }
      const r = await fetch(`${apiBase}${prefix}/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(data.error || 'Could not process your password reset request.');
        return;
      }
      setNotice(
        data.message ||
          'If an active account exists for that email, a single-use password reset link has been sent.'
      );
      if (data.configured === false) {
        setConfigHint(
          'Email delivery is in local preview mode (configure SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY/EMAIL_FROM in server/.env to send real emails). Local reset link previews are written to server/data/local-email-preview.log.'
        );
      }
    } catch (err) {
      setError(err.message || 'Network error while requesting password reset.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSubmit(e) {
    e.preventDefault();
    setError('');
    setNotice('');

    if (newPassword.length < minLen || newPassword.length > maxLen) {
      setError(`New password must be between ${minLen} and ${maxLen} characters.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation password do not match.');
      return;
    }

    setBusy(true);
    try {
      const r = await fetch(`${apiBase}${prefix}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, newPassword }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(data.error || 'Could not reset password.');
        if (/invalid|expired|used/i.test(data.error || '')) {
          setTokenValid(false);
        }
        return;
      }
      setNewPassword('');
      setConfirmPassword('');
      setDone(true);
      setNotice(data.message || 'Your password has been reset. You can now sign in with your new password.');
      if (onResetSuccess) onResetSuccess(data);
    } catch (err) {
      setError(err.message || 'Network error while resetting password.');
    } finally {
      setBusy(false);
    }
  }

  if (view === 'forgot') {
    return (
      <form className="form-stack" onSubmit={handleForgotSubmit}>
        <p className="body-muted" style={{ fontSize: '13.5px' }}>
          Enter the email registered with your {portalLabel} account to receive a single-use, time-limited password reset link.
        </p>

        <label className="field-group">
          <span className="field-label">{isPatient ? 'Registered email address' : 'Account email'}</span>
          <input
            className="input-control input-control--mono"
            type="email"
            required
            autoComplete="email"
            disabled={busy}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={isPatient ? 'patient@example.com' : 'user@organization.org'}
          />
        </label>

        {isPatient && (
          <label className="field-group">
            <span className="field-label">Account ID (optional)</span>
            <input
              className="input-control input-control--mono"
              autoComplete="username"
              disabled={busy}
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              placeholder="Optional — helps target a specific invitation account"
            />
            <span className="field-hint">
              Resetting your account password does not change or erase your local device wallet PIN.
            </span>
          </label>
        )}

        {error && (
          <div className="callout-banner callout-banner--error" role="alert">
            <IconInfo size={16} />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="callout-banner callout-banner--success" role="status">
            <IconCheckCircle size={16} />
            <span>{notice}</span>
          </div>
        )}

        {configHint && (
          <div className="callout-banner callout-banner--warning" role="status">
            <IconInfo size={16} />
            <span style={{ fontSize: '12.5px' }}>{configHint}</span>
          </div>
        )}

        <button type="submit" className={`btn ${buttonClass} btn--lg btn--full`} disabled={busy}>
          <IconKey size={17} />
          {busy ? 'Sending reset link…' : 'Send reset link'}
        </button>

        <div className="auth-link-row">
          <button type="button" className="btn-link" disabled={busy} onClick={onBackToLogin}>
            Back to sign in
          </button>
        </div>
      </form>
    );
  }

  return (
    <form className="form-stack" onSubmit={handleResetSubmit}>
      <p className="body-muted" style={{ fontSize: '13.5px' }}>
        Create a new password for your {portalLabel} account ({minLen}–{maxLen} characters).
      </p>

      {validating && (
        <div className="callout-banner" role="status">
          <IconInfo size={16} />
          <span>Verifying reset link…</span>
        </div>
      )}

      {!validating && !tokenValid && error && (
        <>
          <div className="callout-banner callout-banner--error" role="alert">
            <IconInfo size={16} />
            <span>{error}</span>
          </div>
          <div className="auth-link-row">
            {onSwitchToForgot && (
              <button type="button" className="btn-link" onClick={onSwitchToForgot}>
                Request a new reset link
              </button>
            )}
            <button type="button" className="btn-link" onClick={onBackToLogin}>
              Back to sign in
            </button>
          </div>
        </>
      )}

      {!validating && tokenValid && !done && (
        <>
          <PasswordInput
            label="New password"
            className="input-control input-control--mono"
            required
            minLength={minLen}
            maxLength={maxLen}
            autoComplete="new-password"
            disabled={busy}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder={`${minLen}–${maxLen} characters`}
            toggleLabelShow="Show new password"
            toggleLabelHide="Hide new password"
          />

          <PasswordInput
            label="Confirm new password"
            className="input-control input-control--mono"
            required
            minLength={minLen}
            maxLength={maxLen}
            autoComplete="new-password"
            disabled={busy}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter new password"
            toggleLabelShow="Show confirm password"
            toggleLabelHide="Hide confirm password"
          />

          {error && (
            <div className="callout-banner callout-banner--error" role="alert">
              <IconInfo size={16} />
              <span>{error}</span>
            </div>
          )}

          <button type="submit" className={`btn ${buttonClass} btn--lg btn--full`} disabled={busy}>
            <IconKey size={17} />
            {busy ? 'Resetting password…' : 'Reset password'}
          </button>

          <div className="auth-link-row">
            <button type="button" className="btn-link" disabled={busy} onClick={onBackToLogin}>
              Back to sign in
            </button>
          </div>
        </>
      )}

      {done && (
        <>
          <div className="callout-banner callout-banner--success" role="status">
            <IconCheckCircle size={16} />
            <span>{notice}</span>
          </div>
          <button type="button" className={`btn ${buttonClass} btn--lg btn--full`} onClick={onBackToLogin}>
            Continue to sign in
          </button>
        </>
      )}
    </form>
  );
}
