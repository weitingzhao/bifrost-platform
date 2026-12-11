import path from 'node:path'
import { createServer, defineConfig, type Plugin } from 'vite'

/** Beside it widgets.json: the widgets plugged in, as an agent is told of them (src/pages/brief/told.ts). */
const told = (): Plugin => ({
  name: 'told',
  async generateBundle() {
    const server = await createServer({ configFile: false, root: __dirname, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true }, resolve: { alias: [{ find: '@', replacement: path.resolve(__dirname, './src') }] } })
    try { this.emitFile({ type: 'asset', fileName: 'widgets.json', source: JSON.stringify((await server.ssrLoadModule('/src/pages/brief/told.ts')).default) }) } finally { await server.close() }
  },
})

// The hourly check of the widgets against their sources (scripts/lobby-check.ts), as one file beside the page:
// dist-lobby/public/lobby-check.mjs. `npm run build:lobby` makes it after the page. It runs on node 18, with nothing installed.
// The CronJob lobby-check fetches it from the Lobby that runs.
export default defineConfig({
  resolve: { alias: [{ find: '@', replacement: path.resolve(__dirname, './src') }] },
  publicDir: false,
  plugins: [told()],
  ssr: { noExternal: true },
  build: {
    ssr: 'scripts/lobby-check.ts', outDir: 'dist-lobby/public', emptyOutDir: false, target: 'node18', minify: true,
    rollupOptions: { output: { entryFileNames: 'lobby-check.mjs', format: 'es', inlineDynamicImports: true } },
  },
})
