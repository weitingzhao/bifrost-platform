import { useEffect, useState } from 'react'

/*
 * Console layout rules v0: the opt-in marker, the four status words and their lamp tokens.
 * A page opts in with `data-layout="v0"` on its root (`LAYOUT_V0`).
 */

export const LAYOUT_V0 = { 'data-layout': 'v0' } as const

/** The four status words. Every source word is read into one of them; nothing unread becomes ok. */
export type Health = 'ok' | 'degraded' | 'failing' | 'unknown'

const WORD_TO_HEALTH: Record<string, Health> = {
  ok: 'ok', good: 'ok', success: 'ok', healthy: 'ok', pass: 'ok', passed: 'ok',
  degraded: 'degraded', degrade: 'degraded', warn: 'degraded', warning: 'degraded', problem: 'degraded',
  fail: 'failing', failing: 'failing', failed: 'failing', bad: 'failing', critical: 'failing', error: 'failing', danger: 'failing',
}

export function healthOf(word: string | null | undefined): Health {
  return WORD_TO_HEALTH[(word ?? '').trim().toLowerCase()] ?? 'unknown'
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

/** True on a phone-width viewport (under 640px), following resizes. */
export function useNarrow(): boolean {
  const query = '(max-width: 639px)'
  const read = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  const [narrow, setNarrow] = useState(read)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const on = () => setNarrow(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return narrow
}
