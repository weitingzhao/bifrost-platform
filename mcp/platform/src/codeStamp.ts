/**
 * Which code this session's MCP server runs, and whether the checkout it was
 * started from has moved on since. An MCP server loads its tools once, at
 * the session's start; tools and parameters that land later are not there
 * until the server is restarted, and nothing said so (a session could not
 * pass report_status's wait for that reason).
 *
 * The server writes the commit it started from to
 * ~/.cache/bifrost-mcp/<session>.json. The doorbell, which every session runs
 * from the current checkout each time it is armed, reads it and says how many
 * commits since then changed mcp/platform/src: a restart of the MCP server
 * picks them up.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface StampDeps {
  dir: string
  /** The repository the MCP code is in. */
  repo: string
  git: (args: string[]) => string
  read: (path: string) => string | undefined
  write: (path: string, text: string) => void
}

export function defaultStampDeps(): StampDeps {
  const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
  const dir = join(homedir(), '.cache', 'bifrost-mcp')
  return {
    dir,
    repo,
    git: (args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(),
    read: (p) => {
      try {
        return readFileSync(p, 'utf8')
      } catch {
        return undefined
      }
    },
    write: (p, t) => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(p, t)
    },
  }
}

const SAFE = /^[A-Za-z0-9_-]{1,120}$/
const SHA = /^[0-9a-f]{7,40}$/

function stampFile(d: StampDeps, session: string): string | undefined {
  return SAFE.test(session) ? join(d.dir, `${session}.json`) : undefined
}

/**
 * Whether this process is the session's own MCP server and may stamp it. A
 * server a test spawns (node --test sets NODE_TEST_CONTEXT, vitest sets
 * VITEST) or one that only dumps its tool list (MCP_DUMP_TOOLS, npm run
 * gen:tools; MCP_DUMP_TOOL_TEXT, the tool text platform-api asks for)
 * inherits the session's id from the shell it runs in; its stamp would
 * name a test checkout's commit as the session's.
 */
export function stampsSession(env: NodeJS.ProcessEnv = process.env): boolean {
  return !env.NODE_TEST_CONTEXT && !env.VITEST && !env.MCP_DUMP_TOOLS && !env.MCP_DUMP_TOOL_TEXT
}

/** Records the commit this MCP server started from; a failure is silent (the doorbell then says nothing). */
export function writeStamp(session: string, d: StampDeps = defaultStampDeps()): void {
  const file = stampFile(d, session)
  if (!file) return
  try {
    const sha = d.git(['rev-parse', 'HEAD'])
    if (SHA.test(sha)) d.write(file, JSON.stringify({ sha, at: new Date().toISOString() }))
  } catch {
    // no git, no stamp
  }
}

/**
 * One line when this session's MCP server runs older MCP code than the
 * checkout now holds, else undefined.
 */
/** How many commits changed mcp/platform/src since this session's server started (0 when unknown). */
export function staleCount(session: string, d: StampDeps = defaultStampDeps()): number {
  const file = stampFile(d, session)
  const text = file ? d.read(file) : undefined
  if (!text) return 0
  try {
    const sha = String((JSON.parse(text) as { sha?: unknown }).sha ?? '')
    if (!SHA.test(sha)) return 0
    const out = d.git(['log', '--format=%h', `${sha}..HEAD`, '--', 'mcp/platform/src'])
    return out === '' ? 0 : out.split('\n').length
  } catch {
    return 0
  }
}

export function staleLine(session: string, d: StampDeps = defaultStampDeps()): string | undefined {
  const file = stampFile(d, session)
  const text = file ? d.read(file) : undefined
  if (!text) return undefined
  let sha = ''
  try {
    sha = String((JSON.parse(text) as { sha?: unknown }).sha ?? '')
  } catch {
    return undefined
  }
  if (!SHA.test(sha)) return undefined
  try {
    const out = d.git(['log', '--format=%h', `${sha}..HEAD`, '--', 'mcp/platform/src'])
    const n = out === '' ? 0 : out.split('\n').length
    if (n === 0) return undefined
    return `doorbell: this session's MCP server runs ${sha.slice(0, 9)}; ${n} commit(s) since changed mcp/platform/src: restart the MCP server to use them`
  } catch {
    return undefined
  }
}
