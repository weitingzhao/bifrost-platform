/**
 * PROD read mode for the local Console (10-cockpit/I45): `npm run dev:prod-read` serves this checkout's Console with
 * /api, /engine and /health proxied to PROD, so a page change is seen against the real ledger and readings at 1280,
 * 768 and 390 before it lands. Read only by construction: a method other than GET or HEAD under those prefixes is
 * answered 405 here and never forwarded. The proxy signs every forwarded request as the viewer token whose file
 * PROD_READ_TOKEN_FILE names (a PROD token of role viewer, kept outside every repository), the page's own sign-in then
 * replaced; without the file the page's own sign-in goes through, and with none the ledger answers 401.
 *
 * Env: PROD_READ_TARGET (the PROD origin, e.g. https://ops.bifrost.lan), PROD_READ_TOKEN_FILE (optional).
 */
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin, ProxyOptions } from 'vite'

export const PROD_READ_PREFIXES = ['/api', '/engine', '/health'] as const
const READ_METHODS = new Set(['GET', 'HEAD'])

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

export type ProdRead = { target: string; signed: boolean; proxy: Record<string, ProxyOptions>; plugin: Plugin }

/** The proxy entries and the method guard for PROD read mode; null when PROD_READ_TARGET is not set. */
export function prodRead(env: Record<string, string | undefined>, read?: (f: string) => string): ProdRead | null {
  const target = env.PROD_READ_TARGET?.trim()
  if (!target) return null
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
    configureServer(server) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (allowed(req.method, req.url)) return next()
        res.statusCode = 405
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ error: `PROD read mode: ${req.method} is not forwarded; only GET and HEAD reach PROD from the local Console` }))
      })
      server.httpServer?.once('listening', () => server.config.logger.info(`  PROD read mode: ${target} (GET and HEAD only, ${token ? 'signed as the viewer token' : 'no viewer token: the page\'s own sign-in, if any'})`))
    },
  }
  return { target, signed: token !== '', proxy: Object.fromEntries(PROD_READ_PREFIXES.map(p => [p, entry()])), plugin }
}
