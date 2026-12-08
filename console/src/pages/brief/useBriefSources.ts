import { type UseQueryResult, useQueries } from '@tanstack/react-query'
import { pageRead } from '@/api/briefReads'
import { parseMcpDirectory } from '@/api/governanceMcp'
import { type AnyBriefRead, briefReadList } from './briefReadList'
import type { BriefSources, Read } from './briefModel'
import type { BriefSpec } from './briefSpec'
import type { BriefPlan } from './briefText'
import { LIVE_REFRESH_MS } from './liveActivity'

/*
 * The page's half of briefReadList: one query per read, through the engine, with the keys and staleness the page has
 * always used. readBriefSources is the text face's half of the same list.
 */

/** Where the page keeps a stricter check than the text face: the MCP tools page's own parser (fail closed on drift). */
const PAGE_PARSE: Partial<Record<AnyBriefRead['key'], (body: unknown) => unknown>> = { mcpTools: parseMcpDirectory }

export function readOf<T>(q: { data?: T; error: unknown; isError: boolean }): Read<T> | undefined {
  if (q.data !== undefined) return { ok: true, data: q.data }
  if (q.isError) return { ok: false, reason: q.error instanceof Error ? q.error.message : String(q.error) }
  return undefined
}

export type BriefReads = {
  /** The list's sources as the page has them now (absent fields: not read by this recipe); prodRecords and the
   *  reads outside the list are the page's to add. */
  sources: Omit<BriefSources, 'prodRecords'>
  /** Whether a read the page waits for is still being read. */
  waiting: boolean
  /** A read's query, by its BriefSources field (data, error, dataUpdatedAt). */
  query: (key: AnyBriefRead['key']) => UseQueryResult<unknown>
  /** A read's source, derived from what is cached (the CI targets from the CI line's ledger); undefined while unread. */
  read: <K extends AnyBriefRead['key']>(key: K) => BriefSources[K] | undefined
}

export function useBriefSources(spec: BriefSpec, plan: BriefPlan): BriefReads {
  const list = briefReadList(spec, plan)
  const results = useQueries({
    queries: list.map(r => ({
      queryKey: r.page.key,
      queryFn: ({ signal }: { signal: AbortSignal }) => pageRead(r, signal, PAGE_PARSE[r.key] ?? r.parse),
      enabled: r.page.on ?? r.on,
      staleTime: r.page.staleTime,
      ...(r.page.retry !== undefined ? { retry: r.page.retry } : {}),
      ...(r.page.poll ? { refetchInterval: LIVE_REFRESH_MS, refetchIntervalInBackground: false } : {}),
    })),
  })
  const at = (key: AnyBriefRead['key']) => list.findIndex(r => r.key === key)
  const derived = (i: number): Read<unknown> | undefined => {
    const r = list[i]!
    const x = readOf(results[i]!)
    return x?.ok && r.derive ? { ok: true, data: r.derive(x.data) } : x
  }
  const sources: Record<string, Read<unknown> | undefined> = {}
  list.forEach((r, i) => {
    if (!r.on) {
      if (r.off) sources[r.key] = r.off
      return
    }
    sources[r.key] = derived(i) ?? (r.page.meanwhile ? { ok: false, reason: `still reading ${r.page.meanwhile}; the page fills it in when it comes` } : undefined)
  })
  const waiting = list.some((r, i) => (r.page.holds ?? r.page.on ?? r.on) && results[i]!.isPending)
  return {
    sources: sources as unknown as BriefReads['sources'],
    waiting,
    query: key => results[at(key)]!,
    read: key => derived(at(key)) as never,
  }
}
