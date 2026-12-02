import { queryOptions, useQuery } from '@tanstack/react-query'
import type { ReadEvidence } from '@bifrost/ui/city/observation'
import { engineQueryKey, engineUnreachableText, readEngine } from '@/api/engine'
import { fetchDomainStatus, type DomainStatusResponse } from '../catalog/api/domainStatus'
import { engineServes, type EngineLive } from '@/api/engineLive'
import { useEngineLive } from '@/api/engineLive'

/*
 * Engine switch 1b + 1d (UI / Engine 2026-11-24: one row, the Console line's): Console Status, the shell's verdict
 * strip and Signals share this one reader, so it switches once. On in an environment, the four lights come from
 * GET /engine/v1/domains (bifrost-engine domains.ts passes /api/v1/catalog/status through unchanged) and the evidence
 * is the engine's. Off, the direct read below, unchanged. The engine unreachable is said so, never a quiet fall back.
 */
export const ENGINE_DOMAINS_PATH = '/engine/v1/domains'

/** Whether this environment reads the domains through the engine (its live answer lists the route); unknown is the direct read. */
export const engineDomainsOn = (live: EngineLive | null | undefined): boolean => engineServes(live, ENGINE_DOMAINS_PATH)

/**
 * The lights alone (parts=domains, about 6.5 KB of the ~240 KB whole): for a view that reads only each domain's four
 * lights (the verdict strip), not the map's inventory and references (Console Status and the City read the whole).
 */
export const LIGHTS_ONLY = 'domains'

/** Same raw cache shape as Console Status; no CI, data, mailbox or client health verdict. `parts` as the platform takes it. */
export function domainStatusObservationOptions(parts?: string) {
  return queryOptions({
    queryKey: ['status', 'domain-status', ...(parts ? [parts] : [])] as const,
    queryFn: async ({ signal }) => {
      const data = await fetchDomainStatus({ signal, ...(parts ? { parts } : {}) })
      signal.throwIfAborted()
      return data
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
  })
}

/** The engine's answer: the platform's response unchanged, with the engine's evidence of that read. */
export type EngineDomainStatus = { data: DomainStatusResponse; evidence: ReadEvidence }

/**
 * Through the engine: another key (['engine', …]), so one cache never mixes the two sources and an epoch change drops it.
 * `parts` as the platform takes it (the engine passes it on); none, the whole status (the City's read).
 */
export function engineDomainStatusOptions(parts?: string) {
  return queryOptions({
    queryKey: engineQueryKey(ENGINE_DOMAINS_PATH, parts ? { parts } : undefined),
    queryFn: async ({ signal }): Promise<EngineDomainStatus> => {
      const a = await readEngine<DomainStatusResponse>(ENGINE_DOMAINS_PATH, { signal, ...(parts ? { query: { parts } } : {}) })
      signal.throwIfAborted()
      if (!a.reached) throw new Error(engineUnreachableText(a))
      const evidence = a.evidence[0]
      if (a.data == null || !Array.isArray(a.data.domains)) {
        throw new Error('domain status (engine): ' + (evidence?.detail ?? 'incomplete answer; the lights are not known'))
      }
      return { data: a.data, evidence }
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
  })
}

// Existing Signals display window, not a domain health rule. Old sources never become fresh on retry.
/** The refresh deadline the route gives: its at plus fresh_within_seconds; unknown where it gives none. */
const expiryOf = (evaluatedAt: string | undefined, freshWithinSeconds: number | undefined): string | undefined => {
  const evaluated = evaluatedAt ? Date.parse(evaluatedAt) : NaN
  return Number.isFinite(evaluated) && freshWithinSeconds != null && freshWithinSeconds > 0
    ? new Date(evaluated + freshWithinSeconds * 1000).toISOString() : undefined
}

/** Read evidence is separate from the unmodified authoritative response and its four lights. `parts`: see LIGHTS_ONLY. */
export function useDomainStatusObservation(parts?: string) {
  const engineLive = useEngineLive()
  const viaEngine = engineDomainsOn(engineLive.data)
  const direct = useQuery({ ...domainStatusObservationOptions(parts), enabled: !viaEngine })
  const engine = useQuery({ ...engineDomainStatusOptions(parts), enabled: viaEngine })

  if (viaEngine) {
    const received = engine.error ? engine.errorUpdatedAt : engine.dataUpdatedAt
    const held = engine.data
    const evidence: ReadEvidence | undefined = !received ? undefined : engine.error
      ? { source: held?.evidence.source ?? ENGINE_DOMAINS_PATH, outcome: 'error', receivedAt: new Date(received).toISOString(), detail: engine.error.message }
      : held ? { ...held.evidence, expiresAt: held.evidence.expiresAt ?? expiryOf(held.data.at, held.data.fresh_within_seconds) } : undefined
    return { ...engine, data: held?.data, evidence }
  }

  const received = direct.error ? direct.errorUpdatedAt : direct.dataUpdatedAt
  const evaluatedAt = direct.data?.at
  const evidence: ReadEvidence | undefined = received ? {
    source: '/api/v1/catalog/status',
    outcome: direct.error ? 'error' : 'read',
    receivedAt: new Date(received).toISOString(),
    evaluatedAt,
    expiresAt: expiryOf(evaluatedAt, direct.data?.fresh_within_seconds),
    detail: direct.error?.message,
  } : undefined
  return { ...direct, evidence }
}
