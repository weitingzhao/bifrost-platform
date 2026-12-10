import path from 'node:path'
import { createServer, defineConfig, mergeConfig, type Plugin } from 'vite'
import page from './vite.config'

/** widgets.json beside the page: the widgets plugged in as an agent is told of them (src/pages/brief/told.ts). */
const widgetsList = (): Plugin => ({
  name: 'widgets-list',
  async generateBundle() {
    const server = await createServer({ configFile: false, root: __dirname, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true }, resolve: { alias: [{ find: '@', replacement: path.resolve(__dirname, './src') }] } })
    try { this.emitFile({ type: 'asset', fileName: 'widgets.json', source: JSON.stringify((await server.ssrLoadModule('/src/pages/brief/told.ts')).default) }) } finally { await server.close() }
  },
})

// The Lobby, built as an application of its own (src/lobby): served at /lobby/ from dist-lobby, by its own image
// (lobby/Dockerfile).
export default defineConfig(mergeConfig(page, {
  base: '/lobby/',
  publicDir: path.resolve(__dirname, 'lobby/public'),
  plugins: [widgetsList()],
  build: { outDir: 'dist-lobby', emptyOutDir: true, rollupOptions: { input: path.resolve(__dirname, 'lobby/index.html') } },
}))
