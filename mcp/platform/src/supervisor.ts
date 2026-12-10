/**
 * A shell around the platform MCP server that the client starts and that
 * never leaves, so a session picks up new MCP code without anyone
 * reconnecting it. It runs the server as a child from a runtime copy of the
 * platform repository at a commit of origin/main
 * (~/.cache/bifrost-mcp/runtime/<sha>, a detached worktree of the checkout
 * this file is in), passes the protocol through line by line, and every
 * CHECK_MS looks whether origin/main changed the MCP code. When it did, it
 * prepares the new commit, waits until no call is open and none ended in the
 * last IDLE_MS, starts the new child, replays the client's initialize to it,
 * stops the old one and tells the client notifications/tools/list_changed
 * and notifications/prompts/list_changed, so the client reads the tools
 * again. The connection stays up: no call fails and no reconnect is needed.
 * At start it fetches nothing and, when a ready copy exists, prepares nothing:
 * it runs the newest ready copy and lets the check move it.
 * Each copy carries the server prebuilt as one file (mcp/platform/dist/index.mjs,
 * made with esbuild when the copy is prepared), so a child starts under plain
 * node without compiling TypeScript; a copy without it runs the sources under tsx.
 *
 * MCP_SUPERVISOR_PIN=<sha> runs one commit and never moves (rollback).
 * MCP_SUPERVISOR_START=<sha>, MCP_SUPERVISOR_CHECK_MS, MCP_SUPERVISOR_IDLE_MS
 * and MCP_SUPERVISOR_CACHE are for tests: where it starts, how often it looks,
 * how long it waits for quiet, and where the runtime copies go.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, statSync, readdirSync, writeFileSync, utimesSync, rmdirSync, renameSync, chmodSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'
import { Agent, createServer as createHttpServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'

export const CHECK_MS = 5 * 60_000
export const IDLE_MS = 30_000
export const FETCH_EVERY_MS = 5 * 60_000
const KEEP_RUNTIMES_MS = 2 * 24 * 3600_000
const SHA = /^[0-9a-f]{40}$/

export const repoOfThisFile = (): string => join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const cacheDir = (): string => process.env.MCP_SUPERVISOR_CACHE?.trim() || join(homedir(), '.cache', 'bifrost-mcp')

export type Git = (args: string[]) => string

export function gitIn(repo: string): Git {
  return (args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
}

/** Fetch origin main at most once per FETCH_EVERY_MS across all sessions of this machine. */
export function fetchMain(git: Git, stampFile = join(cacheDir(), 'last-fetch'), now = Date.now()): void {
  try {
    if (now - statSync(stampFile).mtimeMs < FETCH_EVERY_MS) return
  } catch {
    // never fetched
  }
  mkdirSync(dirname(stampFile), { recursive: true })
  writeFileSync(stampFile, new Date(now).toISOString())
  try {
    git(['fetch', '-q', 'origin', 'main'])
  } catch {
    // offline: the commit already known is used
  }
}

/** The code a session runs: this server, and the Console modules get_brief loads from the same copy (briefTool.ts).
 *  2026-12-09: get_brief of a summary page failed in every session, and its fix under console/ reached none of them. */
export const MCP_CODE = ['mcp/platform', ':(glob)console/src/pages/brief/**/*.ts', ':(glob)console/src/sdk/**/*.ts', 'console/ui-blocks.json']

/** The commit to run: origin/main when it changed the MCP code since `current`, else `current`. */
export function wantedCommit(git: Git, current: string | undefined): string | undefined {
  const main = git(['rev-parse', 'origin/main'])
  if (!SHA.test(main)) return current
  if (!current) return main
  if (main === current) return current
  const changed = git(['log', '--format=%H', `${current}..${main}`, '--', ...MCP_CODE]).trim()
  return changed === '' ? current : main
}

/** A runtime copy of the repository at sha with node_modules in place; made once per commit. */
export function prepareRuntime(git: Git, sha: string, sharedModules: string, root = join(cacheDir(), 'runtime')): string {
  mkdirSync(root, { recursive: true })
  const lock = join(root, `.lock-${sha.slice(0, 12)}`)
  // Every server of a session, and every session, may prepare the same commit at once: one does, the rest wait.
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lock)
      break
    } catch {
      if (i > 600) {
        rmdirSync(lock)
        continue
      }
      execFileSync('sleep', ['0.5'])
    }
  }
  try {
    return prepareUnlocked(git, sha, sharedModules, root)
  } finally {
    rmdirSync(lock)
  }
}

function prepareUnlocked(git: Git, sha: string, sharedModules: string, root: string): string {
  const dir = join(root, sha.slice(0, 12))
  const entry = join(dir, 'mcp', 'platform', 'src', 'index.ts')
  const modules = join(dir, 'mcp', 'platform', 'node_modules')
  if (existsSync(entry) && existsSync(modules)) {
    buildServer(dir)
    return dir
  }
  if (!existsSync(entry)) {
    rmSync(dir, { recursive: true, force: true })
    git(['worktree', 'prune'])
    git(['worktree', 'add', '--detach', '-f', dir, sha])
  }
  // node_modules: one install per package-lock.json, shared by every commit with the same lock.
  const lock = readFileSync(join(dir, 'mcp', 'platform', 'package-lock.json'))
  const key = createHash('sha256').update(lock).digest('hex').slice(0, 16)
  const store = join(cacheDir(), 'node_modules', key)
  if (!existsSync(join(store, 'node_modules'))) {
    if (existsSync(join(sharedModules, '@modelcontextprotocol')) && sameLock(sharedModules, lock)) {
      mkdirSync(store, { recursive: true })
      symlinkSync(sharedModules, join(store, 'node_modules'))
    } else {
      mkdirSync(store, { recursive: true })
      writeFileSync(join(store, 'package.json'), readFileSync(join(dir, 'mcp', 'platform', 'package.json')))
      writeFileSync(join(store, 'package-lock.json'), lock)
      execFileSync('npm', ['ci', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: store, stdio: 'ignore', timeout: 300_000 })
    }
  }
  if (!existsSync(modules)) symlinkSync(join(store, 'node_modules'), modules)
  buildServer(dir)
  return dir
}

/** Where a runtime copy keeps its prebuilt server: beside src/, so the sources' relative paths still hold. */
export const serverBundle = (dir: string): string => join(dir, 'mcp', 'platform', 'dist', 'index.mjs')

/**
 * Bundles the copy's server into serverBundle(dir) once, with the esbuild that tsx brings; packages stay
 * external and load from the copy's node_modules. A failed build leaves no file, and the child runs under tsx:
 * compiling at every start cost each server about 0.4 s of CPU, and twenty sessions reconnecting at once on a
 * loaded machine pushed initialize past the client's 30 s (事故 2026-12-05). Called under the copy's lock.
 */
export function buildServer(dir: string): boolean {
  const out = serverBundle(dir)
  if (existsSync(out)) return true
  const pkg = join(dir, 'mcp', 'platform')
  const tmp = `${out}.${process.pid}.tmp`
  let esbuild: typeof import('esbuild') | undefined
  try {
    esbuild = createRequire(join(pkg, 'package.json'))('esbuild') as typeof import('esbuild')
    esbuild.buildSync({
      entryPoints: [join(pkg, 'src', 'index.ts')],
      outfile: tmp,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: `node${process.versions.node.split('.')[0]}`,
      packages: 'external',
      logLevel: 'silent',
    })
    renameSync(tmp, out)
    return true
  } catch {
    rmSync(tmp, { force: true })
    return false
  } finally {
    // buildSync leaves esbuild's service process running for the life of the supervisor.
    esbuild?.stop()
  }
}

/** The child's node arguments: the prebuilt server when the copy has one, else the sources under tsx. */
export function serverArgs(dir: string): string[] {
  const bundle = serverBundle(dir)
  if (existsSync(bundle)) return [bundle]
  // tsx from the runtime copy's own node_modules: the client's working directory has none.
  const tsx = pathToFileURL(join(dir, 'mcp', 'platform', 'node_modules', 'tsx', 'dist', 'loader.mjs')).href
  return ['--import', tsx, join(dir, 'mcp', 'platform', 'src', 'index.ts')]
}

/** Whether the runtime copy of sha is complete, so a server starts from it at once. */
export function prepared(sha: string, root = join(cacheDir(), 'runtime')): boolean {
  const dir = join(root, sha.slice(0, 12))
  return existsSync(join(dir, 'mcp', 'platform', 'src', 'index.ts')) && existsSync(join(dir, 'mcp', 'platform', 'node_modules'))
}

/**
 * The commit a server starts from: `want` when its copy is ready, else the
 * most recently used ready copy of an ancestor of `want`, so the client's
 * initialize is answered without waiting on a worktree, an npm install or
 * another server's lock; the update check moves to `want` once the session is
 * quiet. With no ready copy, `want` is prepared first.
 */
export function startCommit(git: Git, want: string, root = join(cacheDir(), 'runtime')): string {
  if (prepared(want, root)) return want
  let names: string[] = []
  try {
    names = readdirSync(root)
  } catch {
    return want
  }
  let best: { sha: string; at: number } | undefined
  for (const n of names) {
    if (!/^[0-9a-f]{12}$/.test(n) || !prepared(n, root)) continue
    try {
      const at = statSync(join(root, n)).mtimeMs
      if (best && at <= best.at) continue
      const sha = git(['rev-parse', '--verify', '-q', `${n}^{commit}`])
      if (!SHA.test(sha)) continue
      git(['merge-base', '--is-ancestor', sha, want])
      best = { sha, at }
    } catch {
      // gone, unknown here, or not on want's line
    }
  }
  return best?.sha ?? want
}

function sameLock(modules: string, lock: Buffer): boolean {
  try {
    return readFileSync(join(dirname(modules), 'package-lock.json')).equals(lock)
  } catch {
    return false
  }
}

/** Runtime copies not used for KEEP_RUNTIMES_MS and not the one running go. */
export function pruneRuntimes(git: Git, keep: string, root = join(cacheDir(), 'runtime'), now = Date.now()): void {
  let names: string[] = []
  try {
    names = readdirSync(root)
  } catch {
    return
  }
  for (const n of names) {
    const dir = join(root, n)
    if (dir === keep) continue
    try {
      if (now - statSync(dir).mtimeMs > KEEP_RUNTIMES_MS) rmSync(dir, { recursive: true, force: true })
    } catch {
      // in use or gone
    }
  }
  try {
    git(['worktree', 'prune'])
  } catch {
    // best effort
  }
}

type Json = Record<string, unknown>

/**
 * The pass-through: lines from the client go to the child, lines from the
 * child go to the client. It keeps the client's initialize to replay, the
 * ids of requests still open, and when the last answer went out.
 */
export class Relay {
  init?: string
  initialized = false
  open = new Set<string>()
  lastDone = Date.now()
  /** Answers to the replayed initialize, swallowed. */
  private replayId?: string

  fromClient(line: string): void {
    const m = parse(line)
    if (m?.method === 'initialize') this.init = line
    if (m?.method === 'notifications/initialized') this.initialized = true
    if (m && m.id !== undefined && typeof m.method === 'string') this.open.add(String(m.id))
  }

  /** Whether the child's line goes to the client. */
  fromChild(line: string): boolean {
    const m = parse(line)
    if (m && m.id !== undefined && m.method === undefined) {
      const id = String(m.id)
      if (id === this.replayId) {
        this.replayId = undefined
        return false
      }
      if (this.open.delete(id)) this.lastDone = Date.now()
    }
    return true
  }

  /** The lines that bring a new child to where the old one was. */
  replay(): string[] {
    if (!this.init) return []
    const m = parse(this.init) as Json
    this.replayId = `supervisor-${Date.now()}`
    const out = [JSON.stringify({ ...m, id: this.replayId })]
    if (this.initialized) out.push(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))
    return out
  }

  idleMs = IDLE_MS

  idle(now = Date.now()): boolean {
    return this.open.size === 0 && now - this.lastDone >= this.idleMs
  }
}

function parse(line: string): Json | undefined {
  try {
    const v = JSON.parse(line) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined
  } catch {
    return undefined
  }
}

export const LIST_CHANGED = [
  JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }),
  JSON.stringify({ jsonrpc: '2.0', method: 'notifications/prompts/list_changed' }),
]

function main(): void {
  const repo = repoOfThisFile()
  const git = gitIn(repo)
  const workspace = process.env.BIFROST_WORKSPACE?.trim() || join(repo, '..')
  const sharedModules = join(repo, 'mcp', 'platform', 'node_modules')
  const relay = new Relay()
  const envMs = (k: string, d: number) => Number.parseInt(process.env[k] ?? '', 10) || d
  relay.idleMs = envMs('MCP_SUPERVISOR_IDLE_MS', IDLE_MS)
  const checkMs = envMs('MCP_SUPERVISOR_CHECK_MS', CHECK_MS)
  const startAt = process.env.MCP_SUPERVISOR_START?.trim()
  const log = (s: string) => process.stderr.write(`mcp-supervisor: ${s}\n`)
  const pin = process.env.MCP_SUPERVISOR_PIN?.trim()

  let running: string | undefined
  let child: ChildProcess | undefined

  const start = (sha: string): ChildProcess => {
    const dir = prepareRuntime(git, sha, sharedModules)
    const c = spawn(process.execPath, serverArgs(dir), {
      cwd: process.cwd(),
      env: { ...process.env, BIFROST_WORKSPACE: workspace, MCP_AUTO_RELOAD: 'off' },
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    const out = createInterface({ input: c.stdout! })
    out.on('line', (line) => {
      if (c !== child) return
      if (relay.fromChild(line)) process.stdout.write(line + '\n')
    })
    c.on('exit', (code, signal) => {
      if (c !== child) return
      log(`server exited (${code ?? signal}); starting it again in 2 s`)
      setTimeout(() => {
        if (c !== child) return
        child = start(running!)
        for (const l of relay.replay()) child.stdin!.write(l + '\n')
      }, 2_000)
    })
    return c
  }

  // No fetch and no preparing a new commit before the first child: the client
  // gives up on initialize after 30 s, and a dozen sessions opening at once
  // queue every server behind one worktree add (事故 2026-12-05).
  try {
    if (pin && SHA.test(pin)) running = pin
    else if (startAt && SHA.test(startAt)) running = startAt
    else {
      const head = git(['rev-parse', 'HEAD'])
      running = startCommit(git, wantedCommit(git, head) ?? head)
    }
  } catch {
    running = git(['rev-parse', 'HEAD'])
  }
  child = start(running)
  log(`running ${running.slice(0, 12)}`)

  const input = createInterface({ input: process.stdin })
  input.on('line', (line) => {
    relay.fromClient(line)
    child?.stdin?.write(line + '\n')
  })
  input.on('close', () => {
    child?.kill()
    process.exit(0)
  })

  let pending: string | undefined
  if (!pin) {
    setInterval(() => {
      try {
        // Kept fresh while in use, so another session's prune leaves it.
        const now = new Date()
        utimesSync(join(cacheDir(), 'runtime', running!.slice(0, 12)), now, now)
        if (!startAt) fetchMain(git)
        const want = wantedCommit(git, running)
        if (want && want !== running) {
          prepareRuntime(git, want, sharedModules)
          pending = want
        }
      } catch (e) {
        log(`update check failed: ${e instanceof Error ? e.message : String(e)}`)
      }
    }, checkMs).unref()
    setInterval(() => {
      if (!pending || !relay.idle()) return
      const next = pending
      pending = undefined
      const old = child
      running = next
      child = start(next)
      for (const l of relay.replay()) child.stdin!.write(l + '\n')
      old?.kill()
      for (const l of LIST_CHANGED) process.stdout.write(l + '\n')
      log(`switched to ${next.slice(0, 12)}`)
      pruneRuntimes(git, join(cacheDir(), 'runtime', next.slice(0, 12)))
    }, Math.min(5_000, checkMs)).unref()
  }
}

/** Where the connection keys live: one file per port, readable by this user only. */
export const keyDir = (): string =>
  process.env.MCP_KEY_DIR?.trim() || join(homedir(), 'Library', 'Application Support', 'bifrost-mcp')
export const keyFile = (port: string | number): string => join(keyDir(), `${port}.key`)

/**
 * The connection key in file: kept when it is there with mode 0600, so a restarted server still answers the
 * sessions that read it; else a new random one, written 0600. It is not a platform credential.
 */
export function connectionKey(file: string): string {
  try {
    const key = readFileSync(file, 'utf8').trim()
    if ((statSync(file).mode & 0o777) === 0o600 && /^[0-9a-f]{64}$/.test(key)) return key
  } catch {
    // none yet
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const key = randomBytes(32).toString('hex')
  writeFileSync(file, key + '\n', { mode: 0o600 })
  chmodSync(file, 0o600)
  return key
}

interface Upstream {
  sha: string
  sock: string
  child: ChildProcess
  agent: Agent
  /** Requests being proxied to it now. */
  n: number
  retired?: number
}

/** The commit to start from, as main() picks it. */
function firstCommit(git: Git, pin: string | undefined, startAt: string | undefined): string {
  try {
    if (pin && SHA.test(pin)) return pin
    if (startAt && SHA.test(startAt)) return startAt
    const head = git(['rev-parse', 'HEAD'])
    return startCommit(git, wantedCommit(git, head) ?? head)
  } catch {
    return git(['rev-parse', 'HEAD'])
  }
}

/** Proxies one request to up, counting it in up.n until its answer ends or the client goes. */
export function proxyTo(up: Upstream, req: IncomingMessage, res: ServerResponse): void {
  up.n++
  let finished = false
  const done = () => {
    if (finished) return
    finished = true
    up.n--
  }
  const p = httpRequest({ socketPath: up.sock, method: req.method, path: req.url, headers: req.headers, agent: up.agent }, (pr) => {
    res.writeHead(pr.statusCode ?? 502, pr.headers)
    pr.pipe(res)
    pr.on('end', done)
    pr.on('error', done)
  })
  p.on('error', () => {
    done()
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' })
    res.end('server unavailable')
  })
  res.on('close', () => {
    if (!res.writableFinished) p.destroy()
    done()
  })
  req.pipe(p)
}

/**
 * Shared mode (MCP_SUPERVISOR_HTTP=<port>): one supervisor per .mcp.json entry for every session on the machine,
 * kept up by launchd (shared/launchd.py), in place of one stdio supervisor per session. It listens on
 * 127.0.0.1:<port>, proxies to a child that serves MCP over HTTP on a Unix socket (index.ts MCP_HTTP,
 * httpServe.ts), and moves to new MCP code the same way the stdio mode does: the new child is started, new
 * requests go to it, and the old one is stopped once its last call ended (at most RETIRE_MAX_MS).
 * The client's own stream (GET, MCP Streamable HTTP "Listening for Messages") is held here, not in the child, so
 * it outlives a move to new code; on every move it carries list_changed, and open sessions read the new tools
 * without reconnecting (handover 2026-12-08: an open session kept 144 old tools after
 * 8801 moved to 6c32dd075).
 */
export const RETIRE_MAX_MS = 30 * 60_000
export const NOTICE_PING_MS = 15_000

/**
 * The clients' GET streams. They carry nothing but list_changed: no data, no call. Checked as the child checks a
 * POST (httpServe.ts refusal, keyCheck), written out here because the supervisor runs as plain Node type stripping
 * and cannot import a module that imports others by .js.
 */
export class Notices {
  private readonly streams = new Set<ServerResponse>()
  private readonly want: Buffer | undefined
  private readonly pingMs: number
  constructor(key?: string, pingMs = NOTICE_PING_MS) {
    this.want = key ? Buffer.from(`Bearer ${key}`) : undefined
    this.pingMs = pingMs
  }

  /** Why req may not open a stream (status, text), or undefined. */
  refused(req: Pick<IncomingMessage, 'headers'>): [number, string] | undefined {
    if (req.headers.origin !== undefined) return [403, 'browser requests are not served']
    const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase()
    if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) return [403, 'loopback only']
    if (this.want) {
      const given = Buffer.from(req.headers.authorization ?? '')
      if (given.length !== this.want.length || !timingSafeEqual(given, this.want)) return [401, 'connection key required (shared/headers.sh)']
    }
    return undefined
  }

  open(req: IncomingMessage, res: ServerResponse): void {
    const no = this.refused(req)
    if (no) {
      res.writeHead(no[0], { 'Content-Type': 'text/plain' })
      res.end(no[1])
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
    res.flushHeaders()
    this.streams.add(res)
    const ping = setInterval(() => res.write(': ping\n\n'), this.pingMs)
    ping.unref()
    res.on('close', () => {
      clearInterval(ping)
      this.streams.delete(res)
    })
  }

  /** Tells every open stream the tool and prompt lists changed; returns how many it told. */
  listChanged(): number {
    for (const res of this.streams) if (!res.writableEnded) for (const m of LIST_CHANGED) res.write(`event: message\ndata: ${m}\n\n`)
    return this.streams.size
  }
}

/**
 * Whether this process should end for launchd to start it again (KeepAlive): its own file is not what it was at the
 * start, and no call is open. 2026-12-10: the commit that made it move for the Console code too (1e0a41a0a) was on main
 * and in the checkout, and did nothing for a day, for the process had been up since before it.
 */
export function renews(atStart: string, now: string, ups: { n: number }[]): boolean {
  return now !== '' && now !== atStart && ups.every((u) => u.n === 0)
}

async function mainHttp(port: number): Promise<void> {
  const ownCode = () => readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const codeAtStart = ownCode()
  const repo = repoOfThisFile()
  const git = gitIn(repo)
  const workspace = process.env.BIFROST_WORKSPACE?.trim() || join(repo, '..')
  const sharedModules = join(repo, 'mcp', 'platform', 'node_modules')
  const envMs = (k: string, d: number) => Number.parseInt(process.env[k] ?? '', 10) || d
  const checkMs = envMs('MCP_SUPERVISOR_CHECK_MS', CHECK_MS)
  const startAt = process.env.MCP_SUPERVISOR_START?.trim()
  const pin = process.env.MCP_SUPERVISOR_PIN?.trim()
  const log = (s: string) => process.stderr.write(`mcp-supervisor ${port}: ${s}\n`)
  const socks = join(cacheDir(), 'sock')
  mkdirSync(socks, { recursive: true, mode: 0o700 })
  // The clients' connection key; the child checks it (httpServe.ts keyCheck), the socket is this user's.
  const key = connectionKey(keyFile(port))
  let seq = 0
  let running = firstCommit(git, pin, startAt)
  let live: Upstream | undefined
  const retiring: Upstream[] = []

  const launch = (sha: string): Promise<Upstream> =>
    new Promise((resolve, reject) => {
      const dir = prepareRuntime(git, sha, sharedModules)
      const sock = join(socks, `${port}-${process.pid}-${++seq}.sock`)
      const child = spawn(process.execPath, serverArgs(dir), {
        cwd: workspace,
        env: { ...process.env, BIFROST_WORKSPACE: workspace, MCP_AUTO_RELOAD: 'off', MCP_HTTP: sock, MCP_HTTP_KEY: key },
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      })
      const up: Upstream = { sha, sock, child, agent: new Agent({ keepAlive: true }), n: 0 }
      const timer = setTimeout(() => {
        child.kill()
        reject(new Error(`${sha.slice(0, 12)} did not listen in 60 s`))
      }, 60_000)
      child.on('message', (m) => {
        if ((m as { ready?: boolean })?.ready) {
          clearTimeout(timer)
          resolve(up)
        }
      })
      child.on('exit', (code, signal) => {
        clearTimeout(timer)
        rmSync(sock, { force: true })
        up.agent.destroy()
        if (up !== live) return reject(new Error(`exited (${code ?? signal}) before listening`))
        live = undefined
        log(`server exited (${code ?? signal}); starting it again in 2 s`)
        setTimeout(() => void bringUp(running), 2_000)
      })
    })

  const bringUp = async (sha: string): Promise<void> => {
    try {
      const up = await launch(sha)
      const prev = live
      live = up
      running = sha
      log(`running ${sha.slice(0, 12)}`)
      if (prev) {
        prev.retired = Date.now()
        retiring.push(prev)
        if (prev.sha !== sha) log(`told ${notices.listChanged()} open session(s) the tools changed`)
      }
    } catch (e) {
      log(`start failed: ${e instanceof Error ? e.message : String(e)}`)
      if (!live) setTimeout(() => void bringUp(running), 5_000)
    }
  }

  const notices = new Notices(key)
  const server = createHttpServer((req, res) => {
    // Only the MCP endpoint's GET is the client's stream; /healthz and the rest still go to the child (launchd.py status).
    if (req.method === 'GET' && (req.url ?? '').split('?')[0] === '/mcp') return notices.open(req, res)
    if (!live) {
      res.writeHead(503, { 'Content-Type': 'text/plain', 'Retry-After': '2' })
      res.end('starting')
      return
    }
    proxyTo(live, req, res)
  })
  server.requestTimeout = 0
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  await bringUp(running)

  setInterval(() => {
    for (const up of [...retiring]) {
      if (up.n > 0 && Date.now() - (up.retired ?? 0) < RETIRE_MAX_MS) continue
      retiring.splice(retiring.indexOf(up), 1)
      up.child.kill()
    }
  }, 5_000).unref()
  if (pin) return
  let preparing = false
  setInterval(() => {
    if (preparing) return
    try {
      if (renews(codeAtStart, ownCode(), [...(live ? [live] : []), ...retiring])) {
        log('its own code changed; ending for launchd to start it again')
        live?.child.kill()
        process.exit(0)
      }
      const now = new Date()
      utimesSync(join(cacheDir(), 'runtime', running.slice(0, 12)), now, now)
      if (!startAt) fetchMain(git)
      const want = wantedCommit(git, running)
      if (!want || want === running || live?.sha === want) return
      preparing = true
      void bringUp(want).finally(() => {
        preparing = false
        pruneRuntimes(git, join(cacheDir(), 'runtime', running.slice(0, 12)))
      })
    } catch (e) {
      log(`update check failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }, checkMs)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number.parseInt(process.env.MCP_SUPERVISOR_HTTP ?? '', 10)
  if (port > 0) {
    mainHttp(port).catch((e) => {
      process.stderr.write(`mcp-supervisor: ${e instanceof Error ? e.stack : String(e)}\n`)
      process.exit(1)
    })
  } else main()
}
