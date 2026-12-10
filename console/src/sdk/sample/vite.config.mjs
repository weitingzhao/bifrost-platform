import { text } from 'node:stream/consumers'
import { defineConfig } from 'vite'
import { keepInFiles } from '../agents/keepFile.mjs'

/* The harbour itself: it answers what it is asked, and keeps what calls did to its widgets, where its agents keep it. */
const keep = keepInFiles('harbour')
const system = () => ({
  name: 'harbour',
  configureServer: server => {
    server.middlewares.use('/api', async (req, res) => {
      const say = (code, body) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)) }
      const path = (req.url ?? '').split('?')[0]
      try {
        if (path === '/changes' && req.method === 'POST') {
          if (req.headers['content-type'] !== 'application/json') return say(415, { error: 'say it in JSON' })
          await keep.add({ ...JSON.parse(await text(req)), at: new Date().toISOString(), by: 'you' })
        }
        if (path === '/changes') return say(200, await keep.all())
        // The list the sessions' skill and hook read.
        if (path === '/told') return say(200, (await (await server.ssrLoadModule('/system.ts')).default.list()).map(w => w.id))
        const { asked } = await server.ssrLoadModule('/numbers.ts')
        say(200, asked(path.slice(1), Date.now()))
      } catch (e) { say(503, { error: e instanceof Error ? e.message : String(e) }) }
    })
  },
})

export default defineConfig({
  plugins: [system()],
  esbuild: { jsx: 'automatic' },
  // The engine is the folder this one is in, and what it stands on is installed here.
  resolve: { dedupe: ['react', 'react-dom', 'lucide-react'] },
  server: { host: '127.0.0.1', port: 5300, fs: { allow: ['..'] } },
})
