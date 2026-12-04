import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5172,
    allowedHosts: true,
  },
  plugins: [
    {
      name: 'inject-portal-urls',
      transformIndexHtml(html) {
        const portals = {
          ...(process.env.VITE_PORTAL_RESEARCHER ? { researcher: process.env.VITE_PORTAL_RESEARCHER } : {}),
          ...(process.env.VITE_PORTAL_WALLET ? { wallet: process.env.VITE_PORTAL_WALLET } : {}),
          ...(process.env.VITE_PORTAL_HOSPITAL ? { hospital: process.env.VITE_PORTAL_HOSPITAL } : {}),
          ...(process.env.VITE_PORTAL_ADMIN ? { admin: process.env.VITE_PORTAL_ADMIN } : {}),
        };
        if (Object.keys(portals).length === 0) return html;
        const snippet = `<script>window.AAROGYAN_PORTALS=Object.assign({},window.AAROGYAN_PORTALS||{},${JSON.stringify(portals)});</script>`;
        return html.replace('<!-- Configurable Portal URLs', `${snippet}\n  <!-- Configurable Portal URLs`);
      },
    },
  ],
});
