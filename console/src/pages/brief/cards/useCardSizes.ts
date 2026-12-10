import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ENGINE_SIZES_PATH, ENGINE_SIZES_READ, type BriefSizes, fetchBriefSizes, putBriefSize, sizesOnEngine } from '@/api/briefSizes'
import { engineQueryKey } from '@/api/engine'
import { useEngineLive } from '@/api/engineLive'
import type { Family } from './cardTypes'

/** What a card grid needs to draw the user's sizes and change them (BRIEF-SPEC 5d). */
export type CardSizes = {
  /** The user's band for a block on this page; undefined: the registry's family. */
  chosen: (block: string) => Family | undefined
  choose: (block: string, size: Family | 'default') => void
  /** Why the sizes are not kept or not read, when so: the control says it. */
  note: string | null
}

// Changes a write did not keep stay for this tab, as the arrangements do (useBriefPages): a read-only Console still shows
// them after a reload, and the note says they are not kept.
const HERE = 'brief-sizes-here'
type HereSizes = Record<string, Record<string, Family | 'default'>>
const loadHere = (): HereSizes => { try { return JSON.parse(sessionStorage.getItem(HERE) ?? '{}') as HereSizes } catch { return {} } }
const keepHere = (m: HereSizes) => { try { sessionStorage.setItem(HERE, JSON.stringify(m)) } catch { /* a full or closed storage keeps nothing */ } }

/**
 * The user's sizes for one page: read through the engine, changed on the platform. A change draws at once (kept in this
 * page while the write goes); a failed write still draws in this page and the note says it was not kept. Where the engine does not serve the read yet, a change
 * still goes to the platform and draws in this page, and the note says the kept sizes are not read back.
 */
export function useCardSizes(page: string): CardSizes {
  const live = useEngineLive()
  const viaEngine = sizesOnEngine(live.data)
  const key = engineQueryKey(ENGINE_SIZES_PATH, { read: ENGINE_SIZES_READ })
  const client = useQueryClient()
  const q = useQuery({
    queryKey: key, queryFn: ({ signal }) => fetchBriefSizes(viaEngine, signal),
    enabled: !live.isLoading && viaEngine, retry: false, staleTime: 60_000,
  })
  const [all, setAll] = useState<HereSizes>(loadHere)
  const here = all[page] ?? {}
  const setHere = (f: (h: Record<string, Family | 'default'>) => Record<string, Family | 'default'>) => setAll(m => { const next = { ...m, [page]: f(m[page] ?? {}) }; keepHere(next); return next })
  const [failed, setFailed] = useState<string | null>(null)
  const put = useMutation({
    mutationFn: ({ block, size }: { block: string; size: Family | 'default' }) => putBriefSize(page, block, size),
    onSuccess: (saved: BriefSizes, { block }) => {
      client.setQueryData(key, saved)
      if (viaEngine) setHere(h => { const { [block]: _, ...rest } = h; return rest })
      setFailed(null)
    },
    // A failed write keeps the drawing in this page and says it was not kept (a page snapping back hides what was
    // asked; the local PROD read mode answers every write 405).
    onError: (e: Error) => setFailed(`drawn here, not kept: ${e.message}`),
  })
  const kept = q.data?.sizes[page] ?? {}
  return {
    chosen: block => {
      const h = here[block]
      if (h === 'default') return undefined
      return h ?? kept[block]
    },
    choose: (block, size) => { setHere(h => ({ ...h, [block]: size })); put.mutate({ block, size }) },
    note: failed ?? (live.isLoading ? null : !viaEngine ? 'sizes are kept, but this engine does not read them back yet: they hold in this page only'
      : q.isError ? `sizes not read: ${(q.error as Error).message}` : null),
  }
}
