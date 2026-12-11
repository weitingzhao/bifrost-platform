import { readFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, mergeConfig, type Plugin } from 'vite'
import page from './vite.config'

/** What the Lobby keeps itself (bifrost-sdk/serve): from one that runs here (LOBBY_TARGET), or the one at PROD, read alone. */
const own = process.env.LOBBY_TARGET ?? process.env.PROD_READ_TARGET ?? 'https://ops.bifrost.lan'
const prod = !process.env.LOBBY_TARGET

/** /lobby/widgets.json and /lobby/embed.js, which the Lobby's build makes files of. */
const besides = (): Plugin => ({
  name: 'besides',
  configureServer: server => {
    if (prod) server.middlewares.use('/own', (req, res, next) => { if (req.method === 'GET') return next(); res.statusCode = 405; res.end('{"error":"the Lobby at PROD is only read from here"}') })
    server.middlewares.use('/lobby/embed.js', (_, res) => { res.setHeader('Content-Type', 'text/javascript'); res.end(readFileSync(path.resolve(__dirname, 'node_modules/bifrost-sdk/sdk/embed.js'))) })
    server.middlewares.use('/lobby/widgets.json', (_, res) => void server.ssrLoadModule('/src/pages/brief/told.ts').then(m => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(m.default)) }))
  },
})

// One dev server for the two applications: the Console at /, the Lobby at /lobby/, as one host serves them.
export default defineConfig(mergeConfig(page, {
  plugins: [besides()],
  server: { proxy: { '^/(?:lobby/)?own(?:/|$)': { target: own, changeOrigin: true, secure: true, rewrite: at => at.replace(/^\/(?:lobby\/)?/, '/lobby/') } } },
}))
