import { queryOptions, useQuery } from '@tanstack/react-query'
import { serverFetch } from '@/api/serverContact'

/*
 * Whether this environment has the UI engine, and which reads it serves, as the engine itself says on
 * GET /engine/v1/live (no token, no platform read behind it). Only a JSON answer with live === true counts: where
 * no engine runs, the Console's nginx answers that path with its own HTML page and status 200. Each view asks for
 * the route or the ?read= name it needs; one that is not listed reads the platform directly, as before.
 */

export type EngineLive = { routes: readonly string[]; listed: Readonly<Record<string, readonly string[]>> }

export const ENGINE_LIVE_PATH = '/engine/v1/live'

/** The engine's own answer, or null when this environment has none (or the answer is not the engine's). */
export function parseEngineLive(body: unknown): EngineLive | null {
  if (typeof body !== 'object' || body === null) return null
  const b = body as { live?: unknown; reads?: { routes?: unknown; listed?: unknown } }
  if (b.live !== true) return null
  const routes = Array.isArray(b.reads?.routes) ? b.reads.routes.filter((r): r is string => typeof r === 'string') : []
  const listed: Record<string, string[]> = {}
  const raw = b.reads?.listed
  if (raw && typeof raw === 'object') {
    for (const [group, names] of Object.entries(raw as Record<string, unknown>)) {
      if (Array.isArray(names)) listed[group] = names.filter((n): n is string => typeof n === 'string')
    }
  }
  return { routes, listed }
}

export async function fetchEngineLive(signal?: AbortSignal): Promise<EngineLive | null> {
  const r = await serverFetch(ENGINE_LIVE_PATH, signal ? { signal } : undefined)
  if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return null
  try {
    return parseEngineLive(await r.json())
  } catch {
    return null
  }
}

export const engineLiveQuery = queryOptions({
  queryKey: ['engine-live'] as const,
  queryFn: ({ signal }) => fetchEngineLive(signal),
  staleTime: 5 * 60_000,
  retry: false,
})

/** The engine's answer for this environment; data is undefined while it is read, null where there is no engine. */
export const useEngineLive = () => useQuery(engineLiveQuery)

/** Whether the engine serves this route (`/engine/v1/…`), or, given a group, this ?read= name in it. */
export function engineServes(live: EngineLive | null | undefined, route: string, read?: string): boolean {
  if (!live) return false
  if (read === undefined) return live.routes.includes(route)
  const group = route.replace(/^\/engine\/v1\//, '').split('/')[0] ?? ''
  return (live.listed[group] ?? []).includes(read)
}
