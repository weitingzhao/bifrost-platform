import { useQuery, useQueryClient } from '@tanstack/react-query'
import { authedFetch } from '@/api/client'
import { pageRead } from '@/api/briefReads'
import { serverFetch } from '@/api/serverContact'
import type { Change, PageHost } from 'bifrost-sdk'
import { type Connection, connectionsAfter } from 'bifrost-sdk/agents'
import { HOOKS_READ } from './briefReadList'
import { here } from './here'
import { CHANGES_PATH, CHANGES_READ, standWith } from './widgetChanges'
import type { ReadDef } from './briefReadList'
import { type ViewReads, readViewReadsBy } from './plugged'

/** What agents read of the Lobby, for the SDK's own Agent reads (plugged.ts agentReadsOf): the platform's count of #brief
 *  blocks read, by harness, over the last 7 whole days (api/internal/evalreadings/viewreads.go). */
export const AGENT_READS_READ: ReadDef<ViewReads> = { label: 'agent reads', engine: { group: 'bus', name: 'evaluation', params: { name: 'brief_block_reads', days: '7' } }, parse: b => b as ViewReads }
readViewReadsBy(() => pageRead(AGENT_READS_READ))

/** The query the widgets' changes are read under, the Lobby's own. */
export const CHANGES_KEY = ['scope', 'widget-changes'] as const

/** What calls did to the widgets, and a person's word on it, kept by the Lobby, which writes who and when. */
export function usePlugs(): ReturnType<NonNullable<PageHost['usePlugs']>> {
  const client = useQueryClient()
  const q = useQuery({ queryKey: CHANGES_KEY, queryFn: ({ signal }) => pageRead(CHANGES_READ, signal), staleTime: 60_000, refetchInterval: 60_000, retry: false })
  // What was put in stands before the address is read: a system put in is a domain it may name (sdk-audit m_01M9J4H5D3, 1).
  if (q.data) standWith(q.data)
  // The list the widgets' skill and hook read (agents.mjs), made with this build (told.ts), and whether a session has them.
  const list = useQuery({ queryKey: ['scope', 'widgets-told'], queryFn: async ({ signal }) => {
    const r = await serverFetch(`${here()}widgets.json`, { signal })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return new Set((await r.json() as { id: string }[]).map(w => w.id))
  }, staleTime: Infinity, retry: false })
  const hosts = useQuery({ queryKey: HOOKS_READ.page.key, queryFn: ({ signal }) => pageRead(HOOKS_READ, signal), staleTime: 60_000, retry: false })
  const told = (kind: 'skill' | 'hook', name: string) => (!hosts.data ? null : hosts.data.hosts?.some(h => !h.stale && (kind === 'skill' ? h.skills : h.hooks)?.includes(name)) ? list.data ?? null : `No session here has the ${kind} yet`)
  const put = async ({ n, words, did, id, before, after, checks, of, at }: Change) => {
    try { await authedFetch('Plugins', CHANGES_PATH, { method: 'POST', body: JSON.stringify({ n, words, did, id, before, after, checks, ...(of ? { of } : {}) }) }) }
    catch (e) { return e instanceof Error ? e.message : String(e) }
    client.setQueryData<Change[]>(CHANGES_KEY, was => [...(was ?? []), { n, words, did, id, before, after, checks, ...(of ? { of } : {}), at, by: 'you' }])
    void client.invalidateQueries({ queryKey: CHANGES_KEY })
    return null
  }
  return { changes: q.data ?? [], ...(q.data ? { read: true } : {}), put, told: { skill: told('skill', 'widgets'), hook: told('hook', 'widget-hint') } }
}

const NONE: readonly Connection[] = []
/** The other applications connected here; null until they are read, and none where they cannot be (nobody is signed in). */
export function useConnections(): readonly Connection[] | null {
  const q = useQuery({ queryKey: CHANGES_KEY, queryFn: ({ signal }) => pageRead(CHANGES_READ, signal), staleTime: 60_000, refetchInterval: 60_000, retry: false, select: connectionsAfter })
  return q.data ?? (q.isError ? NONE : null)
}
