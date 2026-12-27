import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // autoUpdate: a visitor on an old cached bundle gets the new service
      // worker + assets silently in the background and it takes over on
      // next navigation — no "new version available" prompt to build, which
      // matters here since this app deploys often (auto-commit workflow).
      registerType: 'autoUpdate',
      includeAssets: ['favicon.png', 'pwa/apple-touch-icon.png'],
      manifest: {
        name: 'Comonn International Courier',
        short_name: 'Comonn',
        description: 'Book, track and manage international courier shipments with Comonn.',
        theme_color: '#0E1B3D',
        background_color: '#F7F5F0',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Without these two, a newly-activated service worker sits in
        // "waiting" until every open tab is closed — registerType:
        // 'autoUpdate' alone only skips the "new version available" prompt,
        // it doesn't make the new SW actually take over. That's why a push
        // could take several manual refreshes before it showed up: each
        // refresh was still being served by the OLD SW until the browser's
        // own lifecycle finally let the new one activate. skipWaiting lets
        // the new SW activate immediately instead of waiting for old
        // clients to disconnect; clientsClaim lets it then take control of
        // already-open tabs right away instead of only on their next load.
        skipWaiting: true,
        clientsClaim: true,
        // Orders/tracking/pricing data must never be served stale from cache
        // — only the app shell (JS/CSS/images) is precached. API calls and
        // the Razorpay checkout script always hit the network directly.
        // Static files with a real extension (PDFs, images, etc. served
        // from /public) must also be denylisted — without this, Workbox
        // treats a direct navigation to e.g. /terms-and-conditions.pdf as
        // an SPA deep link and serves the cached index.html instead of the
        // actual file, which the React Router then 404s on (discovered via
        // the footer's Terms & Conditions / Transit Warranty links).
        navigateFallbackDenylist: [/^\/api\//, /\.[a-zA-Z0-9]+$/],
        // BarcodeCameraScanner is only ever loaded via React.lazy() inside
        // the admin Batch Scan / Print Label panels, but generateSW's
        // default precache glob grabs every build output file regardless
        // of whether the app actually loads it eagerly — so without this,
        // every visitor (including ones who never touch an admin barcode
        // feature) downloads and caches this ~455KB chunk on first visit,
        // and re-downloads it again on every deploy that changes any file's
        // hash (this repo deploys often). Excluding it here just means it's
        // fetched normally over the network the one time an admin actually
        // opens that feature, same as any other lazy chunk without a SW.
        globIgnores: ['**/BarcodeCameraScanner-*.js'],
        runtimeCaching: [
          {
            urlPattern: /^\/api\//,
            handler: 'NetworkOnly',
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Splits third-party deps into their own chunk, separate from app
        // code — this repo auto-deploys on every single Edit/Write save
        // (see CLAUDE.md), so without this, a visitor's browser re-downloads
        // react/react-dom/react-router-dom/axios/@sentry from scratch after
        // every deploy just because the app-code chunk's hash changed too.
        // With vendor split out, only the (much smaller) app chunk needs
        // re-fetching on most deploys, and the vendor chunk stays cached.
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom', 'axios', '@sentry/react'],
        },
      },
    },
  },
});
