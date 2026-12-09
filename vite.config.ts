import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const buildId =
    process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) ||
    env.VITE_APP_BUILD_ID ||
    `${env.VITE_APP_VERSION || '1.6.0'}-${Date.now().toString(36)}`;

  return {
    define: {
      __APP_BUILD_ID__: JSON.stringify(buildId),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'script',
        manifest: false,
        includeAssets: [
          'favicon.ico',
          'favicon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'maskable-icon-512x512.png',
          'icons/icon-192x192.png',
          'icons/icon-512x512.png',
          'icons/icon-maskable-192x192.png',
          'icons/icon-maskable-512x512.png',
          'icons/apple-touch-icon.png',
        ],
        devOptions: {
          enabled: false,
        },
        workbox: {
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: null,
          navigateFallbackDenylist: [/^\/api\//, /^\/__\//, /^\/firebase-messaging-sw\.js/],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          // Precache static hashed chunks and icons; do NOT precache index.html statically
          // so online users always fetch the newest HTML referencing the latest chunk hashes.
          globPatterns: ['**/*.{js,css,ico,png,svg,webmanifest}'],
          runtimeCaching: [
            {
              urlPattern: ({ request, url }) =>
                request.mode === 'navigate' &&
                url.origin === self.location.origin &&
                !url.pathname.startsWith('/api/'),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'lumiere-pages-cache',
                networkTimeoutSeconds: 3,
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
      }),
    ],
    resolve: {
      alias: [
        // Conta demonstração: as escritas do Firestore viram simulação (ver src/lib/firestoreDemoShim.ts).
        { find: /^firebase\/firestore$/, replacement: path.resolve(__dirname, './src/lib/firestoreDemoShim.ts') },
        { find: '@', replacement: path.resolve(__dirname, './src') },
      ],
    },
    // Em produção, tira console.log/info/debug (os logs de login mostravam UID e e-mail no navegador).
    // console.warn e console.error continuam.
    esbuild: mode === 'production' ? { pure: ['console.log', 'console.info', 'console.debug'] } : undefined,
    build: {
      outDir: 'dist',
      sourcemap: mode !== 'production',
      rollupOptions: {
        output: {
          // Função (e não objeto): com objeto, o Rollup punha helpers compartilhados dentro de
          // vendor-pdf/vendor-charts e a página inicial baixava os dois sem precisar.
          manualChunks(id: string) {
            // Helpers do Rollup (ex.: commonjsHelpers) vão junto do React, que a página inicial já baixa.
            if (id.startsWith('\0') && !id.includes('node_modules')) return 'vendor-react';
            if (!id.includes('node_modules')) return undefined;
            if (/node_modules\/(react|react-dom|react-is|react-router|react-router-dom|react-hook-form|@hookform|scheduler|use-sync-external-store)\//.test(id)) return 'vendor-react';
            if (/node_modules\/(firebase|@firebase)\//.test(id)) return 'vendor-firebase';
            if (/node_modules\/@google\/genai\//.test(id)) return 'vendor-ai';
            if (/node_modules\/(recharts|recharts-scale|d3-[a-z-]+|victory-vendor)\//.test(id)) return 'vendor-charts';
            if (/node_modules\/(jspdf|jspdf-autotable)\//.test(id)) return 'vendor-pdf';
            return undefined;
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: false,
      watch: null,
      proxy: {
        '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
          secure: false,
        },
      },
    },
  };
});
