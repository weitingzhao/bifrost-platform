/**
 * A held release window in plain words, for a page's headline: what is releasing and how long the window has left.
 * The holder (a run name or a process id) is not what a reader asks first; pages put it in the expanded part.
 */
export type HeldWindow = { who: string; what?: string | null; expires_at?: string | null }

/** The repositories the window was held for, without the `bifrost-` prefix; the holder's run name only when `what` is empty. */
export function heldSubject(w: HeldWindow): string {
  const repos = (w.what ?? '').split(',').map(s => s.trim().replace(/^bifrost-/, '')).filter(s => s !== '')
  if (repos.length > 0) return repos.length === 1 ? repos[0] : `${repos.slice(0, -1).join(', ')} and ${repos[repos.length - 1]}`
  const run = /^bifrost-deliver-(.+?)(?:-\d+)?$/.exec(w.who.trim())
  return run ? run[1] : 'a release'
}

/** `window 4 min left`, `window 1 h 5 min left`, `window past its expiry`; empty when the expiry was not given. */
export function windowLeft(expiresAt: string | null | undefined, now: number): string {
  if (expiresAt == null || expiresAt === '') return ''
  const end = Date.parse(expiresAt)
  if (!Number.isFinite(end)) return ''
  const ms = end - now
  if (ms <= 0) return 'window past its expiry'
  const min = Math.max(1, Math.round(ms / 60_000))
  return min < 60 ? `window ${min} min left` : `window ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''} left`
}

/** `platform is releasing, window 4 min left`. */
export function heldWords(w: HeldWindow, now: number): string {
  const left = windowLeft(w.expires_at, now)
  return `${heldSubject(w)} is releasing${left ? `, ${left}` : ''}`
}
