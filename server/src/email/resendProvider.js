import { createHmac, timingSafeEqual } from 'node:crypto';
import { buildInvitationEmail, buildPasswordResetEmail } from './templates.js';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const WEBHOOK_TOLERANCE_SEC = 300;

export function createResendProvider({ apiKey, from, publicAppUrl, webhookSecret }) {
  return {
    name: 'resend',
    isConfigured() {
      return Boolean(apiKey && from);
    },
    async sendInvitation({ to, accountId, activationCode, expiresAt, invitationId, attemptId }) {
      const { subject, text, html } = buildInvitationEmail({
        accountId,
        activationCode,
        expiresAt,
        publicAppUrl,
      });

      const response = await fetch(RESEND_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `aarogyan-inv-${invitationId}-${attemptId}`,
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject,
          text,
          html,
          tags: [{ name: 'invitation_id', value: String(invitationId) }],
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const errMsg = data?.message || data?.error || `Resend returned HTTP ${response.status}`;
        return {
          ok: false,
          provider: 'resend',
          realEmailSent: false,
          emailStatus: 'FAILED',
          emailDeliveryStatus: 'PROVIDER_ERROR',
          error: String(errMsg).slice(0, 240),
        };
      }

      return {
        ok: true,
        provider: 'resend',
        realEmailSent: true,
        emailStatus: 'SENT',
        emailDeliveryStatus: 'PROVIDER_ACCEPTED',
        providerMessageId: data?.id || null,
      };
    },
    async sendPasswordReset({ to, resetUrl, expiresAt, portalName, resetId }) {
      const { subject, text, html } = buildPasswordResetEmail({
        resetUrl,
        expiresAt,
        portalName,
      });

      const response = await fetch(RESEND_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `aarogyan-reset-${resetId}`,
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject,
          text,
          html,
          tags: [{ name: 'password_reset_id', value: String(resetId) }],
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const errMsg = data?.message || data?.error || `Resend returned HTTP ${response.status}`;
        return {
          ok: false,
          provider: 'resend',
          realEmailSent: false,
          error: String(errMsg).slice(0, 240),
        };
      }

      return {
        ok: true,
        provider: 'resend',
        realEmailSent: true,
        providerMessageId: data?.id || null,
      };
    },
    verifyWebhook(rawBody, headers) {
      if (!webhookSecret) {
        return { verified: false, reason: 'RESEND_WEBHOOK_SECRET is not configured' };
      }
      const svixId = headers['svix-id'];
      const svixTimestamp = headers['svix-timestamp'];
      const svixSignature = headers['svix-signature'];
      if (!svixId || !svixTimestamp || !svixSignature || typeof rawBody !== 'string') {
        return { verified: false, reason: 'Missing Resend webhook signature headers' };
      }

      const tsNum = Number(svixTimestamp);
      if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > WEBHOOK_TOLERANCE_SEC) {
        return { verified: false, reason: 'Webhook timestamp outside tolerance window' };
      }

      const secretPart = webhookSecret.startsWith('whsec_') ? webhookSecret.slice(6) : webhookSecret;
      const secretBytes = Buffer.from(secretPart, 'base64');
      const signedPayload = `${svixId}.${svixTimestamp}.${rawBody}`;
      const expected = createHmac('sha256', secretBytes).update(signedPayload).digest('base64');

      const signatures = String(svixSignature)
        .split(' ')
        .map((s) => s.trim())
        .filter(Boolean);

      for (const sig of signatures) {
        const [, value] = sig.split(',');
        if (!value) continue;
        const a = Buffer.from(value, 'utf8');
        const b = Buffer.from(expected, 'utf8');
        if (a.length === b.length && timingSafeEqual(a, b)) {
          return { verified: true };
        }
      }
      return { verified: false, reason: 'Invalid Resend webhook signature' };
    },
  };
}
