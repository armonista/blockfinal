import nodemailer from 'nodemailer';
import { buildInvitationEmail, buildPasswordResetEmail } from './templates.js';

export function createSmtpProvider({ host, port, secure, user, pass, from, publicAppUrl }) {
  let cachedTransporter = null;

  function getTransporter() {
    if (!cachedTransporter) {
      cachedTransporter = nodemailer.createTransport({
        host,
        port,
        secure,
        auth: { user, pass },
      });
    }
    return cachedTransporter;
  }

  return {
    name: 'smtp',
    isConfigured() {
      return Boolean(host && port && user && pass && from);
    },
    async sendInvitation({ to, accountId, activationCode, expiresAt, invitationId, attemptId }) {
      const { subject, text, html } = buildInvitationEmail({
        accountId,
        activationCode,
        expiresAt,
        publicAppUrl,
      });

      try {
        const info = await getTransporter().sendMail({
          from,
          to,
          subject,
          text,
          html,
          headers: {
            'X-Aarogyan-Invitation-Id': String(invitationId),
            'X-Aarogyan-Attempt-Id': String(attemptId),
          },
        });
        return {
          ok: true,
          provider: 'smtp',
          realEmailSent: true,
          emailStatus: 'SENT',
          emailDeliveryStatus: 'SMTP_ACCEPTED',
          providerMessageId: info?.messageId || null,
        };
      } catch (err) {
        return {
          ok: false,
          provider: 'smtp',
          realEmailSent: false,
          emailStatus: 'FAILED',
          emailDeliveryStatus: 'PROVIDER_ERROR',
          error: String(err?.message || 'SMTP delivery failed').slice(0, 240),
        };
      }
    },
    async sendPasswordReset({ to, resetUrl, expiresAt, portalName, resetId }) {
      const { subject, text, html } = buildPasswordResetEmail({
        resetUrl,
        expiresAt,
        portalName,
      });

      try {
        const info = await getTransporter().sendMail({
          from,
          to,
          subject,
          text,
          html,
          headers: {
            'X-Aarogyan-Reset-Id': String(resetId),
          },
        });
        return {
          ok: true,
          provider: 'smtp',
          realEmailSent: true,
          providerMessageId: info?.messageId || null,
        };
      } catch (err) {
        return {
          ok: false,
          provider: 'smtp',
          realEmailSent: false,
          error: String(err?.message || 'SMTP delivery failed').slice(0, 240),
        };
      }
    },
  };
}
