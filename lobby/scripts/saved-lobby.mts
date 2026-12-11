/*
 * The built Lobby (dist/), run by the SDK as its image runs it, with the saved readings for its platform and a UI
 * engine between them, so its pages can be drawn where there is no platform (CI): what page-layout.mts opens when it
 * is given an engine and no address. A read that was not saved answers 404.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const key = (path: string) => { const u = new URL(path, 'http://x'); return `${u.pathname}?${[...u.searchParams].map(p => p.join('=')).sort().join('&')}` }

/** Starts it; what it answers at, when it was saved, and how to end it. */
export async function savedLobby(engineDir: string, port: number) {
  const saved = JSON.parse(readFileSync(join(root, 'src/pages/brief/__tests__/saved/widget-readings.json'), 'utf8')) as { taken_at: number; reads: Record<string, unknown> }
  const reads = new Map(Object.entries(saved.reads).filter(([, v]) => v != null).map(([k, v]) => [key(k), v]))
  const at = (n: number) => `http://127.0.0.1:${port + n}`, keep = mkdtempSync(join(tmpdir(), 'saved-lobby-'))
  // The host's routes, as the cluster has them: the engine's, the Lobby's, and the platform's, which are the saved readings.
  const server = createServer((req, res) => {
    const path = req.url ?? '/', to = path.startsWith('/engine/') ? 1 : path.startsWith('/lobby/') ? 2 : 0
    if (!to) { const v = reads.get(key(path)); res.writeHead(v === undefined ? 404 : 200, { 'content-type': 'application/json' }); return void res.end(JSON.stringify(v ?? { error: 'not saved' })) }
    const on = request(at(to) + path, { method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res) })
    on.on('error', e => { res.writeHead(502); res.end(String(e)) }); req.pipe(on)
  })
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r))
  const start = (cwd: string, file: string, n: number, env: Record<string, string>) => spawn(process.execPath, [file], { cwd, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PORT: String(port + n), ...env } })
  const both = [
    start(engineDir, 'src/main.ts', 1, { PLATFORM_API_URL: at(0), ENGINE_VERSION: 'saved', ENGINE_COMMIT: '0'.repeat(40) }),
    start(root, 'node_modules/bifrost-sdk/sdk/run/run.mjs', 2, { SYSTEM: join(root, 'dist'), KEEP: keep, BASE: '/lobby', HOST: '127.0.0.1', PLATFORM_API: at(0) }),
  ]
  const end = () => { for (const p of both) p.kill('SIGTERM'); server.close(); server.closeAllConnections(); rmSync(keep, { recursive: true, force: true }) }
  const up = (path: string) => fetch(at(0) + path).then(r => r.ok, () => false)
  for (let i = 0; i < 60; i++) { if (await up('/engine/v1/live') && await up('/lobby/')) return { base: `${at(0)}/lobby`, takenAt: saved.taken_at, end }; await new Promise(r => setTimeout(r, 250)) }
  end()
  throw new Error(`the engine in ${engineDir} or the Lobby (npm run build) did not start`)
}
