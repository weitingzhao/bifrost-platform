/**
 * Long waits on the stdio transport (11-station/I88).
 *
 * Claude Code cuts a stdio tool call off after about 300 seconds with no answer
 * (8-4-cadence report 2026-12-07: wait_for_pipeline_run timeout 900 aborted at 300).
 * The shared HTTP transport writes a ping every 15 s (httpServe.ts PING_MS) and is not cut.
 * On stdio a waiting tool therefore waits at most STDIO_WAIT_CAP_SECONDS and returns
 * timed_out; its description already tells the caller to call again in a loop.
 */
export const STDIO_WAIT_CAP_SECONDS = 280

/** Tools whose own default wait is longer than the cap: capped even when the caller sends no timeout. */
export const LONG_DEFAULT_WAITS = new Set(['wait_for_pipeline_run', 'wait_for_shippable'])

/**
 * Only the wait tools are capped: their timeout_seconds is how long this server holds the call. Another tool's
 * timeout_seconds is a parameter it sends to the platform (run_probe_pod: the Job's deadline, answered at
 * once) and is left as the caller gave it.
 */
export function isWaitTool(tool: string): boolean {
  return tool.startsWith('wait_for_')
}

/** The input a handler gets on stdio: a wait tool's timeout_seconds no longer than the cap. */
export function capWaitInput(tool: string, input: unknown): unknown {
  if (!isWaitTool(tool) || !input || typeof input !== 'object') return input
  const got = (input as { timeout_seconds?: unknown }).timeout_seconds
  if (typeof got === 'number') {
    return got > STDIO_WAIT_CAP_SECONDS ? { ...input, timeout_seconds: STDIO_WAIT_CAP_SECONDS } : input
  }
  if (got == null && LONG_DEFAULT_WAITS.has(tool)) return { ...input, timeout_seconds: STDIO_WAIT_CAP_SECONDS }
  return input
}

/** Wraps a tool handler so its wait is capped; the schema is untouched (the cap is a transport limit, not a contract). */
export function capWaitHandler<F extends (...a: unknown[]) => unknown>(tool: string, handler: F): F {
  return ((input: unknown, ...rest: unknown[]) => handler(capWaitInput(tool, input), ...rest)) as F
}
