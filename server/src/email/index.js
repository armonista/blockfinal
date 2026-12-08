import { createResendProvider } from './resendProvider.js';
import { createSmtpProvider } from './smtpProvider.js';
import { createLocalPreviewProvider } from './localPreviewProvider.js';

function readEmailSettings() {
  const providerMode = (process.env.EMAIL_PROVIDER || 'auto').trim().toLowerCase();
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.EMAIL_FROM || '').trim();
  const rawUrl = (process.env.PUBLIC_APP_URL || '').trim();
  const webhookSecret = (process.env.RESEND_WEBHOOK_SECRET || '').trim();

  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const parsedPort = Number(process.env.SMTP_PORT || 465);
  const smtpPort = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 465;
  const smtpSecureRaw = (process.env.SMTP_SECURE || '').trim().toLowerCase();
  const smtpSecure = smtpSecureRaw ? smtpSecureRaw === 'true' : smtpPort === 465;
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  const smtpFrom = from || (smtpUser ? `Aarogyan <${smtpUser}>` : '');

  const isProd = process.env.NODE_ENV === 'production';

  let publicAppUrl = rawUrl;
  if (!publicAppUrl && !isProd) {
    publicAppUrl = 'http://localhost:5174';
  }
  if (publicAppUrl && !/^https?:\/\//i.test(publicAppUrl)) {
    publicAppUrl = '';
  }

  const smtpConfigured = Boolean(smtpHost && smtpPort && smtpUser && smtpPass && smtpFrom);
  const resendConfigured = Boolean(apiKey && from);

  let activeProvider = isProd ? 'unconfigured' : 'local_preview';
  if (providerMode === 'local_preview') {
    activeProvider = isProd ? 'unconfigured' : 'local_preview';
  } else if (providerMode === 'smtp') {
    if (smtpConfigured) activeProvider = 'smtp';
  } else if (providerMode === 'resend') {
    if (resendConfigured) activeProvider = 'resend';
  } else {
    if (smtpConfigured) activeProvider = 'smtp';
    else if (resendConfigured) activeProvider = 'resend';
  }

  return {
    providerMode,
    activeProvider,
    apiKey,
    from,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    smtpFrom,
    smtpConfigured,
    resendConfigured,
    publicAppUrl,
    webhookSecret,
    isProd,
  };
}

export function getEmailProviderStatus() {
  const s = readEmailSettings();
  return {
    configured: s.activeProvider === 'smtp' || s.activeProvider === 'resend',
    provider: s.activeProvider,
    fromConfigured: Boolean(s.from || s.smtpFrom),
    apiKeyConfigured: Boolean(s.apiKey),
    smtpConfigured: s.smtpConfigured,
    publicAppUrl: s.publicAppUrl || null,
    webhookConfigured: Boolean(s.webhookSecret),
    environment: s.isProd ? 'production' : 'development',
  };
}

export function getEmailProvider() {
  const s = readEmailSettings();
  if (s.activeProvider === 'smtp') {
    return createSmtpProvider({
      host: s.smtpHost,
      port: s.smtpPort,
      secure: s.smtpSecure,
      user: s.smtpUser,
      pass: s.smtpPass,
      from: s.smtpFrom,
      publicAppUrl: s.publicAppUrl || 'http://localhost:5174',
    });
  }

  if (s.activeProvider === 'resend') {
    return createResendProvider({
      apiKey: s.apiKey,
      from: s.from,
      publicAppUrl: s.publicAppUrl || 'http://localhost:5174',
      webhookSecret: s.webhookSecret,
    });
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
          error:
            'Transactional email provider is not configured (configure SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY + EMAIL_FROM).',
        };
      },
      async sendPasswordReset() {
        return {
          ok: false,
          provider: 'unconfigured',
          realEmailSent: false,
          error:
            'Transactional email provider is not configured (configure SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY + EMAIL_FROM).',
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
