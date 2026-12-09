import { queryOptions, useQuery } from '@tanstack/react-query'
import { serverFetch } from '@/api/serverContact'

/*
 * Whether this environment has the UI engine, and which reads it serves, as the engine itself says on
 * GET /engine/v1/live (no token, no platform read behind it). Four states, one helper (engineLiveState):
 *   loading  not answered yet (retries included): a view waits, it reads neither way
 *   absent   no engine here: 404 or any other 4xx, the Console's nginx HTML page (status 200), or JSON whose
 *            live is not true. A view reads the platform directly, as before.
 *   down     an engine should be here and did not answer: network error, timeout, 5xx, or a JSON answer that does
 *            not parse, after short retries. The engine still owns every read (engineServes is true), so each
 *            view reads through it and says "UI engine not reached" with the reason; platform data is never
 *            shown in its place, labelled or not.
 *   live     the engine's own list of routes and ?read= names.
 */

export type EngineLive = {
  routes: readonly string[]
  listed: Readonly<Record<string, readonly string[]>>
  /** What each read takes, as the engine lists it (reads.params[group][read]): each parameter's pattern (the whole
   *  value must match) and whether it is required. A read the engine lists here answers 400 to any other parameter.
   *  Absent from an engine that predates the list. */
  params?: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, EngineParam>>>>>>
  /** Set when the engine did not answer: why (the state is down). */
  down?: string
}

export type EngineParam = { pattern?: string; required?: boolean }

export type EngineLiveState = 'loading' | 'absent' | 'down' | 'live'

export const ENGINE_LIVE_PATH = '/engine/v1/live'

/** Waits between tries of a live read that got no answer, then how long one try may take. */
export const ENGINE_LIVE_RETRY: { delaysMs: readonly number[]; timeoutMs: number } = { delaysMs: [300, 1000, 2000], timeoutMs: 5000 }

/** The words every view shows when the engine did not answer. */
export const engineNotReachedText = (reason: string): string => `UI engine not reached: ${reason}`

/** The engine's own answer, or null when this environment has none (or the answer is not the engine's). */
export function parseEngineLive(body: unknown): EngineLive | null {
  if (typeof body !== 'object' || body === null) return null
  const b = body as { live?: unknown; reads?: { routes?: unknown; listed?: unknown; params?: unknown } }
  if (b.live !== true) return null
  const routes = Array.isArray(b.reads?.routes) ? b.reads.routes.filter((r): r is string => typeof r === 'string') : []
  const listed: Record<string, string[]> = {}
  const raw = b.reads?.listed
  if (raw && typeof raw === 'object') {
    for (const [group, names] of Object.entries(raw as Record<string, unknown>)) {
      if (Array.isArray(names)) listed[group] = names.filter((n): n is string => typeof n === 'string')
    }
  }
  const params: Record<string, Record<string, Record<string, EngineParam>>> = {}
  const rawParams = b.reads?.params
  if (rawParams && typeof rawParams === 'object') {
    for (const [group, reads] of Object.entries(rawParams as Record<string, unknown>)) {
      if (!reads || typeof reads !== 'object') continue
      params[group] = {}
      for (const [read, names] of Object.entries(reads as Record<string, unknown>)) {
        if (!names || typeof names !== 'object') continue
        const takes: Record<string, EngineParam> = {}
        for (const [name, p] of Object.entries(names as Record<string, unknown>)) {
          const o = (p && typeof p === 'object' ? p : {}) as { pattern?: unknown; required?: unknown }
          takes[name] = { ...(typeof o.pattern === 'string' ? { pattern: o.pattern } : {}), ...(typeof o.required === 'boolean' ? { required: o.required } : {}) }
        }
        params[group][read] = takes
      }
    }
  }
  return Object.keys(params).length ? { routes, listed, params } : { routes, listed }
}

/**
 * The parameters to send a read: where the engine lists what the read takes, only those (it answers 400 to the rest,
 * 事故 2026-12-04 PROD: two plan blocks read nothing); a parameter it does not list is left out (left). A parameter it
 * lists whose value its pattern does not match is refused, never dropped: dropping a filter (name=) widens the read to
 * everything without a word (12-08: 17 reading names, the evaluation read came back whole and timed out). An engine with
 * no list: all of them.
 */
export function paramsTheEngineTakes(live: EngineLive | null | undefined, group: string, read: string, params: Record<string, string>): { take: Record<string, string>; left: string[]; refused: { name: string; pattern: string }[] } {
  const takes = live?.params?.[group]?.[read]
  if (!takes) return { take: params, left: [], refused: [] }
  const take: Record<string, string> = {}
  const left: string[] = []
  const refused: { name: string; pattern: string }[] = []
  for (const [k, v] of Object.entries(params)) {
    const p = takes[k]
    if (p == null) { left.push(k); continue }
    let fits = true
    if (p.pattern) {
      // The engine's rule: the whole value matches the pattern. A pattern this browser cannot compile is left to the engine.
      try { fits = new RegExp(p.pattern).exec(v)?.[0] === v } catch { fits = true }
    }
    if (fits) take[k] = v
    else refused.push({ name: k, pattern: p.pattern! })
  }
  return { take, left, refused }
}

/** An engine that did not answer, and why. */
export const engineDown = (reason: string): EngineLive => ({ routes: [], listed: {}, down: reason })

type Try = { live: EngineLive | null } | { down: string }

async function tryLive(signal?: AbortSignal): Promise<Try> {
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), ENGINE_LIVE_RETRY.timeoutMs)
  const onAbort = () => timeout.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    let r: Response
    try {
      r = await serverFetch(ENGINE_LIVE_PATH, { signal: timeout.signal })
    } catch (e) {
      if (signal?.aborted) throw e
      return { down: timeout.signal.aborted ? `no answer within ${ENGINE_LIVE_RETRY.timeoutMs / 1000} s` : e instanceof Error ? e.message : String(e) }
    }
    if (r.status >= 500) return { down: `HTTP ${r.status}` }
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return { live: null }
    try {
      return { live: parseEngineLive(await r.json()) }
    } catch {
      return { down: `HTTP ${r.status}, the answer is not JSON` }
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (ms <= 0) { resolve(); return }
  const stop = () => { clearTimeout(timer); reject(signal?.reason ?? new Error('aborted')) }
  const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve() }, ms)
  signal?.addEventListener('abort', stop, { once: true })
})

/** The engine's answer: its list, null where there is none, or engineDown(reason) when it did not answer after retries. */
export async function fetchEngineLive(signal?: AbortSignal): Promise<EngineLive | null> {
  for (let attempt = 0; ; attempt++) {
    const t = await tryLive(signal)
    if ('live' in t) return t.live
    const wait = ENGINE_LIVE_RETRY.delaysMs[attempt]
    if (wait === undefined) return engineDown(t.down + (attempt > 0 ? ` (${attempt + 1} tries)` : ''))
    await pause(wait, signal)
  }
}

const DOWN_RECHECK_MS = 30_000

export const engineLiveQuery = queryOptions({
  queryKey: ['engine-live'] as const,
  queryFn: ({ signal }) => fetchEngineLive(signal),
  // A down engine is asked again soon, so views go back to it once it answers; a live or absent answer holds.
  staleTime: query => (query.state.data?.down !== undefined ? DOWN_RECHECK_MS : 5 * 60_000),
  refetchInterval: query => (query.state.data?.down !== undefined ? DOWN_RECHECK_MS : false),
  retry: false,
})

/** The four states of an answer (undefined: not read yet). */
export function engineLiveState(live: EngineLive | null | undefined): EngineLiveState {
  if (live === undefined) return 'loading'
  if (live === null) return 'absent'
  return live.down !== undefined ? 'down' : 'live'
}

/**
 * The engine's answer for this environment: data is undefined while it is read, null where there is no engine, and
 * carries `down` when the engine did not answer; state names which of the four it is.
 */
export const useEngineLive = () => {
  const q = useQuery(engineLiveQuery)
  return Object.assign(q, { state: engineLiveState(q.data), downReason: q.data?.down })
}

/**
 * Whether the engine serves this route (`/engine/v1/…`), or, given a group, this ?read= name in it. A down engine
 * serves every read: the read goes to it and fails with its reason, never to the platform.
 */
export function engineServes(live: EngineLive | null | undefined, route: string, read?: string): boolean {
  if (!live) return false
  if (live.down !== undefined) return true
  if (read === undefined) return live.routes.includes(route)
  const group = route.replace(/^\/engine\/v1\//, '').split('/')[0] ?? ''
  return (live.listed[group] ?? []).includes(read)
}
