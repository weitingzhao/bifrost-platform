import OWNERSHIP from '../../../../../../domain-ownership.json'
import { DISTRICT } from '@bifrost/ui/city/grid'
import { TOWN_ID, type Place } from '@bifrost/ui/city/places'
import type { DomainHoldings } from './domainOwns'
import { withProcesses, type PipelineRead } from './processes'
import { buildingsOf, roleOf } from './districtBuildings'
import { buildingFlow, counterRooms } from './counters'
import type { CounterRoute } from '@bifrost/ui/city/units/counterRoom'
import { formatShellHash } from '@/lib/shell/consoleRoutes'
import type { MapStatus } from './domainsPanel'

/**
 * The city's districts are the system's domains (ISSUE-9: the 2.5D shows the system's domain design;
 * the Console's menu is another dimension, and the two are looked at apart). So the
 * districts are read from the map line (GET /api/v1/catalog/status), in the order it serves them, and
 * nothing here lists them by hand; the Console's menu stays the bar along the bottom (by function).
 *
 * The hardware is compute's: its computers stand in the compute district (its nuclear town kept).
 * The other domains hold nothing drawn yet: each is a district under its own name, see-through until
 * something real in it is read onto it. When the map cannot be read, the town says so and holds only
 * what was read itself (the hardware), never a guessed list.
 */
export const COMPUTE = 'compute'

/**
 * The same domain in the Console: its row in Status → Domains (the frame's Console
 * cell from a district opens the domain, not the City's own table: Console's half scrolls to and marks the row, and
 * the row's "Open in City" comes back to #city?at=<id>).
 */
export const domainConsoleHref = (id: string) => `#status?domain=${encodeURIComponent(id)}`

/**
 * The building a domain's district stands as: the facility kind its line claimed in the Console's ownership table
 * (facilities, ISSUE-9: the engine draws the catalogue, each line claims its own). Unclaimed, or a
 * kind the catalogue does not draw: the plain district, never a guessed picture.
 */
const FACILITIES = (OWNERSHIP as { facilities?: Record<string, { kind?: string }> }).facilities ?? {}
export const styleOf = (id: string): string | undefined => FACILITIES[id]?.kind

/** A domain's name as the map serves it, else its id (never one written down here). */
type Named = { id: string; name?: string; overall?: string }
/** A district is read when the map serves its lights (any but unknown): then it stands solid, else as a ghost (not wired). */
const stateOf = (d: Named) => (d.overall && d.overall !== 'unknown' ? 'online' as const : 'unread' as const)
const nameOf = (d: Named) => d.name || d.id

/** How far a district's own read is (the map's buildings for it): still reading, or not read and why. */
export type InsideRead = Record<string, Place['inside']>

export function domainTree(status: MapStatus | undefined, hardware: Place | null, why = '', holdings: Record<string, DomainHoldings> = {}, routes?: Map<string, CounterRoute[]>, flowSource = '', insideRead: InsideRead = {}, failRedFrom: number | null = null, pipelines: PipelineRead = {}): Place {
  const domains = (status?.domains ?? []) as Named[]
  const children: Place[] = domains.map(d => d.id === COMPUTE && hardware
    ? { ...hardware, id: d.id, label: nameOf(d) }
    : { id: d.id, kind: 'district', shape: DISTRICT, label: nameOf(d), question: `The ${nameOf(d)} domain: what it holds and how it stands, as the map sees it.`, dashboard: domainConsoleHref(d.id), children: withProcesses(buildingsOf(holdings[d.id], stateOf(d), routes ? pkgs => counterRooms(pkgs, routes, stateOf(d), failRedFrom) : undefined, routes && flowSource ? pkgs => buildingFlow(pkgs, routes, flowSource) : undefined, pkgs => roleOf(pkgs, routes ?? new Map(), holdings[d.id])), holdings[d.id], pipelines), state: stateOf(d), ...(styleOf(d.id) ? { style: styleOf(d.id) } : {}), ...(!holdings[d.id] && insideRead[d.id] ? { inside: insideRead[d.id] } : {}) })
  // The hardware was read even when the map was not: it stands on its own rather than vanish.
  if (hardware && !domains.some(d => d.id === COMPUTE)) children.unshift(hardware)
  return {
    id: TOWN_ID,
    kind: 'town',
    shape: '8x8',
    label: 'City',
    question: status ? 'The whole system, one district per domain.' : `The whole system. The domains are not known${why ? `: ${why}` : ''}.`,
    dashboard: formatShellHash('command'),
    children,
    // Nothing read inside (the domains not known, no hardware): the scene and the card say why ("Not read: …"), seen on
    // a phone too, where the town's question folds away; still reading says so. Never an empty town that looks fine.
    ...(children.length === 0 && !status ? { inside: why ? { why: `the domains: ${why}` } : 'reading' as const } : {}),
  }
}
