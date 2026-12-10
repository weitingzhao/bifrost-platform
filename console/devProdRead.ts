/**
 * PROD read mode for the local Console (10-cockpit/I45): `npm run dev:prod-read` serves this checkout's Console with
 * /api, /engine and /health proxied to PROD, so a page change is seen against the real ledger and readings at 1280,
 * 768 and 390 before it lands. Read only by construction: a method other than GET or HEAD under those prefixes is
 * answered 405 here and never forwarded. The proxy signs every forwarded request as the viewer token whose file
 * PROD_READ_TOKEN_FILE names (a PROD token of role viewer, kept outside every repository), the page's own sign-in then
 * replaced; without the file the page's own sign-in goes through, and with none the ledger answers 401.
 *
 * Env: PROD_READ_TARGET (the PROD origin, e.g. https://ops.bifrost.lan), PROD_READ_TOKEN_FILE (optional),
 * LEDGER_SNAPSHOT_TARGET (optional: the ledger's two reads answered from a PROD snapshot server, no token; see snapshotUrl).
 *
 * Snapshot mode, the whole page with no token: PROD_READ_SNAPSHOT names a folder save_engine_reads filled and
 * PROD_READ_ENGINE a UI engine run locally (bifrost-engine: PLATFORM_API_URL=http://127.0.0.1:<this port> node
 * src/main.ts). /engine and /health go to that engine; every /api read, the engine's own included, is answered here
 * from the folder (savedRead), the ledger's lines from LEDGER_SNAPSHOT_TARGET when it is set, and a read the folder
 * lacks is answered 404 and listed in its missing.txt for save_engine_reads to fill.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin, ProxyOptions } from 'vite'

export const PROD_READ_PREFIXES = ['/api', '/engine', '/health'] as const
const READ_METHODS = new Set(['GET', 'HEAD'])

/** The bifrost-ui commit bifrost.units.yaml pins; null when the file names none. */
export function pinOf(unitsYaml: string): string | null {
  return /^\s*bifrost-ui:\s*\{\s*commit:\s*([0-9a-f]{7,40})/m.exec(unitsYaml)?.[1] ?? null
}

/** One line on whether the sibling bifrost-ui is the pinned commit (an older one draws the page wrong or not at all). */
export function pinLine(pin: string | null, head: string | null): string {
  if (!pin) return 'bifrost-ui pin: not found in bifrost.units.yaml'
  if (!head) return `bifrost-ui: no checkout read beside this one; clone it and check out ${pin.slice(0, 12)}, then npm ci && npm run build there`
  return head.startsWith(pin) || pin.startsWith(head) ? `bifrost-ui at the pin ${pin.slice(0, 12)}`
    : `bifrost-ui at ${head.slice(0, 12)}, the pin is ${pin.slice(0, 12)}: check out the pin and npm run build there, or the page may not match PROD`
}

/** Whether a request may pass in PROD read mode: anything outside the proxied prefixes, or a read. */
export function allowed(method: string | undefined, url: string | undefined): boolean {
  const u = url ?? ''
  if (!PROD_READ_PREFIXES.some(p => u === p || u.startsWith(`${p}/`) || u.startsWith(`${p}?`))) return true
  return READ_METHODS.has((method ?? 'GET').toUpperCase())
}

/** The viewer token from its file, trimmed; '' when no file is named or it cannot be read (never printed). */
export function tokenFrom(file: string | undefined, read: (f: string) => string = f => readFileSync(f, 'utf8')): string {
  if (!file) return ''
  try { return read(file).trim() } catch { return '' }
}

/** The ledger snapshot server's address for an engine ledger read (LEDGER_SNAPSHOT_TARGET, 5-approvals/I38's
 *  `ledgerdiff -serve`, which answers /api/v1/agentrt/ledger/lines and /lines/{line} from a PROD snapshot with no token):
 *  read=ledger-line → …/ledger/lines/<line>, read=ledger-lines → …/ledger/lines, the other query kept; null: another read. */
export function snapshotUrl(url: string | undefined, target: string): { read: string; url: string } | null {
  const u = new URL(url ?? '/', 'http://local')
  if (u.pathname !== '/engine/v1/agents') return null
  const read = u.searchParams.get('read')
  if (read !== 'ledger-line' && read !== 'ledger-lines') return null
  const q = new URLSearchParams(u.searchParams)
  q.delete('read')
  const line = q.get('line')
  q.delete('line')
  if (read === 'ledger-line' && !line) return null
  const path = read === 'ledger-line' ? `/api/v1/agentrt/ledger/lines/${encodeURIComponent(line!)}` : '/api/v1/agentrt/ledger/lines'
  const qs = q.toString()
  return { read, url: `${target.replace(/\/$/, '')}${path}${qs ? `?${qs}` : ''}` }
}

/** A read of a save_engine_reads folder (mcp/platform/src/engineReads.ts: index.json maps each path and query to its
 *  file and the status PROD gave): that status and body, or null when the folder does not hold it. */
export function savedRead(dir: string, url: string, read: (f: string) => string = f => readFileSync(f, 'utf8')): { status: number; body: string } | null {
  let index: { reads?: Record<string, { file: string; status: number }> }
  try { index = JSON.parse(read(path.join(dir, 'index.json'))) } catch { return null }
  // A read whose query carries a time the page computes on each load (artifacts?since=<now − 90 d>) matches the saved
  // one with its time-valued parameters left out on both sides.
  const hit = index.reads?.[url] ?? Object.entries(index.reads ?? {}).find(([k]) => timeless(k) === timeless(url))?.[1]
  if (!hit || !/^[0-9a-f]{24}\.json$/.test(hit.file)) return null
  try { return { status: hit.status, body: read(path.join(dir, hit.file)) } } catch { return null }
}

/** A read's path and query with every time-valued parameter (an ISO date or time) left out. */
export function timeless(url: string): string {
  const [p, q = ''] = url.split('?')
  const kept = new URLSearchParams(q)
  for (const [k, v] of [...kept.entries()]) if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(v)) kept.delete(k)
  const qs = kept.toString()
  return qs ? `${p}?${qs}` : p
}

/** Lists a read the folder lacked in its missing.txt, once, for save_engine_reads to fill. */
export function noteMissing(dir: string, url: string, read: (f: string) => string = f => readFileSync(f, 'utf8'), append: (f: string, s: string) => void = appendFileSync): void {
  const f = path.join(dir, 'missing.txt')
  let had = ''
  try { had = read(f) } catch { /* none yet */ }
  if (!had.split('\n').includes(url)) append(f, `${url}\n`)
}

/** The engine's envelope around a snapshot answer, as the Console reads any engine answer (api/engine.ts). */
export function envelopeOf(read: string, source: string, status: number, body: unknown, at = new Date().toISOString()) {
  const ok = status >= 200 && status < 300
  return {
    version: 1, model: `agents:${read}`, capturedAt: at, provenance: 'live',
    evidence: [{ source, receivedAt: at, status, outcome: ok ? 'ok' : 'error', ...(ok ? {} : { detail: `ledger snapshot answered HTTP ${status}` }) }],
    data: ok ? body : null, identity: { epoch: 'snapshot', role: 'viewer' },
  }
}

export type ProdRead = { target: string; signed: boolean; /** null: snapshot only, the usual local proxy stays. */ proxy: Record<string, ProxyOptions> | null; plugin: Plugin }

/** The proxy entries and the method guard for PROD read mode; null when PROD_READ_TARGET is not set. */
export function prodRead(env: Record<string, string | undefined>, read?: (f: string) => string, where?: { units: string; ui: string }): ProdRead | null {
  const target = env.PROD_READ_TARGET?.trim() ?? ''
  const snapshot = env.LEDGER_SNAPSHOT_TARGET?.trim() ?? ''
  const saved = env.PROD_READ_SNAPSHOT?.trim() ?? ''
  const engine = env.PROD_READ_ENGINE?.trim() ?? ''
  if (saved && !engine) throw new Error('PROD_READ_SNAPSHOT needs PROD_READ_ENGINE: the local UI engine that reads the folder through this server')
  if (!target && !snapshot && !saved) return null
  const token = tokenFrom(env.PROD_READ_TOKEN_FILE?.trim(), read)
  const entry = (): ProxyOptions => ({
    target, changeOrigin: true, secure: true,
    // With a viewer token every request is signed as it, the page's own sign-in dropped; without one the page's own
    // sign-in goes through as it is (a person signed in on this page reads as themself), still reads only.
    configure: proxy => proxy.on('proxyReq', proxyReq => {
      if (!token) return
      proxyReq.removeHeader('authorization')
      proxyReq.removeHeader('cookie')
      proxyReq.setHeader('authorization', `Bearer ${token}`)
    }),
  })
  const plugin: Plugin = {
    name: 'bifrost-prod-read',
    // Saved numbers need no sign-in: the page's account slot says Local instead of asking for one (TopBar).
    ...(saved ? { transformIndexHtml: (html: string) => html.replace('<html', '<html data-local-sample') } : {}),
    configureServer(server) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const url = req.url ?? ''
        const isApi = url.startsWith('/api/')
        if (saved && isApi) {
          if (!READ_METHODS.has((req.method ?? 'GET').toUpperCase())) { res.statusCode = 405; res.end(); return }
          const hit = savedRead(saved, url)
          if (hit) { res.statusCode = hit.status; res.setHeader('content-type', 'application/json'); res.end(hit.body); return }
          if (snapshot && url.startsWith('/api/v1/agentrt/ledger/lines')) {
            fetch(`${snapshot.replace(/\/$/, '')}${url}`).then(async r => { res.statusCode = r.status; res.setHeader('content-type', 'application/json'); res.end(await r.text()) })
              .catch(() => { res.statusCode = 502; res.end(JSON.stringify({ error: `ledger snapshot server ${snapshot} not reached` })) })
            return
          }
          noteMissing(saved, url)
          res.statusCode = 404
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ error: `not in the snapshot: ${url}; listed in ${path.join(saved, 'missing.txt')}, save it with save_engine_reads` }))
          return
        }
        // The ledger's two reads from the snapshot server, when one is named: the real ledger with no token.
        const snap = snapshot && !saved && (req.method ?? 'GET').toUpperCase() === 'GET' ? snapshotUrl(req.url, snapshot) : null
        if (snap) {
          fetch(snap.url).then(async r => {
            const body = await r.json().catch(() => null)
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify(envelopeOf(snap.read, snap.url, r.status, body)))
          }).catch(() => {
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify(envelopeOf(snap.read, snap.url, 502, null)))
          })
          return
        }
        if ((!target && !saved) || allowed(req.method, req.url)) return next()
        res.statusCode = 405
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ error: `PROD read mode: ${req.method} is not forwarded; only GET and HEAD reach PROD from the local Console` }))
      })
      server.httpServer?.once('listening', () => {
        if (target) server.config.logger.info(`  PROD read mode: ${target} (GET and HEAD only, ${token ? 'signed as the viewer token' : 'no viewer token: the page\'s own sign-in, if any'})`)
        if (saved) server.config.logger.info(`  snapshot mode: /engine to ${engine}; /api from ${saved}${snapshot ? `, the ledger's lines from ${snapshot}` : ''}; reads it lacks go to missing.txt`)
        else if (snapshot) server.config.logger.info(`  ledger reads (ledger-line, ledger-lines) from the snapshot at ${snapshot}`)
        if (!where) return
        let pin: string | null = null, head: string | null = null
        try { pin = pinOf(readFileSync(where.units, 'utf8')) } catch { /* said below */ }
        try { head = execFileSync('git', ['-C', where.ui, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() } catch { /* said below */ }
        server.config.logger.info(`  ${pinLine(pin, head)}`)
      })
    },
  }
  // Snapshot mode sends only the engine's prefixes on, to the local engine; /api never leaves this server.
  const proxy = saved ? { '/engine': { target: engine, changeOrigin: true }, '/health': { target: engine, changeOrigin: true } }
    : target ? Object.fromEntries(PROD_READ_PREFIXES.map(p => [p, entry()])) : null
  return { target: saved ? engine : target, signed: token !== '', proxy, plugin }
}
