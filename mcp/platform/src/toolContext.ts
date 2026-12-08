import { AsyncLocalStorage } from 'node:async_hooks'
import { asCaller, codexThreadOf, currentCallerHarness } from './sessionId.js'
import { recordTool } from './toolRegistry.js'

/**
 * Which MCP tool and which harness a platform request comes from (MCP plan A, standard 1: every call can be
 * counted per tool and per agent). Every tool handler runs inside `toolScope`, so platformClient can name
 * the tool on each request it makes for it (X-Bifrost-MCP-Tool) next to the harness (X-Bifrost-Harness).
 */
const scope = new AsyncLocalStorage<string>()

export function currentTool(): string | undefined {
  return scope.getStore()
}

export function toolScope<T>(name: string, fn: () => T): T {
  return scope.run(name, fn)
}

/**
 * The abort signal of the tool call being handled: the SDK aborts it when the client cancels the call
 * (notifications/cancelled; httpServe.ts sends one when a shared-mode client hangs up). platformClient
 * passes it to every fetch and `pause` stops on it, so a cancelled wait stops polling the platform.
 */
const signals = new AsyncLocalStorage<AbortSignal | undefined>()

export function currentSignal(): AbortSignal | undefined {
  return signals.getStore()
}

export function signalScope<T>(signal: AbortSignal | undefined, fn: () => T): T {
  return signals.run(signal, fn)
}

/** setTimeout as a promise that rejects with the signal's reason when the current call is cancelled. */
export function pause(ms: number, signal: AbortSignal | undefined = currentSignal()): Promise<void> {
  if (!signal) return new Promise<void>((resolve) => setTimeout(resolve, ms))
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** claude, codex or other (the platform counts only these three), from the caller and keys bifrostSessionId reads. */
export function harnessOf(env: NodeJS.ProcessEnv = process.env): string {
  const caller = currentCallerHarness()
  if (caller) return caller
  if (env.CODEX_THREAD_ID?.trim()) return 'codex'
  const host = env.CLAUDE_CODE_HOST_SESSION_ID?.trim() ?? ''
  if (host.startsWith('codex-')) return 'codex'
  if (host) return 'claude'
  return 'other'
}

let running = 0
let lastDone = Date.now()

/** How many tool calls are being handled now, and when the last one ended (ms). */
export function inFlight(): { running: number; lastDone: number } {
  return { running, lastDone }
}

type Registrar = { tool: (...a: unknown[]) => unknown; registerTool: (...a: unknown[]) => unknown }

/** Wrap a server's tool and registerTool so each handler (the last argument) runs inside its tool's scope, as its Codex caller when _meta names one. */
export function scopeToolHandlers(server: unknown): void {
  const s = server as Registrar
  for (const method of ['tool', 'registerTool'] as const) {
    const original = s[method].bind(s)
    s[method] = (...args: unknown[]) => {
      const name = String(args[0])
      const desc = method === 'tool' ? args[1] : (args[1] as { description?: unknown } | undefined)?.description
      const shape = method === 'tool' ? args[2] : (args[1] as { inputSchema?: unknown } | undefined)?.inputSchema
      const params = shape && typeof shape === 'object' && typeof shape !== 'function' ? Object.keys(shape as object) : []
      recordTool(name, typeof desc === 'string' ? desc : '', params)
      const last = args.length - 1
      const handler = args[last]
      if (typeof handler === 'function') {
        args[last] = (...h: unknown[]) => {
          const done = () => {
            running--
            lastDone = Date.now()
          }
          running++
          let out: unknown
          try {
            // The SDK passes the request extra (with _meta) as the handler's last argument.
            const extra = h[h.length - 1] as { _meta?: unknown; signal?: unknown } | undefined
            const thread = codexThreadOf(extra?._meta)
            const signal = extra?.signal instanceof AbortSignal ? extra.signal : undefined
            out = asCaller(thread, () =>
              signalScope(signal, () => toolScope(name, () => (handler as (...x: unknown[]) => unknown)(...h))),
            )
          } catch (err) {
            done()
            throw err
          }
          if (out instanceof Promise) return out.finally(done)
          done()
          return out
        }
      }
      return strictInput(name, original(...args))
    }
  }
}

type ObjectSchema = { shape?: Record<string, unknown>; strict?: (message?: string) => unknown }

/**
 * Refuse a call that names a parameter the tool does not take. The SDK's object schemas drop unknown keys, so a
 * misspelled parameter was a silent no-op (2026-12-04: get_ledger with lane returned every line; send_message
 * with text sent a letter with an empty body). The error names the key and lists the ones the tool takes.
 */
export function strictInput<T>(name: string, tool: T): T {
  const t = tool as { inputSchema?: ObjectSchema } | undefined
  const schema = t?.inputSchema
  if (!schema || typeof schema.strict !== 'function' || !schema.shape) return tool
  const keys = Object.keys(schema.shape)
  t!.inputSchema = schema.strict(keys.length ? `unknown parameter: ${name} takes ${keys.join(', ')}` : `${name} takes no parameters`) as ObjectSchema
  return tool
}
