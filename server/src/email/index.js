import { createResendProvider } from './resendProvider.js';
import { createLocalPreviewProvider } from './localPreviewProvider.js';

function readEmailSettings() {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.EMAIL_FROM || '').trim();
  const rawUrl = (process.env.PUBLIC_APP_URL || '').trim();
  const webhookSecret = (process.env.RESEND_WEBHOOK_SECRET || '').trim();
  const isProd = process.env.NODE_ENV === 'production';

  let publicAppUrl = rawUrl;
  if (!publicAppUrl && !isProd) {
    publicAppUrl = 'http://localhost:5174';
  }
  if (publicAppUrl && !/^https?:\/\//i.test(publicAppUrl)) {
    publicAppUrl = '';
  }

  return {
    apiKey,
    from,
    publicAppUrl,
    webhookSecret,
    isProd,
    resendConfigured: Boolean(apiKey && from && (!isProd || publicAppUrl)),
  };
}

export function getEmailProviderStatus() {
  const s = readEmailSettings();
  return {
    configured: Boolean(s.apiKey && s.from),
    provider: s.apiKey && s.from ? 'resend' : s.isProd ? 'unconfigured' : 'local_preview',
    fromConfigured: Boolean(s.from),
    apiKeyConfigured: Boolean(s.apiKey),
    publicAppUrl: s.publicAppUrl || null,
    webhookConfigured: Boolean(s.webhookSecret),
    environment: s.isProd ? 'production' : 'development',
  };
}

export function getEmailProvider() {
  const s = readEmailSettings();
  const resend = createResendProvider({
    apiKey: s.apiKey,
    from: s.from,
    publicAppUrl: s.publicAppUrl || 'http://localhost:5174',
    webhookSecret: s.webhookSecret,
  });

  if (resend.isConfigured()) {
    return resend;
  }

  if (s.isProd) {
    return {
      name: 'unconfigured',
      isConfigured: () => false,
      async sendInvitation() {
        return {
          ok: false,
          provider: 'unconfigured',
          realEmailSent: false,
          emailStatus: 'FAILED',
          emailDeliveryStatus: 'NOT_CONFIGURED',
          error: 'Transactional email provider is not configured (RESEND_API_KEY and EMAIL_FROM are required).',
        };
      },
    };
  }

  return createLocalPreviewProvider({
    publicAppUrl: s.publicAppUrl || 'http://localhost:5174',
  });
}

export function verifyResendWebhookRequest(rawBody, headers) {
  const s = readEmailSettings();
  const resend = createResendProvider({
    apiKey: s.apiKey,
    from: s.from,
    publicAppUrl: s.publicAppUrl || 'http://localhost:5174',
    webhookSecret: s.webhookSecret,
  });
  return resend.verifyWebhook(rawBody, headers);
}
