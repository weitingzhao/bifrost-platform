import { useQuery, useQueryClient } from '@tanstack/react-query'
import { authedFetch } from '@/api/client'
import { pageRead } from '@/api/briefReads'
import type { Change } from '../../sdk'
import { CHANGES_PATH, CHANGES_READ } from './widgetChanges'

/** The query the widgets' changes are read under, the Lobby's own. */
export const CHANGES_KEY = ['scope', 'widget-changes'] as const
/** The engine gives an answer again for five seconds; what was just kept is read after them. */
const AGAIN = 6_000

/** What calls did to the widgets, and a person's word on it, kept on the platform, which writes who and when. */
export function usePlugs(): { changes: readonly Change[]; put: (c: Change) => Promise<string | null> } {
  const client = useQueryClient()
  const q = useQuery({ queryKey: CHANGES_KEY, queryFn: ({ signal }) => pageRead(CHANGES_READ, signal), staleTime: 60_000, retry: false })
  const put = async ({ n, words, did, id, before, after, checks, of, at }: Change) => {
    try { await authedFetch('Plugins', CHANGES_PATH, { method: 'POST', body: JSON.stringify({ n, words, did, id, before, after, checks, ...(of ? { of } : {}) }) }) }
    catch (e) { return e instanceof Error ? e.message : String(e) }
    client.setQueryData<Change[]>(CHANGES_KEY, was => [...(was ?? []), { n, words, did, id, before, after, checks, ...(of ? { of } : {}), at, by: 'you' }])
    window.setTimeout(() => { void client.invalidateQueries({ queryKey: CHANGES_KEY }) }, AGAIN)
    return null
  }
  return { changes: (q.data ?? []).map(c => ({ ...c, by: c.by.replace(/^thread:/, '') })), put }
}
