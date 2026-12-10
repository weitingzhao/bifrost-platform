import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ENGINE_PAGES_PATH, ENGINE_PAGES_READ, type BriefPageDef, type BriefPages, type PageMap, fetchBriefPages, pagesOnEngine, putBriefPage } from '@/api/briefPages'
import { engineQueryKey } from '@/api/engine'
import { useEngineLive } from '@/api/engineLive'

/** What a page needs to draw the user's summaries and change them (BRIEF-SPEC 5f). */
export type UserPages = {
  /** The user's kept pages, with this tab's changes not kept on top. */
  pages: PageMap
  /** Keep one page's list (and a title for a page of the user's own); reset: true takes it back. */
  save: (page: string, change: BriefPageDef | { reset: true }) => void
  /** Why the pages are not kept or not read, when so. */
  note: string | null
}

// Changes a write did not keep stay for this tab (sessionStorage), so a summary made on a read-only Console still opens
// on its own address in the same tab; the note says they are not kept.
const HERE = 'brief-pages-here'
const loadHere = (): PageMap => { try { return JSON.parse(sessionStorage.getItem(HERE) ?? '{}') as PageMap } catch { return {} } }
const keepHere = (m: PageMap) => { try { sessionStorage.setItem(HERE, JSON.stringify(m)) } catch { /* a full or closed storage keeps nothing */ } }

/** The user's pages: read through the engine, changed on the platform; a change draws at once. */
export function useBriefPages(): UserPages {
  const live = useEngineLive()
  const viaEngine = pagesOnEngine(live.data)
  const key = engineQueryKey(ENGINE_PAGES_PATH, { read: ENGINE_PAGES_READ })
  const client = useQueryClient()
  const q = useQuery({
    queryKey: key, queryFn: ({ signal }) => fetchBriefPages(viaEngine, signal),
    enabled: !live.isLoading && viaEngine, retry: false, staleTime: 60_000,
  })
  const [here, setHere] = useState<PageMap>(loadHere)
  const [failed, setFailed] = useState<string | null>(null)
  const set = (page: string, def: PageMap[string] | null) => setHere(h => {
    const next = { ...h }
    if (def) next[page] = def
    else next[page] = { blocks: ['__reset__'] }
    keepHere(next)
    return next
  })
  const put = useMutation({
    mutationFn: ({ page, change }: { page: string; change: Parameters<UserPages['save']>[1] }) => putBriefPage(page, change),
    onSuccess: (saved: BriefPages, { page }) => {
      client.setQueryData(key, saved)
      if (viaEngine) setHere(h => { const { [page]: _, ...rest } = h; keepHere(rest); return rest })
      setFailed(null)
    },
    onError: (e: Error) => setFailed(`kept in this tab only: ${e.message}`),
  })
  const pages: PageMap = { ...(q.data?.pages ?? {}) }
  for (const [k, v] of Object.entries(here)) {
    if (v.blocks[0] === '__reset__') delete pages[k]
    else pages[k] = v
  }
  return {
    pages,
    save: (page, change) => {
      set(page, 'reset' in change ? null : { ...(change.title ? { title: change.title } : {}), blocks: change.blocks, ...(change.groups && Object.keys(change.groups).length ? { groups: change.groups } : {}), ...(change.off?.length ? { off: change.off } : {}), ...(change.sort ? { sort: change.sort } : {}) })
      put.mutate({ page, change })
    },
    note: failed ?? (live.isLoading || (!viaEngine && !Object.keys(here).length) ? null : !viaEngine ? 'summaries are kept, but this engine does not read them back yet: they hold in this tab only'
      : q.isError ? `summaries not read: ${(q.error as Error).message}` : null),
  }
}
