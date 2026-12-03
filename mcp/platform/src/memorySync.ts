// lands: LAW-18.1 kind: do
/**
 * A session's own memory files go into the platform's memory store (LAW-18 一:
 * a machine's memory file is a cache; ISSUE-116). Claude Code keeps a
 * project's memory as one Markdown file per fact under
 * ~/.claude/projects/<project slug>/memory/, each with front matter naming
 * the session that wrote it (metadata.originSessionId, the CLI session id).
 *
 * The MCP server of a session copies the files that session wrote: when it
 * starts and every ten minutes, each file whose originSessionId is this
 * session's (CLAUDE_CODE_SESSION_ID) and that changed since the last copy is
 * written with POST /memories as source claude:<file name>, so writing it
 * again is the same entry and an unchanged one records nothing. Only one's
 * own: the domain is the session's seat's (the roster's domain_id), or the
 * file's own front matter domain:, and a file another session wrote is left to
 * that session. A session with neither copies nothing. Every failure is
 * swallowed and retried next round: copying never blocks a session.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defaultRuntimeDeps, writeMemories, type MemoryInput, type RuntimeDeps } from './runtimeTools.js'
import { loadRoster, type RosterSeat } from './roster.js'

export const MEMORY_TITLE_MAX = 200
export const MEMORY_TEXT_MAX = 8000
const EVERY_MS = 10 * 60 * 1000
const BATCH = 20

export interface MemoryFile {
  file: string
  name?: string
  description?: string
  type?: string
  origin?: string
  domain?: string
  layer?: string
  body: string
}

/** The front matter keys a memory file carries (flat or under metadata:) and its body. */
export function parseMemoryFile(file: string, text: string): MemoryFile {
  const out: MemoryFile = { file, body: text.trim() }
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!m) return out
  out.body = m[2].trim()
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^\s*([A-Za-z_]+):\s*(.*)$/.exec(line)
    if (!kv) continue
    const v = kv[2].trim().replace(/^["']|["']$/g, '')
    if (v === '') continue
    switch (kv[1]) {
      case 'name': out.name = v; break
      case 'description': out.description = v; break
      case 'type': out.type = v; break
      case 'originSessionId': out.origin = v; break
      case 'domain': out.domain = v; break
      case 'layer': out.layer = v; break
    }
  }
  return out
}

/** Cut s to at most max UTF-8 bytes, on a character boundary, marking the cut. */
export function cutBytes(s: string, max: number): string {
  if (Buffer.byteLength(s) <= max) return s
  let out = ''
  for (const ch of s) {
    if (Buffer.byteLength(out + ch) > max - 3) break
    out += ch
  }
  return `${out}…`
}

const LAYERS = new Set(['all', 'between', 'domain'])

/** The store entry for a file, or undefined when it has no domain or no text. */
export function entryOf(f: MemoryFile, seatDomain: string | undefined): Record<string, string> | undefined {
  const domain = f.domain ?? seatDomain
  if (!domain || !f.body) return undefined
  const title = cutBytes((f.description ?? f.name ?? f.file).replace(/[\r\n]+/g, ' ').trim(), MEMORY_TITLE_MAX)
  const text = cutBytes(f.type ? `${f.body}\n\n(type: ${f.type})` : f.body, MEMORY_TEXT_MAX)
  return { domain, layer: f.layer && LAYERS.has(f.layer) ? f.layer : 'domain', title, text, source: `claude:${f.file}` }
}

/** The project's memory directory: Claude Code names it by the project path, every / and . a -. */
export function memoryDir(project: string, home = homedir()): string {
  return join(home, '.claude', 'projects', project.replace(/[/.]/g, '-'), 'memory')
}

/** The domain_id of the seat a session sits, from the roster. */
export function seatDomainOf(session: string, seats: RosterSeat[]): string | undefined {
  return seats.find((s) => s.session === session && s.domain_id)?.domain_id
}

export interface SyncDeps {
  dir: string
  cli: string
  seatDomain: () => string | undefined
  write: (memories: Record<string, string>[]) => Promise<unknown>
  list: (dir: string) => string[]
  read: (path: string) => string
  mtime: (path: string) => number
}

/** One round: copy this session's files changed since copied (file → mtime), and answer how many went. */
export async function syncOnce(d: SyncDeps, copied: Map<string, number>): Promise<number> {
  if (!d.cli) return 0
  let names: string[]
  try {
    names = d.list(d.dir).filter((n) => n.endsWith('.md') && n !== 'MEMORY.md')
  } catch {
    return 0
  }
  const due: { file: string; mtime: number; entry: Record<string, string> }[] = []
  let domain: string | undefined
  let asked = false
  for (const file of names) {
    const path = join(d.dir, file)
    let mtime: number
    let f: MemoryFile
    try {
      mtime = d.mtime(path)
      if (copied.get(file) === mtime) continue
      f = parseMemoryFile(file, d.read(path))
    } catch {
      continue
    }
    if (f.origin !== d.cli) {
      copied.set(file, mtime)
      continue
    }
    if (!asked) {
      domain = d.seatDomain()
      asked = true
    }
    const entry = entryOf(f, domain)
    if (entry) due.push({ file, mtime, entry })
  }
  let sent = 0
  for (let i = 0; i < due.length; i += BATCH) {
    const part = due.slice(i, i + BATCH)
    try {
      const out = (await d.write(part.map((p) => p.entry))) as { error?: unknown } | undefined
      if (out && typeof out === 'object' && 'error' in out) continue
    } catch {
      continue
    }
    for (const p of part) copied.set(p.file, p.mtime)
    sent += part.length
  }
  return sent
}

/**
 * Whether this MCP server copies: only the full bridge to PROD (no
 * MCP_BRIDGE_FOCUS, token pinned to the PROD operator or not pinned). The
 * other bridges of the same session run the same code with a viewer, STG or
 * admin token; a viewer's write is refused 401, and the store's home is PROD.
 */
export function copiesMemory(env: NodeJS.ProcessEnv): boolean {
  if ((env.MCP_BRIDGE_FOCUS ?? '').trim() !== '') return false
  const key = (env.PLATFORM_TOKEN_ENV_KEY ?? '').trim()
  return key === '' || key === 'PLATFORM_OPERATOR_TOKEN'
}

/** Start copying for this MCP server's session; a no-op outside a Claude Code session. */
export function startMemorySync(
  env: NodeJS.ProcessEnv = process.env,
  rt: RuntimeDeps = defaultRuntimeDeps(),
): void {
  const cli = env.CLAUDE_CODE_SESSION_ID ?? ''
  if (!cli || env.BIFROST_MEMORY_SYNC === 'off' || !copiesMemory(env)) return
  const d: SyncDeps = {
    dir: memoryDir(env.CLAUDE_PROJECT_DIR || process.cwd()),
    cli,
    seatDomain: () => {
      try {
        return seatDomainOf(rt.session(), loadRoster().seats)
      } catch {
        return undefined
      }
    },
    write: (memories) => writeMemories({ memories: memories as unknown as MemoryInput[] }, rt),
    list: (dir) => readdirSync(dir),
    read: (path) => readFileSync(path, 'utf8'),
    mtime: (path) => statSync(path).mtimeMs,
  }
  const copied = new Map<string, number>()
  // A failed round is retried next round; it is said on stderr (the MCP
  // server's log), not swallowed.
  const round = () => void syncOnce(d, copied).catch((e) => console.error(`memory sync: ${String(e).slice(0, 300)}`))
  setTimeout(round, 5_000).unref()
  setInterval(round, EVERY_MS).unref()
}
