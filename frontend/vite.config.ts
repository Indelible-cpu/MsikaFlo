import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { fcmDevPlugin } from './vite-fcm-plugin.js';

const APP_BUILD_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function versionManifestPlugin(buildId: string): Plugin {
  return {
    name: 'msikaflo-version-manifest',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({
          version: process.env.VITE_APP_VERSION || '3.1.0',
          buildId,
          builtAt: new Date().toISOString(),
        }),
      });
    },
  };
}

export default defineConfig({
  define: {
    'import.meta.env.VITE_BUILD_ID': JSON.stringify(APP_BUILD_ID),
  },
  plugins: [
    react(),
    tailwindcss(),
    fcmDevPlugin(),
    versionManifestPlugin(APP_BUILD_ID),
    VitePWA({
      registerType: 'prompt',
      workbox: {
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,jpg,jpeg,webp}'],
        // Exclude version manifest and heavy optional AI/OCR bundles (~2+ MB) from blocking
        // background SW install on slow 2G/3G mobile connections; they cache lazily on demand.
        globIgnores: [
          '**/firebase-messaging-sw.js',
          '**/version.json',
          '**/chunk-tfjs-*',
          '**/chunk-mobilenet-*',
          '**/chunk-tesseract-*',
        ],
        navigateFallbackDenylist: [/^\/version\.json$/],
        maximumFileSizeToCacheInBytes: 5000000, // 5 MB — covers Firebase SDK
        runtimeCaching: [
          {
            urlPattern: /\/version\.json(?:\?.*)?$/i,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /\/assets\/chunk-(?:tfjs|mobilenet|tesseract)-.*\.js$/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'msikaflo-optional-ai-chunks',
              expiration: { maxEntries: 30, maxAgeSeconds: 30 * 24 * 60 * 60 },
            },
          },
          {
            urlPattern: /^https:\/\/firebasestorage\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'firebase-storage-images',
              expiration: { maxEntries: 200, maxAgeSeconds: 7 * 24 * 60 * 60 },
            },
          },
        ],
      },
      manifest: {
        name: 'MsikaFlo',
        short_name: 'MsikaFlo',
        description: 'MsikaFlo Custom ERP System',
        theme_color: '#004bb4',
        background_color: '#ffffff',
        display: 'standalone',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ]
      }
    })
  ],
  esbuild: {
    drop: ['debugger'],
    pure: ['console.log', 'console.debug', 'console.info'],
  },
  build: {
    // Target modern browsers — smaller output, no legacy polyfills needed
    target: 'es2020',
    // Raise warning threshold — large lazy-loaded chunks (TF.js, Firebase) are
    // only downloaded on demand and cached by the PWA service worker.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          // ── TF.js & MobileNet (lazy, only used by Product Finder AI) ──────────
          if (id.includes('@tensorflow-models/mobilenet') || id.includes('node_modules/mobilenet')) {
            return 'chunk-mobilenet';
          }
          if (id.includes('@tensorflow/tfjs-core') || id.includes('tfjs-core')) {
            return 'chunk-tfjs-core';
          }
          if (id.includes('@tensorflow/tfjs-backend')) {
            return 'chunk-tfjs-backend';
          }
          if (id.includes('@tensorflow/tfjs-converter') || id.includes('tfjs-converter')) {
            return 'chunk-tfjs-converter';
          }
          if (id.includes('@tensorflow/tfjs-layers') || id.includes('tfjs-layers')) {
            return 'chunk-tfjs-layers';
          }
          if (id.includes('@tensorflow')) {
            return 'chunk-tfjs-misc';
          }

          // ── Firebase — all core packages in one chunk to avoid circular refs ──
          if (
            id.includes('@firebase/auth') || id.includes('firebase/auth') ||
            id.includes('@firebase/storage') || id.includes('firebase/storage') ||
            id.includes('@firebase/messaging') || id.includes('firebase/messaging') ||
            id.includes('@firebase/firestore') || id.includes('firebase/firestore') ||
            id.includes('@firebase/app') || id.includes('firebase/app') ||
            id.includes('@firebase/component') ||
            id.includes('@firebase/util') ||
            id.includes('@firebase/logger') ||
            id.includes('@firebase/installations') ||
            id.includes('@firebase/analytics') ||
            id.includes('@firebase/performance') ||
            id.includes('@firebase/remote-config') ||
            id.includes('@firebase/database') ||
            id.includes('@firebase/functions') ||
            id.includes('node_modules/firebase') ||
            id.includes('@firebase')
          ) {
            return 'chunk-firebase';
          }

          // ── UI & charting ─────────────────────────────────────────────────────
          if (
            id.includes('node_modules/recharts') ||
            id.includes('node_modules/d3-') ||
            id.includes('node_modules/victory-vendor')
          ) {
            return 'chunk-recharts';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'chunk-icons';
          }

          // ── React core ────────────────────────────────────────────────────────
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules/react-router')
          ) {
            return 'chunk-react';
          }

          // ── State & utilities ─────────────────────────────────────────────────
          if (id.includes('node_modules/zustand') || id.includes('node_modules/idb')) {
            return 'chunk-state';
          }
          if (id.includes('node_modules/tesseract')) {
            return 'chunk-tesseract';
          }
        }
      }
    }
  }
});
