import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { type BriefSizes, fetchBriefSizes, putBriefSize } from '@/api/briefSizes'
import type { CardSizes } from 'bifrost-sdk'
import type { Family } from './cards/cardTypes'

export type { CardSizes }

// Changes a write did not keep stay for this tab, as the arrangements do (useBriefPages): a read-only Console still shows
// them after a reload, and the note says they are not kept.
const HERE = 'brief-sizes-here'
type HereSizes = Record<string, Record<string, Family | 'default'>>
const loadHere = (): HereSizes => { try { return JSON.parse(sessionStorage.getItem(HERE) ?? '{}') as HereSizes } catch { return {} } }
const keepHere = (m: HereSizes) => { try { sessionStorage.setItem(HERE, JSON.stringify(m)) } catch { /* a full or closed storage keeps nothing */ } }

/**
 * The user's sizes for one page, kept by the Lobby. A change draws at once (kept in this page while the write goes); a
 * failed write still draws in this page and the note says it was not kept.
 */
export function useCardSizes(page: string): CardSizes {
  const key = ['own', 'sizes']
  const client = useQueryClient()
  const q = useQuery({
    queryKey: key, queryFn: ({ signal }) => fetchBriefSizes(signal), retry: false, staleTime: 60_000,
  })
  const [all, setAll] = useState<HereSizes>(loadHere)
  const here = all[page] ?? {}
  const setHere = (f: (h: Record<string, Family | 'default'>) => Record<string, Family | 'default'>) => setAll(m => { const next = { ...m, [page]: f(m[page] ?? {}) }; keepHere(next); return next })
  const [failed, setFailed] = useState<string | null>(null)
  const put = useMutation({
    mutationFn: ({ block, size }: { block: string; size: Family | 'default' }) => putBriefSize(page, block, size),
    onSuccess: (saved: BriefSizes, { block }) => {
      client.setQueryData(key, saved)
      setHere(h => { const { [block]: _, ...rest } = h; return rest })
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
    note: failed ?? (q.isError ? `sizes not read: ${(q.error as Error).message}` : null),
  }
}
