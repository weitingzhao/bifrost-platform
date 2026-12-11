import path from 'node:path'
import { defineConfig } from 'vite'

// The hourly check of the widgets against their sources (scripts/lobby-check.ts), as one file beside the page:
// dist-lobby/lobby-check.mjs. `npm run build:lobby` makes it after the page. It runs on node 18, with nothing installed.
// The Console's build makes it too, until the CronJob lobby-check fetches it from the Lobby (approval #938).
export default defineConfig({
  resolve: { alias: [{ find: '@', replacement: path.resolve(__dirname, './src') }] },
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: 'scripts/lobby-check.ts', outDir: 'dist-lobby', emptyOutDir: false, target: 'node18', minify: true,
    rollupOptions: { output: { entryFileNames: 'lobby-check.mjs', format: 'es', inlineDynamicImports: true } },
  },
})
