/*
 * The agent that opened the page: by=<seat> in the address, kept on every #brief page reached from it, so the bar
 * shows the same agent while a person walks around.
 */

let kept: string | null = null

/** The seat that opened the page, null when none did. Reads the address, so it is right on the first draw. */
export function openerOf(): string | null {
  if (typeof window === 'undefined') return kept
  const by = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('by')
  if (by && /^[A-Za-z0-9_-]{1,80}$/.test(by)) kept = by
  return kept
}

/** Put it back in an address that lost it, without another step in the history. */
export function keepOpener(): void {
  const by = openerOf(), hash = window.location.hash
  if (!by || !/^#brief(\?|$)/.test(hash) || /[?&]by=/.test(hash)) return
  window.history.replaceState(window.history.state, '', `${hash}${hash.includes('?') ? '&' : '?'}by=${encodeURIComponent(by)}`)
}
/** For a test: forget it. */
export const forgetOpener = () => { kept = null }
