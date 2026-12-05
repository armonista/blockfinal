import { buildInvitationEmail } from './templates.js';
import { maskEmail } from '../cohort.js';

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
  };
}
