import type { StatusWord } from '@bifrost/ui'
import type { VerdictLevel } from './ciPageModel'

/* Work > CI: the four status words the page uses, and how a failed read is told apart from a signed-out one. */

export const errorText = (error: unknown): string | null => (error == null ? null : error instanceof Error ? error.message : String(error))

/** True when a read failed only because no viewer is signed in. */
export function isSignedOut(error: unknown): boolean {
  const message = errorText(error) ?? ''
  return /token required|unauthori[sz]ed|\b401\b/i.test(message)
}

/** The page's right-now level in the four status words: Blocked is why it is failing, not a fifth word. */
export const LEVEL_WORD: Record<VerdictLevel, StatusWord> = { Healthy: 'ok', Degraded: 'degraded', Blocked: 'failing' }

/** A score verdict in the four words; an unmeasured item is unknown, never ok. */
export const scoreWord = (verdict: string): StatusWord => (verdict === 'fail' ? 'failing' : verdict === 'pass' ? 'ok' : 'unknown')
