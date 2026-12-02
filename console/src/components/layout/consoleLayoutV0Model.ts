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
