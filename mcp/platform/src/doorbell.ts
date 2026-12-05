/**
 * doorbell: wait for this thread's platform inbox and exit when a message is
 * there, so a harness that is woken when a background command ends (a Claude
 * Code session) or a supervisor that starts a turn on exit (codex exec resume,
 * a local model) can sleep until it has mail, at no model cost while it waits.
 *
 *   npx tsx mcp/platform/src/doorbell.ts [--minutes N] [--mcp-config PATH] [--server NAME] [--no-register] [--ring-waiting]
 *   npx tsx mcp/platform/src/doorbell.ts --stop   (stops this session's doorbell only)
 *
 * One per session: starting one stops this session's earlier doorbell, and
 * --stop stops only this session's (doorbellOwn.ts). Never stop a doorbell by
 * matching its command line: every session's is the same.
 *
 * exit 0: messages are waiting; one summary line each on stdout (id, sender,
 *         kind, size; never the body, which the receiver reads itself)
 * exit 2: none came before the deadline (default 60 minutes)
 * exit 1: an error (one line on stderr)
 *
 * Letters already waiting when it starts do not ring, unless --ring-waiting: a
 * supervisor whose last turn ended with letters still unread (the platform was
 * away, the model failed) passes it so those letters start the next turn.
 *
 * The caller is the thread its session names (X-Bifrost-Session), as for the
 * MCP tools. The token is resolved the way the MCP server resolves it
 * (platformClient); this command never prints it. With PLATFORM_API_URL unset
 * it takes PLATFORM_API_URL and PLATFORM_TOKEN_ENV_KEY, and nothing else, from
 * the named server of an MCP config file (default ./.mcp.json, server
 * bifrost-platform), so a shell can run it with the same target the
 * harness's MCP server has. An entry that points at a shared server (type
 * http, no env) takes them from that server's entry in shared/servers.json
 * (事故 2026-12-05: every doorbell re-armed after the switch rang
 * "platform unreachable").
 *
 * Before waiting it uploads one small presence artifact naming this thread
 * (the same body every time for one thread): a thread is registered on its
 * first write, and until then nobody can send it a message (HTTP 422 "not a
 * registered actor", 2026-11-14 doorbell test).
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { defaultRuntimeDeps, putArtifact, waitForMessages, type RuntimeDeps } from './runtimeTools.js'
import { presenceBody } from './presence.js'
import { bifrostSessionId, sessionFellBack } from './sessionId.js'
import { claimOwn, defaultOwnDeps, releaseOwn, stopOwn } from './doorbellOwn.js'
import { staleLine } from './codeStamp.js'

export { presenceBody }

/** The two settings taken from an MCP config; a token is never among them. */
export const CONFIG_KEYS = ['PLATFORM_API_URL', 'PLATFORM_TOKEN_ENV_KEY'] as const

/** ${VAR} and ${VAR:-default}, expanded against env as an MCP host expands its config. */
export function expand(s: string, env: Record<string, string | undefined>): string {
  return s.replace(/\$\{([A-Za-z0-9_]+)(:-([^}]*))?\}/g, (_m, k: string, _d, d?: string) => env[k] ?? d ?? '')
}

/** The CONFIG_KEYS of one server in an MCP config's text; other keys are not read. */
export function settingsFromMcpConfig(
  text: string,
  server: string,
  env: Record<string, string | undefined>,
  sharedText?: string,
): Partial<Record<(typeof CONFIG_KEYS)[number], string>> {
  const cfg = JSON.parse(text) as { mcpServers?: Record<string, { env?: Record<string, string> }> }
  const entry = cfg.mcpServers?.[server]
  if (!entry) throw new Error(`no server ${server} in the MCP config`)
  let vars = entry.env
  if (!vars && sharedText) {
    vars = (JSON.parse(sharedText) as Record<string, { env?: Record<string, string> }>)[server]?.env
  }
  const out: Partial<Record<(typeof CONFIG_KEYS)[number], string>> = {}
  for (const key of CONFIG_KEYS) {
    const v = vars?.[key]
    if (v != null) out[key] = expand(v, env)
  }
  return out
}

/** The shared servers' settings (shared/servers.json beside src/), or undefined when absent. */
export function sharedServersText(): string | undefined {
  try {
    return readFileSync(new URL('../shared/servers.json', import.meta.url), 'utf8')
  } catch {
    return undefined
  }
}

interface Message { message_id?: string; from?: string; kind?: string; body?: string; created_at?: string }

export interface DoorbellIO {
  deps: RuntimeDeps
  out: (line: string) => void
  now: () => number
  /** Waits between retries after a transient failure; tests pass a fake. */
  sleep?: (ms: number) => Promise<void>
}

/**
 * A failure worth waiting out: the platform restarting (every platform
 * release restarts it; 2026-11-14 the doorbell exited on "fetch failed" while
 * the PROD rollout replaced the api pod) or answering 5xx meanwhile. Anything
 * else (401, 403, 422) is the caller's to fix and ends the run.
 */
export function transient(err: unknown): boolean {
  const text = err instanceof Error ? `${err.message} ${String((err as { cause?: unknown }).cause ?? '')}` : String(err)
  return /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|other side closed|HTTP 50[0-4]\b/.test(text)
}

const RETRY_MS = 5000

/**
 * How long to wait between looks while only letters that were already waiting
 * at the start are unread (2026-11-19: a backlog made the doorbell exit at
 * once, every time it was started, so it woke nobody for anything new).
 */
const BACKLOG_MS = 30_000

/** One run: register, then wait until a message or the deadline. Returns the exit code. */
export async function ring(opts: { minutes: number; register: boolean; ringWaiting?: boolean }, io: DoorbellIO): Promise<number> {
  const { deps, out, now } = io
  if (deps.fellBack()) {
    throw new Error('no session id: run inside a harness session (Claude CLAUDE_CODE_HOST_SESSION_ID, Codex CODEX_THREAD_ID, or a Cursor conversation)')
  }
  const sleep = io.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const end = now() + opts.minutes * 60_000
  let registered = !opts.register
  // The letters unread when the run began, and the newest of their times: the
  // doorbell rings only for others no older than that. The inbox read gives
  // the newest 100 unread, so with a longer backlog an older letter comes
  // into view once newer ones are acknowledged; it is not new mail.
  let known: Set<string> | undefined
  let since = ''
  for (;;) {
    const left = Math.floor((end - now()) / 1000)
    if (left <= 0) {
      out(`doorbell: no message by the deadline (${new Date(now()).toISOString()})`)
      return 2
    }
    let got: { actor?: string; messages?: Message[]; error?: unknown }
    try {
      if (!registered) {
        const put = (await putArtifact({ kind: 'report', content: presenceBody(deps.session()), media_type: 'text/plain' }, deps)) as
          | { error?: unknown }
          | undefined
        if (put?.error) throw new Error(`register: ${JSON.stringify(put).slice(0, 300)}`)
        registered = true
      }
      // First a single read, so what is already waiting is known and does not ring.
      got = (await waitForMessages({ timeout_seconds: known === undefined ? 0 : Math.min(600, left) }, deps)) as typeof got
    } catch (err) {
      if (!transient(err)) throw err
      // The time says when and for how long the platform was away (2026-11-24:
      // two 4-hour runs logged 17 and 21 of these with no way to tell when).
      out(`doorbell: platform unreachable at ${new Date(now()).toISOString()} (${err instanceof Error ? err.message.slice(0, 120) : String(err)}); retrying`)
      await sleep(Math.min(RETRY_MS, Math.max(0, end - now())))
      continue
    }
    if (got.error) throw new Error(JSON.stringify(got).slice(0, 300))
    const all = got.messages ?? []
    if (known === undefined && opts.ringWaiting && all.length > 0) {
      out(`doorbell: ${all.length} letter(s) already waiting for ${got.actor ?? 'this thread'} (${new Date(now()).toISOString()})`)
      for (const m of all) out(`  ${m.message_id} from=${m.from} kind=${m.kind} bytes=${Buffer.byteLength(m.body ?? '')}`)
      return 0
    }
    if (known === undefined) {
      known = new Set(all.map((m) => m.message_id ?? ''))
      for (const m of all) if ((m.created_at ?? '') > since) since = m.created_at ?? ''
      if (all.length > 0) out(`doorbell: ${all.length} letter(s) already waiting; ringing only for new ones`)
      continue
    }
    const msgs = all.filter((m) => !known!.has(m.message_id ?? '') && (since === '' || !m.created_at || Date.parse(m.created_at) >= Date.parse(since)))
    if (msgs.length === 0 && all.length > 0) {
      await sleep(Math.min(BACKLOG_MS, Math.max(0, end - now())))
      continue
    }
    if (msgs.length > 0) {
      out(`doorbell: ${msgs.length} message(s) for ${got.actor ?? 'this thread'} (${new Date(now()).toISOString()})`)
      for (const m of msgs) out(`  ${m.message_id} from=${m.from} kind=${m.kind} bytes=${Buffer.byteLength(m.body ?? '')}`)
      return 0
    }
  }
}

/**
 * Printed first by every run, where a session reads its doorbell's output: how
 * to stop only this session's doorbell. Every session's doorbell has the same
 * command line, so a pkill or kill by that line stops every session's
 * (2026-12-03: twice, about 13 doorbells the second time).
 */
export const STOP_LINE =
  "doorbell: to stop only this session's doorbell, TaskStop its task or run the same command with --stop in place of --minutes; never pkill or kill by its command line, which every session's doorbell shares"

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}

export async function main(argv: string[]): Promise<number> {
  const own = sessionFellBack() ? undefined : bifrostSessionId()
  if (argv.includes('--stop')) {
    if (!own) throw new Error('no session id: --stop stops this session\'s doorbell, and this process has none')
    console.log(stopOwn(own, defaultOwnDeps()) ? 'doorbell: stopped this session\'s doorbell' : 'doorbell: this session has no doorbell running')
    return 0
  }
  if (own) {
    const d = defaultOwnDeps()
    if (claimOwn(own, d)) console.error('doorbell: replaced this session\'s earlier doorbell')
    process.on('exit', () => releaseOwn(own, d))
  }
  console.log(STOP_LINE)
  const minutes = Number(flag(argv, 'minutes') ?? '60')
  if (!(minutes > 0)) throw new Error('--minutes is a positive number')
  if (!process.env.PLATFORM_API_URL) {
    const path = flag(argv, 'mcp-config') ?? '.mcp.json'
    const settings = settingsFromMcpConfig(readFileSync(path, 'utf8'), flag(argv, 'server') ?? 'bifrost-platform', process.env, sharedServersText())
    for (const [k, v] of Object.entries(settings)) if (v) process.env[k] = v
  }
  const deps = defaultRuntimeDeps()
  if (!argv.includes('--no-guard-ship')) shipGuardBlocksEvery(deps, GUARD_SHIP_MS)
  const code = await ring(
    { minutes, register: !argv.includes('--no-register'), ringWaiting: argv.includes('--ring-waiting') },
    { deps, out: (l) => console.log(l), now: Date.now },
  )
  const stale = own ? staleLine(own) : undefined
  if (stale) console.log(stale)
  return code
}

/** How often a waiting doorbell sends the machine's new guard refusals. */
const GUARD_SHIP_MS = 5 * 60_000

/**
 * While it waits, the doorbell also sends the lines the agent guard
 * (preflight.js) appended to this machine's block log to the bus
 * (guard.block.recorded), once at start and then every GUARD_SHIP_MS: a
 * doorbell runs in every session on every machine, so no other process has to
 * be kept running for it (2026-11-21, the Foundation seat: who a rule stopped
 * is to be a system record). Several doorbells share the work through a lock
 * beside the log (foundationPost.shipBlocksLocked). It never prints to stdout,
 * which carries the doorbell's own result; a failure is left for the next
 * round. --no-guard-ship turns it off.
 */
function shipGuardBlocksEvery(deps: RuntimeDeps, ms: number): void {
  const ship = async () => {
    try {
      const m = await import('./foundationPost.js')
      await m.shipBlocksLocked(m.defaultBlockLog(), deps, () => {})
    } catch {
      // the next round tries again
    }
  }
  void ship()
  setInterval(() => void ship(), ms).unref()
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`doorbell: ${err instanceof Error ? err.message : String(err)}`)
      process.exit(1)
    },
  )
}
