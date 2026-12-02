/**
 * An MCP server that runs older MCP code than the checkout it was started
 * from now holds leaves, so the host starts it again with the new code: a
 * long session otherwise keeps the tools and fixes of its first hour
 * (codeStamp.ts says how many commits behind). The host restarts a server
 * that has exited at its next call to it (Claude Code: checked 2026-12-02).
 *
 * It leaves only when no tool call is being handled (a wait_* tool counts
 * while it waits) and none ended in the last IDLE_MS, so no answer is lost.
 * On by default in a Claude session; MCP_AUTO_RELOAD=on turns it on for
 * another harness, off turns it off.
 */
import { harnessOf, inFlight } from './toolContext.js'
import { defaultStampDeps, staleCount, type StampDeps } from './codeStamp.js'

export const CHECK_MS = 60_000
export const IDLE_MS = 30_000

export interface ReloadDeps {
  stale: () => number
  busy: () => { running: number; lastDone: number }
  now: () => number
  exit: (why: string) => void
}

/** Whether the server should leave now. */
export function shouldLeave(d: ReloadDeps): string | undefined {
  const { running, lastDone } = d.busy()
  if (running > 0 || d.now() - lastDone < IDLE_MS) return undefined
  const n = d.stale()
  return n > 0 ? `${n} commit(s) changed mcp/platform/src since this server started` : undefined
}

export function reloadEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = env.MCP_AUTO_RELOAD?.trim().toLowerCase()
  if (v === 'off') return false
  if (v === 'on') return true
  return harnessOf(env) === 'claude'
}

/** Checks every CHECK_MS and leaves when shouldLeave says so. */
export function startReloadWatch(session: string, env: NodeJS.ProcessEnv = process.env, stamp: StampDeps = defaultStampDeps()): void {
  if (!reloadEnabled(env)) return
  const d: ReloadDeps = {
    stale: () => staleCount(session, stamp),
    busy: inFlight,
    now: Date.now,
    exit: (why) => {
      process.stderr.write(`mcp: leaving to reload newer code (${why})\n`)
      process.exit(0)
    },
  }
  setInterval(() => {
    const why = shouldLeave(d)
    if (why) d.exit(why)
  }, CHECK_MS).unref()
}
