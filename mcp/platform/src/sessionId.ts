import { AsyncLocalStorage } from 'node:async_hooks'
import os from 'node:os'

/**
 * The calling Codex thread, read per tool call from the request's _meta. Codex starts MCP servers with a
 * short env allowlist (HOME, PATH, SHELL, TMPDIR, USER and a few more), so CODEX_THREAD_ID never reaches
 * this process; it puts its thread id on every tools/call as _meta["x-codex-turn-metadata"].thread_id
 * (also _meta.threadId). Measured 2026-12-04 with codex-cli 0.171.0-alpha: put_brief_note from
 * `codex exec` was refused with "no session id".
 */
const callerThread = new AsyncLocalStorage<{ thread: string; harness: string }>()

/** The Codex thread id in a tool call's _meta, or undefined when the caller is not Codex. */
export function codexThreadOf(meta: unknown): string | undefined {
  if (!meta || typeof meta !== 'object') return undefined
  const turn = (meta as Record<string, unknown>)['x-codex-turn-metadata']
  if (!turn || typeof turn !== 'object') return undefined
  const id = (turn as Record<string, unknown>).thread_id ?? (meta as Record<string, unknown>).threadId
  return typeof id === 'string' && id.trim() ? id.trim() : undefined
}

/**
 * Run fn as the given calling thread (undefined: run as is). harness is the caller's: codex for a thread
 * from a tool call's _meta, or what a shared server's request says (httpServe.ts: X-Bifrost-Harness).
 */
export function asCaller<T>(thread: string | undefined, fn: () => T, harness = 'codex'): T {
  return thread ? callerThread.run({ thread, harness }, fn) : fn()
}

/** The calling thread of the request being handled, if any. */
export function currentCaller(): string | undefined {
  return callerThread.getStore()?.thread
}

/** The harness of the calling thread, if a caller is set. */
export function currentCallerHarness(): string | undefined {
  return callerThread.getStore()?.harness
}

/** Cursor's per-conversation id. A per-request id is not a session. */
const CURSOR_SESSION_KEYS = ['CURSOR_CONVERSATION_ID', 'CURSOR_SESSION_ID'] as const

/**
 * Codex's own thread id. Codex sets it for its thread; a Codex run that a
 * Claude session dispatches inherits that session's CLAUDE_CODE_HOST_SESSION_ID,
 * so the Codex id is read first: the thread is Codex's, not its parent's
 * (TD-577; 2026-11-21, Station asked whether a Codex seat can use the
 * doorbell, and it could not: no key here was Codex's, so it fell back to the
 * hostname and the doorbell refused).
 */
const CODEX_SESSION_KEY = 'CODEX_THREAD_ID'

/**
 * Requester recorded as X-Bifrost-Session.
 * The calling Codex thread from the tool call's _meta, then Codex's thread id in the env, then the Claude host session, then a Cursor conversation
 * id, then the hostname.
 */
export function bifrostSessionId(
  env: NodeJS.ProcessEnv = process.env,
  hostname: () => string = () => os.hostname(),
): string {
  const caller = currentCaller()
  if (caller) return caller
  const codex = env[CODEX_SESSION_KEY]?.trim()
  if (codex) return codex
  const claude = env.CLAUDE_CODE_HOST_SESSION_ID?.trim()
  if (claude) return claude
  for (const key of CURSOR_SESSION_KEYS) {
    const value = env[key]?.trim()
    if (value) return value
  }
  return hostname()
}

/** True when no calling Codex thread, no Codex thread, Claude host session or Cursor conversation id is set. */
export function sessionFellBack(env: NodeJS.ProcessEnv = process.env): boolean {
  if (currentCaller()) return false
  if (env[CODEX_SESSION_KEY]?.trim()) return false
  if (env.CLAUDE_CODE_HOST_SESSION_ID?.trim()) return false
  for (const key of CURSOR_SESSION_KEYS) {
    if (env[key]?.trim()) return false
  }
  return true
}
