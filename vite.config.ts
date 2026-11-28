import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'
import { CSP, apiMiddleware } from './server/src/node.ts'

/**
 * Mounts TITAN's local API (server/) on the Vite dev and preview servers, so
 * `npm run dev` and `npm run preview` work from a fresh clone with no other
 * process, account or configuration.
 */
function titanApi(): Plugin {
  return {
    name: 'titan-local-api',
    configureServer(server) {
      server.middlewares.use(apiMiddleware())
    },
    configurePreviewServer(server) {
      server.middlewares.use(apiMiddleware())
    },
  }
}

export default defineConfig({
  plugins: [
    titanApi(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'TITAN Ops Monitor',
        short_name: 'TITAN',
        description: 'Operational awareness for Tampa Bay from public NOAA data.',
        theme_color: '#0b1220',
        background_color: '#0b1220',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        // PNG icons rendered from the SVG sources by scripts/icons/render.mjs.
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      // Manifest icons are fetched by the browser when installing; they need not be precached for offline use.
      includeManifestIcons: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        // The interactive map library (about 1.1 MB, plus its worker) is not precached at install. It is cached
        // the first time the interactive map is used. Offline before that, the compatibility map is shown instead.
        globIgnores: ['**/MapView-*.js', '**/MapView-*.css'],
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/assets\/(MapView|maplibre-gl-worker)-[\w-]+\.(js|mjs|css)$/.test(url.pathname),
            // File names carry a content hash, so a cached copy is never out of date.
            handler: 'CacheFirst',
            options: { cacheName: 'titan-map-library', expiration: { maxEntries: 8 } },
          },
        ],
        // Feed data is never served from the service worker: offline means no data, not old data shown as new.
        navigateFallbackDenylist: [/^\/api\//],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src'), '@shared': path.resolve(__dirname, 'shared') },
  },
  // Loopback only. Pass --host explicitly to expose the dev server on a network.
  server: { host: '127.0.0.1', port: 5173 },
  // The preview serves the production build, so it gets the same Content Security Policy as `npm start`.
  // The dev server has none: React Refresh injects inline scripts and HMR needs a websocket.
  preview: { host: '127.0.0.1', port: 4173, headers: { 'Content-Security-Policy': CSP } },
  // MapLibre is a legitimately large, lazy-loaded chunk; raise the warning ceiling.
  build: { chunkSizeWarningLimit: 1200 },
})
