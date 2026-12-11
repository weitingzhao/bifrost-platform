import { readFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig, mergeConfig, type Plugin } from 'vite'
import { prodRead } from './devProdRead'
import folder from './vite.config'

/** What the Lobby keeps itself (bifrost-sdk/serve): from one that runs here (LOBBY_TARGET), or the one at PROD, read alone. */
const own = process.env.LOBBY_TARGET ?? process.env.PROD_READ_TARGET ?? 'https://ops.bifrost.lan'
const prod = !process.env.LOBBY_TARGET
const platform = prodRead(process.env)

/** /lobby/widgets.json and /lobby/embed.js, which the Lobby's build makes files of. */
const besides = (): Plugin => ({
  name: 'besides',
  configureServer: server => {
    if (prod) server.middlewares.use('/own', (req, res, next) => { if (req.method === 'GET') return next(); res.statusCode = 405; res.end('{"error":"the Lobby at PROD is only read from here"}') })
    server.middlewares.use('/lobby/embed.js', (_, res) => { res.setHeader('Content-Type', 'text/javascript'); res.end(readFileSync(path.resolve(__dirname, 'node_modules/bifrost-sdk/sdk/embed.js'))) })
    server.middlewares.use('/lobby/widgets.json', (_, res) => void server.ssrLoadModule('/src/pages/brief/told.ts').then(m => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(m.default)) }))
  },
})

// The Lobby as it is worked on (npm run dev): at /lobby/, as where it runs, on the platform's readings at PROD.
export default defineConfig(mergeConfig(folder, {
  base: '/lobby/',
  plugins: [platform.plugin, besides()],
  server: {
    host: process.env.LOBBY_HOST ?? '127.0.0.1', port: Number(process.env.LOBBY_PORT ?? 5190), strictPort: true,
    fs: { allow: [path.resolve(__dirname, '..'), path.resolve(__dirname, '../../bifrost-ui')] },
    proxy: { ...platform.proxy, '^/(?:lobby/)?own(?:/|$)': { target: own, changeOrigin: true, secure: true, rewrite: (at: string) => at.replace(/^\/(?:lobby\/)?/, '/lobby/') } },
  },
}))
