import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { createServer, defineConfig, type Plugin } from 'vite'
import { prodRead } from './devProdRead'

const uiRoot = path.resolve(__dirname, '../../bifrost-ui')
// Default loopback-only. run_platform.py sets PLATFORM_CONSOLE_HOST=0.0.0.0 for LAN.
const consoleHost = (process.env.PLATFORM_CONSOLE_HOST || '127.0.0.1').trim() || '127.0.0.1'
const consolePort = Number(process.env.PLATFORM_CONSOLE_PORT || 5180)
const apiTarget = (process.env.PLATFORM_API_TARGET || 'http://127.0.0.1:8780').trim()
// PROD read mode (devProdRead.ts): /api, /engine and /health go to PROD, reads only.
const prod = prodRead(process.env, undefined, { units: path.resolve(__dirname, '../bifrost.units.yaml'), ui: uiRoot })

/** /widgets.json: the widgets plugged in as an agent is told of them (src/pages/brief/told.ts). */
export const widgetsList = (): Plugin => ({
  name: 'widgets-list',
  configureServer: server => { for (const at of ['/widgets.json', '/lobby/widgets.json']) server.middlewares.use(at, (_, res) => void server.ssrLoadModule('/src/pages/brief/told.ts').then(m => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(m.default)) })) },
  async generateBundle() {
    const server = await createServer({ configFile: false, root: __dirname, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true }, resolve: { alias: [{ find: '@', replacement: path.resolve(__dirname, './src') }] } })
    try { this.emitFile({ type: 'asset', fileName: 'widgets.json', source: JSON.stringify((await server.ssrLoadModule('/src/pages/brief/told.ts')).default) }) } finally { await server.close() }
  },
})

export default defineConfig({
  plugins: [react(), tailwindcss(), widgetsList(), ...(prod ? [prod.plugin] : [])],
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(__dirname, './src') },
      // More specific path must come before `@bifrost/ui` (prefix would swallow `/styles`).
      // Opt-in style sheets: plain CSS side-effect imports, before the bare styles entry that would swallow them.
      { find: '@bifrost/ui/styles/ops-look', replacement: path.join(uiRoot, 'dist/styles/ops-look.css') },
      { find: '@bifrost/ui/styles/layout', replacement: path.join(uiRoot, 'dist/styles/layout.css') },
      { find: '@bifrost/ui/styles/frame', replacement: path.join(uiRoot, 'dist/styles/frame.css') },
      {
        find: '@bifrost/ui/styles',
        replacement: path.join(uiRoot, 'dist/styles/bifrost-ui.css'),
      },
      // The City world (2026-11-20, moved into @bifrost/ui): its entry and its modules, before the bare name.
      { find: /^@bifrost\/ui\/city$/, replacement: path.join(uiRoot, 'dist/city/index.js') },
      { find: /^@bifrost\/ui\/city\/(.*)$/, replacement: path.join(uiRoot, 'dist/city/$1') },
      { find: '@bifrost/ui/communication', replacement: path.join(uiRoot, 'dist/communication/index.js') },
      // The frame parts not re-exported at the root (StatusList, 0.93.0).
      { find: /^@bifrost\/ui\/frame$/, replacement: path.join(uiRoot, 'dist/frame/index.js') },
      { find: '@bifrost/ui', replacement: path.join(uiRoot, 'dist/index.js') },
    ],
  },
  // Retired City benches are not application entrypoints; do not eagerly scan them.
  optimizeDeps: { entries: ['index.html', 'communication-preview.html', 'observation-preview.html', 'audit-preview.html'] },
  server: {
    // Bind IPv4 explicitly — bare host can prefer [::1] and break IPv4 clients.
    host: consoleHost,
    port: consolePort,
    strictPort: true,
    fs: {
      allow: [path.resolve(__dirname, '..'), uiRoot],
    },
    proxy: prod?.proxy ?? {
      // Local owner-exec, when one is running (OWNER_EXEC_TARGET=http://127.0.0.1:8787). Listed first: it is the longer prefix.
      ...(process.env.OWNER_EXEC_TARGET ? { '/api/owner-exec': { target: process.env.OWNER_EXEC_TARGET, changeOrigin: true } } : {}),
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        ws: true,
      },
      // The engine backend, when one is running locally (ENGINE_TARGET=http://127.0.0.1:8790); in a cluster it is served at /engine.
      ...(process.env.ENGINE_TARGET ? { '/engine': { target: process.env.ENGINE_TARGET, changeOrigin: true } } : {}),
      '/health': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
})
