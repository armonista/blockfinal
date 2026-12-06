# Email-Based Patient Account Activation & Secure Credential Claiming

Aarogyan uses server-side transactional email (via a provider adapter, initially backed by **Resend**) to deliver opaque patient onboarding credentials without exposing clinical records, diagnoses, or reusable passwords.

> **Important:** Real email delivery is **not** active out of the box. To send real emails, you must configure a Resend API key (`RESEND_API_KEY`) and a verified sender address (`EMAIL_FROM`) on the server.

---

## 1. Email Provider Setup (SMTP or Resend)

Aarogyan supports **SMTP** (`server/src/email/smtpProvider.js`, e.g., Gmail with an App Password) and **Resend** (`server/src/email/resendProvider.js`).

### Option A: Gmail / Custom SMTP (No custom domain required)
1. Enable 2-Step Verification on your Google account and create an **App Password** (`Google Account → Security → 2-Step Verification → App passwords`).
2. Add these variables to `server/.env`:
   - `SMTP_HOST=smtp.gmail.com`
   - `SMTP_PORT=465`
   - `SMTP_SECURE=true`
   - `SMTP_USER=your-email@gmail.com`
   - `SMTP_PASS=your-16-char-app-password`
   - Optional: `EMAIL_FROM=Aarogyan <your-email@gmail.com>` (defaults to `Aarogyan <SMTP_USER>` if left blank).

### Option B: Resend Setup & Sender-Domain Verification

1. **Create a Resend account** at https://resend.com and generate a server API key with **Sending access** (never share this key in frontend `VITE_*` variables, client bundles, or git).
2. **Verify your sending domain** in the Resend dashboard under **Domains**:
   - Add your domain (for example, `mail.yourdomain.org`).
   - Add the required DNS records (`SPF`, `DKIM`, and `DMARC` as instructed by Resend) and wait for verification to turn **Verified**.
   - Use an address on that verified domain for `EMAIL_FROM`, such as `Aarogyan <noreply@mail.yourdomain.org>`.
3. **(Optional) Configure delivery webhooks** in Resend:
   - Point a webhook endpoint to `https://<your-api-host>/api/webhooks/resend`.
   - Subscribe to `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, and `email.failed`.
   - Copy the Svix signing secret (`whsec_...`) into `RESEND_WEBHOOK_SECRET`.
   - Without a webhook secret, Aarogyan records provider acceptance (`PROVIDER_ACCEPTED`) when Resend accepts the API request, while confirmed delivery (`DELIVERED`) requires signed webhook events.

---

## 2. Server-Only Environment Variables

Configure these in `server/.env` (see `.env.example` and `server/.env.example`). Never prefix these with `VITE_`.

| Variable | Required for real email | Default (dev) | Purpose |
|---|---|---|---|
| `EMAIL_PROVIDER` | Optional | `auto` | `auto` (prefers SMTP if configured, else Resend), `smtp`, `resend`, or `local_preview`. |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | For SMTP | *(empty)* / `465` / `true` | SMTP server host, port, and TLS flag (`smtp.gmail.com`, `465`, `true`). |
| `SMTP_USER` / `SMTP_PASS` | For SMTP | *(empty)* | Server-only SMTP username and App Password used by `server/src/email/smtpProvider.js`. |
| `RESEND_API_KEY` | For Resend | *(empty)* | Server-only Resend bearer token used exclusively by `server/src/email/resendProvider.js`. |
| `EMAIL_FROM` | For Resend (optional for SMTP) | *(empty)* | Sender address, e.g. `Aarogyan <noreply@mail.yourdomain.org>`. |
| `PUBLIC_APP_URL` | Yes in prod | `http://localhost:5174` | Public HTTPS URL of the Patient Wallet included in activation emails. |
| `RESEND_WEBHOOK_SECRET` | Optional | *(empty)* | Svix signing secret (`whsec_...`) used to verify Resend delivery webhooks at `POST /api/webhooks/resend`. |
| `ACTIVATION_TTL_HOURS` | Optional | `48` | Single-use activation code lifetime in hours (clamped between `1` and `168`). |
| `PASSWORD_RESET_TTL_MINUTES` | Optional | `15` | Single-use password reset token lifetime in minutes (clamped between `5` and `60`). |

---

## 3. Local Email Preview Behavior (Development)

- When `NODE_ENV !== 'production'` and either `RESEND_API_KEY` or `EMAIL_FROM` is missing:
  - Aarogyan automatically uses `server/src/email/localPreviewProvider.js`.
  - **No real email is sent.**
  - The Hospital Issuer UI displays a clearly labeled **LOCAL EMAIL PREVIEW — NO REAL EMAIL SENT** banner and preview card with the masked recipient, subject, opaque Account ID, and one-time activation code so developers can test the full patient activation flow locally.
  - Plaintext activation codes are **never** persisted to SQLite or written to server logs.
- When `NODE_ENV === 'production'` and `RESEND_API_KEY` or `EMAIL_FROM` is missing:
  - Dispatch fails explicitly (`email_status = 'FAILED'`, `email_delivery_status = 'NOT_CONFIGURED'`), and no preview or plaintext activation code is returned.

---

## 4. End-to-End Patient Onboarding & Claiming Flow

1. **Cohort search & verified email gate (Hospital Portal):**
   - Hospital staff search synthetic patient records (`POST /api/hospital/cohort/search`).
   - Candidates missing clinical values, missing an email, or marked unverified (`emailVerified !== true`) in the source adapter are blocked with an explicit reason; valid candidates in the same batch still succeed.
2. **Invitation dispatch (`POST /api/hospital/cohort/:batch/issue`):**
   - Creates/reuses an opaque `patient_accounts` record (`recipient` is an HMAC of `org:sourceId`) and an `invitations` record.
   - Generates a CSPRNG activation code (`18` random bytes, `base64url`), binds its HMAC-SHA256 hash to `(orgId, accountId, invitationId)`, sets a `48`-hour `activation_expires_at` (and `7`-day invitation expiry), and sends a neutral email (`"Your Aarogyan account invitation is ready."`) containing **only** the Account ID, one-time code, expiry, and Patient Wallet URL.
   - No patient name, MRN, diagnosis, lab values, trial eligibility, reusable password, local wallet PIN, or Verifiable Credential is ever emailed.
3. **First-time activation & password creation (Patient Wallet):**
   - Patient opens the logged-out **Activate invitation** tab, enters their `Account ID` and `One-time activation code`, and chooses + confirms their own `12–72` character account password (`POST /api/patient/activate`).
   - Inside an atomic database transaction (`atomic()`), the server verifies the bound code hash with `timingSafeEqual`, rejects expired/consumed codes, stores the bcrypt password hash, marks the account activated (`email_status = 'ACTIVATED'`), and consumes/clears `activation_hash`.
   - The UI immediately clears the activation code and password fields and switches to **Sign in** so the patient signs in with their new password.
4. **Credential issuance & authenticated claiming:**
   - Patient signs in (`POST /api/patient/login`), accepts the invitation (`PENDING` → `ACCEPTED`), and waits for hospital staff to click **Issue accepted / retry failed** (`ACCEPTED` → `ISSUED`).
   - Hospital staff issue the signed Schema v2 credential, sealed for the authenticated patient session (`AES-256-GCM` server delivery box).
   - Patient clicks **Claim to Wallet**, sets a separate **local device wallet PIN** (`6+` chars, not `1234`), verifies the hospital signature and Trust Registry status (`/api/credentials/:id/status`), encrypts the credential locally in `localStorage` (`AES-256-GCM` via PBKDF2), and acknowledges receipt (`ISSUED` → `CLAIMED`).
   - Manual QR / transfer-code claiming remains available only as a secondary fallback.

---

## 5. Activation-Code Security, Expiry & Resend

- **CSPRNG + Binding:** Activation codes are generated with `crypto.randomBytes(18).toString('base64url')` and stored solely as an HMAC-SHA256 digest bound to `orgId:accountId:invitationId`.
- **Single-use & atomic:** Replaying a consumed code or submitting concurrent activation requests fails cleanly inside SQLite transactions.
- **Rate limiting:** `POST /api/patient/activate` is rate-limited per IP and per Account ID (`8` attempts / `5` minutes); `POST /api/hospital/invitations/:id/resend` enforces a `30`-second per-invitation cooldown and `5` resends/hour cap.
- **Safe resend (`POST /api/hospital/invitations/:id/resend`):** Scoped to the hospital's own `organizationId`. Generates a new code, overwrites `activation_hash` (immediately invalidating the old code), refreshes `activation_expires_at`, and reuses the existing account without creating duplicate patient accounts or clinical credentials. Resend is blocked once the patient account is activated or if the source email is missing/unverified.
- **Provider adapter:** Email sending is abstracted behind `server/src/email/index.js` (`sendInvitation`, `isConfigured`, `verifyWebhook`), making it straightforward to substitute another transactional provider later.
