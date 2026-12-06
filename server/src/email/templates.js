function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Build a neutral transactional invitation email containing only the opaque
 * Account ID, one-time activation code, expiry, and Patient Wallet URL.
 * Contains zero patient PII, clinical data, or credentials.
 */
export function buildInvitationEmail({ accountId, activationCode, expiresAt, publicAppUrl }) {
  const portalUrl = publicAppUrl || 'http://localhost:5174';
  const expiryText = new Date(expiresAt).toUTCString();
  const subject = 'Your Aarogyan account invitation is ready';

  const text = [
    'Your Aarogyan account invitation is ready.',
    '',
    'Use the Account ID and one-time activation code below to activate your account and create your own account password in the Aarogyan Patient Wallet:',
    '',
    `Patient Wallet: ${portalUrl}`,
    `Account ID: ${accountId}`,
    `One-time activation code: ${activationCode}`,
    `Code expires: ${expiryText}`,
    '',
    'Security note: This code authorizes first-time account activation only and can be used once. It is not your account password or your local device wallet PIN.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#080c16;color:#e2e8f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;">
  <div style="max-width:540px;margin:0 auto;padding:24px;background:#101626;border:1px solid #253147;border-radius:10px;">
    <p style="margin:0 0 8px;font-family:monospace;font-size:12px;letter-spacing:0.08em;color:#00f0ff;">AAROGYAN // ACCOUNT INVITATION</p>
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#e2e8f5;">Your Aarogyan account invitation is ready.</h1>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.5;color:#9fb0c9;">
      Use your Account ID and one-time activation code below to activate your account and choose your own password in the Patient Wallet.
    </p>
    <div style="padding:14px;background:#060911;border:1px solid #253147;border-radius:8px;margin-bottom:18px;">
      <p style="margin:0 0 8px;font-size:12px;color:#9fb0c9;">ACCOUNT ID</p>
      <p style="margin:0 0 14px;font-family:monospace;font-size:14px;color:#dbfcff;word-break:break-all;">${escapeHtml(accountId)}</p>
      <p style="margin:0 0 8px;font-size:12px;color:#9fb0c9;">ONE-TIME ACTIVATION CODE</p>
      <p style="margin:0 0 14px;font-family:monospace;font-size:15px;font-weight:700;color:#d2ff9a;word-break:break-all;">${escapeHtml(activationCode)}</p>
      <p style="margin:0;font-size:12px;color:#9fb0c9;">Expires: ${escapeHtml(expiryText)}</p>
    </div>
    <p style="margin:0 0 18px;">
      <a href="${escapeHtml(portalUrl)}" style="display:inline-block;padding:10px 16px;background:#00f0ff;color:#002a2e;text-decoration:none;border-radius:6px;font-weight:600;font-size:14px;">Open Aarogyan Patient Wallet</a>
    </p>
    <p style="margin:0;font-size:12px;line-height:1.5;color:#9fb0c9;">
      This code authorizes first-time account activation only and expires automatically. It is not your account password or your local wallet PIN.
    </p>
  </div>
</body>
</html>`;

  return { subject, text, html };
}

/**
 * Build a neutral password reset email containing a single-use, time-limited
 * reset link without exposing sensitive account or clinical data.
 */
export function buildPasswordResetEmail({ resetUrl, expiresAt, portalName }) {
  const label = portalName || 'Aarogyan';
  const expiryText = new Date(expiresAt).toUTCString();
  const subject = `Reset your ${label} password`;

  const text = [
    `A password reset was requested for your ${label} account.`,
    '',
    'Open the single-use link below to choose a new password:',
    resetUrl,
    '',
    `Link expires: ${expiryText}`,
    '',
    'If you did not request a password reset, you can safely ignore this email. This link works once and cannot be reused.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#080c16;color:#e2e8f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;">
  <div style="max-width:540px;margin:0 auto;padding:24px;background:#101626;border:1px solid #253147;border-radius:10px;">
    <p style="margin:0 0 8px;font-family:monospace;font-size:12px;letter-spacing:0.08em;color:#00f0ff;">AAROGYAN // PASSWORD RESET</p>
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#e2e8f5;">Reset your ${escapeHtml(label)} password</h1>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.5;color:#9fb0c9;">
      Use the single-use button below to set a new password for your account. This link expires at ${escapeHtml(expiryText)}.
    </p>
    <p style="margin:0 0 18px;">
      <a href="${escapeHtml(resetUrl)}" style="display:inline-block;padding:10px 18px;background:#00f0ff;color:#002a2e;text-decoration:none;border-radius:6px;font-weight:600;font-size:14px;">Reset Password</a>
    </p>
    <p style="margin:0 0 12px;font-size:12px;line-height:1.5;color:#9fb0c9;word-break:break-all;">
      Or copy and paste this link into your browser:<br>${escapeHtml(resetUrl)}
    </p>
    <p style="margin:0;font-size:12px;line-height:1.5;color:#9fb0c9;">
      If you did not request this reset, no action is needed. Single-use link—automatically invalidated after use or expiry.
    </p>
  </div>
</body>
</html>`;

  return { subject, text, html };
}
