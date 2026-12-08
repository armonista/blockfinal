import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildInvitationEmail, buildPasswordResetEmail } from './templates.js';
import { maskEmail } from '../cohort.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const previewLogPath = path.resolve(here, '..', '..', 'data', 'local-email-preview.log');

export function createLocalPreviewProvider({ publicAppUrl }) {
  return {
    name: 'local_preview',
    isConfigured() {
      return false;
    },
    async sendInvitation({ to, accountId, activationCode, expiresAt }) {
      const { subject, text } = buildInvitationEmail({
        accountId,
        activationCode,
        expiresAt,
        publicAppUrl,
      });

      return {
        ok: true,
        provider: 'local_preview',
        realEmailSent: false,
        emailStatus: 'LOCAL_PREVIEW',
        emailDeliveryStatus: 'NOT_SENT_LOCAL_PREVIEW',
        providerMessageId: null,
        preview: {
          notice:
            'Development local preview only — Resend is not configured, so no real email was sent.',
          toMasked: maskEmail(to),
          subject,
          text,
          accountId,
          activationCode,
          expiresAt,
          portalUrl: publicAppUrl,
        },
      };
    },
    async sendPasswordReset({ to, resetUrl, expiresAt, portalName }) {
      const { subject, text } = buildPasswordResetEmail({
        resetUrl,
        expiresAt,
        portalName,
      });
      fs.mkdirSync(path.dirname(previewLogPath), { recursive: true });
      fs.appendFileSync(
        previewLogPath,
        JSON.stringify({
          type: 'password_reset',
          createdAt: new Date().toISOString(),
          toMasked: maskEmail(to),
          subject,
          resetUrl,
          expiresAt: new Date(expiresAt).toISOString(),
          text,
        }) + '\n',
        'utf8'
      );
      return {
        ok: true,
        provider: 'local_preview',
        realEmailSent: false,
        previewLogPath,
      };
    },
  };
}
