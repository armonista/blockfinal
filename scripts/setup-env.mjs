import fs from 'node:fs';
import path from 'node:path';

const write = (p, c) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  if (!fs.existsSync(p)) fs.writeFileSync(p, c);
};

write(
  'server/.env',
  `PORT=4000
DEMO_MODE=false
RPC_URL=http://127.0.0.1:8545
RELAYER_PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
MATCH_REGISTRY_ADDRESS=
JWT_SECRET=aarogyan-dev-secret-change-this
EMAIL_PROVIDER=auto
SMTP_HOST=
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=
SMTP_PASS=
RESEND_API_KEY=
EMAIL_FROM=
PUBLIC_APP_URL=http://localhost:5174
RESEND_WEBHOOK_SECRET=
ACTIVATION_TTL_HOURS=48
PASSWORD_RESET_TTL_MINUTES=15
# Database is stored automatically inside server/data.
`
);

for (const app of ['researcher', 'hospital', 'admin']) {
  write(`apps/${app}/.env`, `VITE_API_URL=\n`);
}
write(
  'apps/patient/.env',
  `VITE_API_URL=
VITE_ZK_ENABLED=true
`
);
console.log('Environment files created where missing.');
console.log('Database: server/data/aarogyan.sqlite (inside this project)');
