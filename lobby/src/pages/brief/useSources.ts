import { useQuery, useQueryClient } from '@tanstack/react-query'
import { authedFetch } from '@/api/client'
import type { PageHost } from 'bifrost-sdk'
import type { Answered, Given } from 'bifrost-sdk/agents'
import { CHANGES_KEY } from './usePlugs'

/** What the platform has to give, as the Lobby's server reads it from the platform with the reader's own sign-in
 *  (gives.ts); asked for only once a page is turned over. One thing asked again: by its key, as it is asked. A source
 *  changed by a person: tried, then made, by the Lobby's server as an agent's call is (own/change). */
export function useSources(on: boolean): ReturnType<NonNullable<PageHost['useSources']>> {
  const client = useQueryClient()
  const q = useQuery({
    queryKey: ['scope', 'gives'], enabled: on, staleTime: 60_000, retry: false,
    queryFn: async () => (await (await authedFetch('Sources', '/own/gives')).json()) as Given,
  })
  const given: Given | null = q.data ?? (q.isError ? { things: [], whole: false, why: q.error instanceof Error ? q.error.message : String(q.error) } : null)
  const look = async (key: string, as?: string): Promise<Answered> => {
    try { return (await (await authedFetch('Sources', `/own/gives/look?src=${encodeURIComponent(key)}${as ? `&as=${encodeURIComponent(as)}` : ''}`)).json()) as Answered }
    catch (e) { return { ok: false, why: e instanceof Error ? e.message : String(e) } }
  }
  const refresh = () => { void client.invalidateQueries({ queryKey: ['scope', 'gives'] }); void client.invalidateQueries({ queryKey: CHANGES_KEY }); void client.invalidateQueries({ queryKey: ['scope', 'numbers'] }) }
  const change: NonNullable<ReturnType<NonNullable<PageHost['useSources']>>['change']> = async b => ((await (await authedFetch('Sources', '/own/change', { method: 'POST', body: JSON.stringify(b) })).json()) as { said: string }).said
  return { given, look, change, refresh }
}
