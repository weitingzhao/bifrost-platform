import { readFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, mergeConfig, type Plugin } from 'vite'
import page from './vite.config'

/** /lobby/widgets.json and /lobby/embed.js, which the Lobby's build makes files of. */
const besides = (): Plugin => ({
  name: 'besides',
  configureServer: server => {
    server.middlewares.use('/lobby/embed.js', (_, res) => { res.setHeader('Content-Type', 'text/javascript'); res.end(readFileSync(path.resolve(__dirname, 'node_modules/bifrost-sdk/sdk/embed.js'))) })
    server.middlewares.use('/lobby/widgets.json', (_, res) => void server.ssrLoadModule('/src/pages/brief/told.ts').then(m => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(m.default)) }))
  },
})

// One dev server for the two applications: the Console at /, the Lobby at /lobby/, as one host serves them.
export default defineConfig(mergeConfig(page, { plugins: [besides()] }))
