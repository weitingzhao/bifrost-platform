import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { platformGet } from './platformClient.js'

// save_engine_reads (10-cockpit/I45): the platform reads a page's UI engine makes, saved to files on this machine so a
// local Console can be served the real PROD data with no viewer token (console/devProdRead.ts, PROD_READ_SNAPSHOT).
// The engine runs locally with PLATFORM_API_URL pointed at the Console's dev server, which answers each /api read from
// the folder's index and lists the reads it lacked in missing.txt; this tool saves those. The answer is the folder and
// counts, never a body (they run to megabytes and are data the tool only carries).

/** The folder every snapshot is a subfolder of. */
export const ENGINE_SNAPSHOT_DIR = path.join(process.env.HOME ?? '/tmp', '.bifrost', 'engine-snapshots')
/** One folder name: lower case, digits and dashes. */
export const SNAPSHOT_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/
/** A platform read: a path under /api/v1/ with an optional query, nothing that climbs out of it. */
export const READ_PATH = /^\/api\/v1\/[A-Za-z0-9/_.~-]+(\?[A-Za-z0-9_.~%=&:,+*/-]*)?$/
/** Reads the tool never saves: anything about sign-in, keys or secrets (CORE-1 二), whatever the token could read. */
const NEVER = /secret|token|credential|password|kubeconfig|auth|signing|\/keys?\b/i
export const MAX_READS = 80

export type SnapshotIndex = { format: 1; taken_at: string; reads: Record<string, { file: string; status: number; bytes: number; at: string }> }

export interface EngineReadsDeps {
  /** One platform GET: its status and JSON body (a failed read's body is the platform's words, or null). */
  get: (p: string) => Promise<{ status: number; body: unknown }>
  readFile: (f: string) => string | null
  writeFile: (f: string, data: string) => void
  now: () => string
}

/** A failed platformGet says "HTTP <status>: <words>"; anything else is 502, not reached. */
export function statusOfError(e: unknown): { status: number; body: unknown } {
  const text = e instanceof Error ? e.message : String(e)
  const m = /HTTP (\d{3})/.exec(text)
  return { status: m ? Number(m[1]) : 502, body: { error: text.slice(0, 300) } }
}

export function defaultEngineReadsDeps(): EngineReadsDeps {
  return {
    get: async (p) => { try { return { status: 200, body: await platformGet(p) } } catch (e) { return statusOfError(e) } },
    readFile: (f) => { try { return fs.readFileSync(f, 'utf8') } catch { return null } },
    writeFile: (f, data) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data, { mode: 0o644 }) },
    now: () => new Date().toISOString(),
  }
}

/** The file a read is kept in: its path and query hashed, so any read has one name the server can find. */
export const fileOf = (read: string): string => `${createHash('sha256').update(read).digest('hex').slice(0, 24)}.json`

/** Why a read is refused, or null. */
export function refusal(read: string): string | null {
  if (!READ_PATH.test(read) || read.includes('..')) return 'not a platform read path (/api/v1/…, letters, digits and a plain query)'
  if (NEVER.test(read)) return 'about sign-in, keys or secrets: never saved'
  return null
}

/**
 * Save each read to <dir>/<name>/, adding to its index.json (a read saved again is replaced). Reads come from the
 * folder's missing.txt when none are given, so a run of the local Console then this tool fills what the page lacked.
 */
export async function saveEngineReads(input: { name: string; paths?: string[] }, d: EngineReadsDeps = defaultEngineReadsDeps(), dir = ENGINE_SNAPSHOT_DIR): Promise<unknown> {
  if (!SNAPSHOT_NAME.test(input.name)) return { error: `name must match ${SNAPSHOT_NAME}` }
  const folder = path.join(dir, input.name)
  const listed = input.paths?.length ? input.paths : (d.readFile(path.join(folder, 'missing.txt')) ?? '').split('\n').map(s => s.trim()).filter(Boolean)
  const asked = [...new Set(listed)]
  if (!asked.length) return { error: 'no reads: give paths, or run the local Console on this folder first so missing.txt lists what it lacked', folder }
  if (asked.length > MAX_READS) return { error: `at most ${MAX_READS} reads a call (${asked.length} given)` }
  const refused = asked.flatMap(r => { const why = refusal(r); return why ? [{ path: r, why }] : [] })
  const prior = (() => { try { return JSON.parse(d.readFile(path.join(folder, 'index.json')) ?? '') as SnapshotIndex } catch { return null } })()
  const index: SnapshotIndex = { format: 1, taken_at: d.now(), reads: { ...(prior?.reads ?? {}) } }
  const saved: { path: string; status: number; bytes: number }[] = []
  for (const r of asked.filter(x => !refusal(x))) {
    const { status, body } = await d.get(r)
    const text = JSON.stringify(body)
    const file = fileOf(r)
    d.writeFile(path.join(folder, file), text)
    index.reads[r] = { file, status, bytes: Buffer.byteLength(text), at: d.now() }
    saved.push({ path: r, status, bytes: Buffer.byteLength(text) })
  }
  d.writeFile(path.join(folder, 'index.json'), JSON.stringify(index, null, 1))
  // What was saved is no longer missing; a refused read stays listed, so the page keeps saying it is not served.
  const still = asked.filter(r => refusal(r))
  d.writeFile(path.join(folder, 'missing.txt'), still.length ? `${still.join('\n')}\n` : '')
  return {
    folder, saved: saved.length, failed: saved.filter(s => s.status >= 400).map(s => `${s.path} → HTTP ${s.status}`),
    refused, reads_in_folder: Object.keys(index.reads).length,
    next: `cd bifrost-platform/console && PROD_READ_SNAPSHOT=${folder} PROD_READ_ENGINE=http://127.0.0.1:8796 npm run dev:prod-read`,
  }
}
