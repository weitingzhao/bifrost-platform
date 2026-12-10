/*
 * The built Console (dist/) with the saved readings for its platform and a UI engine between them, so its pages can be
 * drawn where there is no platform (CI): what page-layout.mts opens when it is given an engine and no address.
 * A read that was not saved answers 404.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' }
const key = (path: string) => { const u = new URL(path, 'http://x'); return `${u.pathname}?${[...u.searchParams].map(p => p.join('=')).sort().join('&')}` }

/** Starts it; what it answers at, when it was saved, and how to end it. */
export async function savedConsole(engineDir: string, port: number) {
  const saved = JSON.parse(readFileSync(join(root, 'src/pages/brief/__tests__/saved/widget-readings.json'), 'utf8')) as { taken_at: number; reads: Record<string, unknown> }
  const reads = new Map(Object.entries(saved.reads).filter(([, v]) => v != null).map(([k, v]) => [key(k), v]))
  const base = `http://127.0.0.1:${port}`, engine = `http://127.0.0.1:${port + 1}`
  const server = createServer((req, res) => void (async () => {
    const path = req.url ?? '/'
    const answer = (status: number, type: string, body: string | Uint8Array) => { res.writeHead(status, { 'content-type': type }); res.end(body) }
    if (path.startsWith('/engine/')) { const r = await fetch(engine + path); return answer(r.status, r.headers.get('content-type') ?? 'application/json', new Uint8Array(await r.arrayBuffer())) }
    if (path.startsWith('/api/') || path === '/health') { const v = reads.get(key(path)); return v === undefined ? answer(404, 'application/json', '{"error":"not saved"}') : answer(200, 'application/json', JSON.stringify(v)) }
    const file = join(root, 'dist', normalize(decodeURIComponent(new URL(path, base).pathname))), at = existsSync(file) && extname(file) ? file : join(root, 'dist/index.html')
    answer(200, TYPES[extname(at)] ?? 'application/octet-stream', readFileSync(at))
  })().catch((e: unknown) => { res.writeHead(502); res.end(String(e)) }))
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r))
  const child = spawn(process.execPath, ['src/main.ts'], { cwd: engineDir, stdio: 'ignore', env: { ...process.env, PORT: String(port + 1), PLATFORM_API_URL: base, ENGINE_VERSION: 'saved', ENGINE_COMMIT: '0'.repeat(40) } })
  const end = () => { child.kill('SIGTERM'); server.close(); server.closeAllConnections() }
  for (let i = 0; i < 60; i++) { if (await fetch(`${engine}/engine/v1/live`).then(r => r.ok, () => false)) return { base, takenAt: saved.taken_at, end }; await new Promise(r => setTimeout(r, 250)) }
  end()
  throw new Error(`the engine in ${engineDir} did not start`)
}
