import { queryOptions } from '@tanstack/react-query'
import { authedFetch, parseError } from '@/api/client'
import { engineQueryKey, engineUnreachableText, readEngine } from '@/api/engine'
import { engineServes, type EngineLive } from '@/api/engineLive'
import { fetchDomainPage, type DomainPage, type DomainStatusResponse } from './domainStatus'

/*
 * The two catalog reads that list domains and what each owns, shared by every reader so one page never reads them
 * twice: through the engine where it serves the route (its live answer lists it), else the platform directly. An
 * engine that cannot be reached is said so, never a quiet fall back. The engine passes the platform's answers through.
 */

export const ENGINE_DOMAINS_PATH = '/engine/v1/domains'
export const ENGINE_DISTRICT_PATH = '/engine/v1/district'

export const engineDistrictOn = (live: EngineLive | null | undefined): boolean => engineServes(live, ENGINE_DISTRICT_PATH)
const engineDomainsServed = (live: EngineLive | null | undefined): boolean => engineServes(live, ENGINE_DOMAINS_PATH)

/** The data of one engine read, or the engine's reason. */
async function engineData<T>(model: string | null, path: string, query: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const a = await readEngine<T>(path, { query, ...(signal ? { signal } : {}) })
  if (!a.reached) throw new Error(engineUnreachableText(a))
  if (model != null && a.model !== model) throw new Error(`engine ${model}: not a v1 ${model} answer`)
  if (a.data == null) {
    const why = a.evidence.filter(e => e.outcome !== 'read').map(e => `${e.source}: ${e.detail ?? e.outcome}`).join('; ')
    throw new Error(`engine ${model ?? path}: ${why || 'no data'}`)
  }
  return a.data
}

/** What one domain owns (GET /catalog/domain?id=), through the engine's district read where it serves it. */
export async function readDomainHoldings(id: string, viaEngine: boolean, signal?: AbortSignal): Promise<DomainPage> {
  if (!viaEngine) return fetchDomainPage(id)
  return (await engineData<{ holdings: DomainPage }>('district', ENGINE_DISTRICT_PATH, { id }, signal)).holdings
}

/** One domain's holdings: the key City's districts use, so City and every other reader share one read per domain. */
export function domainHoldingsQuery(id: string, viaEngine: boolean) {
  return queryOptions({
    queryKey: viaEngine ? engineQueryKey(ENGINE_DISTRICT_PATH, { id }) : (['catalog', 'domain', id] as const),
    queryFn: ({ signal }) => readDomainHoldings(id, viaEngine, signal),
  })
}

/**
 * The domains and their lights only (GET /catalog/status?parts=domains, ~6.5 KB against ~240 KB for the whole status),
 * for readers that need which domains there are and nothing of the inventory. A platform that predates `parts` answers
 * the whole status, which carries the same domains.
 */
export async function readDomainLamps(viaEngine: boolean, signal?: AbortSignal): Promise<DomainStatusResponse> {
  let v: DomainStatusResponse
  if (viaEngine) v = await engineData<DomainStatusResponse>(null, ENGINE_DOMAINS_PATH, { parts: 'domains' }, signal)
  else {
    const r = await authedFetch('domain lamps', '/api/v1/catalog/status?parts=domains', { signal })
    if (!r.ok) throw await parseError('domain lamps', r)
    v = (await r.json()) as DomainStatusResponse
  }
  if (v == null || !Array.isArray(v.domains)) throw new Error('domain lamps: incomplete answer; the domains are not known')
  return v
}

export function domainLampsQuery(live: EngineLive | null | undefined) {
  const viaEngine = engineDomainsServed(live)
  return queryOptions({
    // Own key: useDomainStatusObservation(LIGHTS_ONLY) caches { data, evidence } under engineQueryKey(path, { parts }),
    // this caches the bare response; one key for both crashed whichever reader came second (STG Crew, 2026-12-03).
    queryKey: viaEngine ? ([...engineQueryKey(ENGINE_DOMAINS_PATH, { parts: 'domains' }), 'lamps'] as const) : (['catalog', 'status', 'domains'] as const),
    queryFn: ({ signal }) => readDomainLamps(viaEngine, signal),
  })
}
