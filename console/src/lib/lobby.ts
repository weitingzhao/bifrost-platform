/*
 * Where the Lobby is. It is another application on this host (src/lobby; its own image and release), and what the
 * Console has of it is this address: an address of the time the two were one (#brief…) still leads where it led.
 */

/** The Lobby's address on this host. */
export const LOBBY = '/lobby/'

/** Where an address of the Lobby's leads: the same page there; null for an address of the Console. */
export function lobbyAddress(hash: string, at: Pick<Location, 'pathname' | 'search'> = window.location): string | null {
  // A server with no Lobby answers its path with this page: sending on from there would never end.
  if (at.pathname.startsWith(LOBBY)) return null
  return /^#?brief(\?|$)/.test(hash) ? `${LOBBY}${at.search}${hash.startsWith('#') ? hash : `#${hash}`}` : null
}
