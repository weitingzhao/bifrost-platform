import { useEffect, useState } from 'react'
import { statusWordOf, type StatusWord } from '@bifrost/ui'

/*
 * Console layout rules v0: the opt-in marker, the four status words and their lamp tokens.
 * A page opts in with `data-layout="v0"` on its root (`LAYOUT_V0`).
 */

export const LAYOUT_V0 = { 'data-layout': 'v0' } as const

/** The four status words (the library's `StatusWord`). */
export type Health = StatusWord

/** The catalog map's own words, which the library's table does not know. */
const MAP_WORDS: Record<string, Health> = { good: 'ok', problem: 'degraded', bad: 'failing', danger: 'failing' }

/**
 * Any source word in the four status words: the map's good / problem / bad, else the library's `statusWordOf`
 * (warn → degraded, fail → failing …). Anything else, and `info`, is unknown — never ok.
 */
export function healthOf(word: string | null | undefined): Health {
  const mapped = MAP_WORDS[(word ?? '').trim().toLowerCase()]
  if (mapped) return mapped
  const tone = statusWordOf(word)
  return tone === 'info' ? 'unknown' : tone
}

export const HEALTH_LAMP: Record<Health, string> = {
  ok: 'var(--color-lamp-green)',
  degraded: 'var(--color-lamp-yellow)',
  failing: 'var(--color-lamp-red)',
  unknown: 'var(--color-lamp-gray)',
}

/** True when a read failed only because no viewer is signed in. */
export function isSignedOutError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return /token required|unauthori[sz]ed|\b401\b/i.test(message)
}

/** A long list shows its first `limit` items; the rest open on request, and the count of the rest is said. */
export function useShowMore<T>(items: readonly T[], limit: number): {
  shown: readonly T[]
  hidden: number
  all: boolean
  toggle: () => void
} {
  const [all, setAll] = useState(false)
  return {
    shown: all ? items : items.slice(0, limit),
    hidden: Math.max(0, items.length - limit),
    all,
    toggle: () => setAll(v => !v),
  }
}

/** True on a narrow viewport (a phone's, under 640px, when no width is named), following resizes. */
export function useNarrow(under = 640): boolean {
  const query = `(max-width: ${under - 1}px)`
  const read = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  const [narrow, setNarrow] = useState(read)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const on = () => setNarrow(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return narrow
}
