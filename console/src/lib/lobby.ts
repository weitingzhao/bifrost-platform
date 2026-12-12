/*
 * Where the Lobby is. It is another application on this host (lobby/; its own image and release), and what the
 * Console has of it is this address: an address of the time the two were one (#brief…) still leads where it led.
 */

import { WORK_SECTIONS } from '@/pages/shell/agents/workViewModel'
import { LINES_PLAN_HASH } from '@/lib/shell/linesPlan'

/** The Lobby's address on this host. */
export const LOBBY = '/lobby/'

/**
 * Work's round, its tabs, its goals and its plan (#work, #work?tab=…, ?section=plan|goals, ?goal=…) read the old plan
 * tree, which takes no writes any more; every line's plan and progress is the Lobby's lines-plan page now
 * (5-approvals/I5, UI chief of staff's answer m_01M9MRKPPZHVM0WRWDB7Y6Q8JK). Work's other pages (Activity, Delivery,
 * CI, …: WORK_SECTIONS) do not read the tree and stay here.
 */
export const WORK_PAGE = LINES_PLAN_HASH

function readsPlanTree(hash: string): boolean {
  const m = /^#?work(?:\/[^?]*)?(?:\?(.*))?$/.exec(hash)
  if (!m) return false
  const section = new URLSearchParams(m[1] ?? '').get('section')
  return !(WORK_SECTIONS as readonly string[]).includes(section ?? '')
}

/** Where an address of the Lobby's leads: the same page there; null for an address of the Console. */
export function lobbyAddress(hash: string, at: Pick<Location, 'pathname' | 'search'> = window.location): string | null {
  // A server with no Lobby answers its path with this page: sending on from there would never end.
  if (at.pathname.startsWith(LOBBY)) return null
  if (readsPlanTree(hash)) return `${LOBBY}${at.search}${WORK_PAGE}`
  return /^#?brief(\?|$)/.test(hash) ? `${LOBBY}${at.search}${hash.startsWith('#') ? hash : `#${hash}`}` : null
}

/**
 * Whether one of the Lobby's widgets may be shown in a page from here: a connection that names this address, and the
 * widget, is plugged in there (bifrost-sdk's connection.ts). answer: what the Lobby keeps of what was put in, changed
 * and taken out.
 */
export function lobbyShows(answer: unknown, widget: string, from: string = window.location.origin): boolean {
  type Kept = { did: string; id: string; after: { shows?: { widgets: 'all' | string[]; from: string } } | null }
  const now = new Map<string, Kept['after']>()
  for (const c of (answer as { changes?: Kept[] } | null | undefined)?.changes ?? []) if (c.did !== 'right') now.set(c.id, c.after)
  const origin = (at: string) => { try { return new URL(at).origin } catch { return null } }
  return [...now.values()].some(x => x?.shows != null && origin(x.shows.from) === from && (x.shows.widgets === 'all' || x.shows.widgets.includes(widget)))
}
