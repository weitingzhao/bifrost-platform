import { appendFileSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Plugin, ProxyOptions } from 'vite'

/*
 * The Lobby as it is worked on, with the platform's real readings: `npm run dev:prod-read`. /api, /engine and /health
 * are PROD's, read alone: another method than GET or HEAD is answered 405 here and goes nowhere.
 *   PROD_READ_TARGET      where PROD is (https://ops.bifrost.lan)
 *   PROD_READ_TOKEN_FILE  the file of a viewer's token, outside every repository; left out, the page's own sign-in is used
 * Or with readings that are saved, and nobody signed in:
 *   PROD_READ_SNAPSHOT    the folder save_engine_reads filled; what it lacks is answered 404 and listed in its missing.txt
 *   PROD_READ_ENGINE      a UI engine that runs here and reads that folder through this server
 */
const PREFIXES = ['/api', '/engine', '/health']
const reads = (method: string | undefined) => ['GET', 'HEAD'].includes((method ?? 'GET').toUpperCase())
const proxied = (url: string) => PREFIXES.some(p => url === p || url.startsWith(`${p}/`) || url.startsWith(`${p}?`))

/** A read's address with every time in its query left out: a page computes those on each load. */
function timeless(url: string): string {
  const [at, q = ''] = url.split('?'), kept = new URLSearchParams(q)
  for (const [k, v] of [...kept]) if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(v)) kept.delete(k)
  return `${at}?${kept}`
}
/** A reading that is saved (index.json: each address, its file and what status it had); null: it is not. */
function saved(dir: string, url: string): { status: number; body: string } | null {
  try {
    const all = (JSON.parse(readFileSync(path.join(dir, 'index.json'), 'utf8')) as { reads?: Record<string, { file: string; status: number }> }).reads ?? {}
    const hit = all[url] ?? Object.entries(all).find(([k]) => timeless(k) === timeless(url))?.[1]
    return hit && /^[0-9a-f]{24}\.json$/.test(hit.file) ? { status: hit.status, body: readFileSync(path.join(dir, hit.file), 'utf8') } : null
  } catch { return null }
}
function lacking(dir: string, url: string): void {
  const f = path.join(dir, 'missing.txt')
  let had = ''
  try { had = readFileSync(f, 'utf8') } catch { /* none yet */ }
  if (!had.split('\n').includes(url)) appendFileSync(f, `${url}\n`)
}

/** What the dev server takes of it: where the readings are, and what keeps them read alone. */
export function prodRead(env: Record<string, string | undefined>): { proxy: Record<string, ProxyOptions>; plugin: Plugin } {
  const dir = env.PROD_READ_SNAPSHOT, engine = env.PROD_READ_ENGINE, target = env.PROD_READ_TARGET ?? 'https://ops.bifrost.lan'
  if (dir && !engine) throw new Error('PROD_READ_SNAPSHOT needs PROD_READ_ENGINE: the UI engine here that reads the folder through this server')
  let token = ''
  try { token = env.PROD_READ_TOKEN_FILE ? readFileSync(env.PROD_READ_TOKEN_FILE, 'utf8').trim() : '' } catch { /* the page's own sign-in */ }
  const there = (): ProxyOptions => ({
    target, changeOrigin: true, secure: true,
    configure: proxy => proxy.on('proxyReq', req => { if (token) { req.removeHeader('authorization'); req.removeHeader('cookie'); req.setHeader('authorization', `Bearer ${token}`) } }),
  })
  const plugin: Plugin = {
    name: 'prod-read',
    // Readings that are saved need nobody signed in: the page says Local in place of asking (TopBar).
    ...(dir ? { transformIndexHtml: (html: string) => html.replace('<html', '<html data-local-sample') } : {}),
    configureServer: server => {
      server.middlewares.use((req, res, next) => {
        // The page asks under its own path (src/api/serverContact.ts).
        if (req.url && /^\/lobby\/(?:api|engine|health)(?:\/|\?|$)/.test(req.url)) req.url = req.url.slice('/lobby'.length)
        const url = req.url ?? '', say = (status: number, body: string) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(body) }
        if (!proxied(url)) return next()
        if (!reads(req.method)) return say(405, '{"error":"PROD is only read from here"}')
        if (!dir || !url.startsWith('/api/')) return next()
        const hit = saved(dir, url)
        if (hit) return say(hit.status, hit.body)
        lacking(dir, url)
        say(404, JSON.stringify({ error: `not saved: ${url}; it is listed in ${dir}/missing.txt` }))
      })
    },
  }
  const near = { target: engine, changeOrigin: true }
  return { proxy: dir ? { '/engine': near, '/health': near } : Object.fromEntries(PREFIXES.map(p => [p, there()])), plugin }
}
