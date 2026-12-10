import type { AliveMap, AliveMember } from './aliveBlocks'

/*
 * The lobby's domains, in the one order every class draws them. A domain is the seats that work on it, the map's
 * domains whose debts are its own, and its summary page. A seat no domain names is its inviter's; what still has none
 * is counted under All only.
 */

export type LobbyDomain = { id: string; name: string; seats: string[]; map?: string[]; preset?: string }

export const LOBBY_DOMAINS: readonly LobbyDomain[] = [
  { id: 'ci', name: 'CI/CD', seats: ['3-4-verify-release-ci', '8-5-ci-brief'], map: ['verification', 'delivery'], preset: 'ci' },
  { id: 'compute', name: 'Compute', seats: ['6-compute', 'sdk-compute-ui'], map: ['compute'], preset: 'compute' },
  { id: 'map', name: 'Map', seats: ['0-2-catalog', 'sdk-map-ui'], preset: 'map' },
  { id: 'foundation', name: 'Foundation', seats: ['0-foundation-decouple', 'sdk-foundation-ui', '2-lineage'], map: ['foundation', 'assembly', 'lineage'], preset: 'foundation' },
  { id: 'station', name: 'Station', seats: ['11-station', '11-station-desk', '11-station-tools', '8-6-station-brief'], map: ['station'], preset: 'station' },
  { id: 'bus', name: 'Bus', seats: ['8-2-comm-desk', 'sdk-bus-ui'], map: ['coordination'], preset: 'bus' },
  { id: 'cards', name: 'Cards', seats: ['5-approvals'], map: ['approvals'], preset: 'approvals' },
  { id: 'law', name: 'Law', seats: ['1-plan', 'sdk-govern-ui'], map: ['plan'], preset: 'law' },
  { id: 'audit', name: 'Audit', seats: ['12-audit', 'sdk-audit'], map: ['audit'], preset: 'verify' },
  { id: 'metrics', name: 'Metrics', seats: ['8-3-metrics'] },
  { id: 'ui', name: 'UI', seats: ['10-cockpit', 'ui-*'], map: ['ui'], preset: 'architecture' },
  { id: 'sdk', name: 'SDK', seats: ['sdk-widget-shell', 'sdk-skill-hooks', '8-4-cadence', '13-mcp'], preset: 'sdk' },
  { id: 'payload', name: 'Payload', seats: ['7-payload'], map: ['payload'] },
]
export const DOMAIN_BY_ID: ReadonlyMap<string, LobbyDomain> = new Map(LOBBY_DOMAINS.map(d => [d.id, d]))

const seatHit = (d: LobbyDomain, seat: string) => d.seats.some(s => (s.endsWith('*') ? seat.startsWith(s.slice(0, -1)) : s === seat))
/** The domain a seat works on; null for one no domain names. A law's number stands for the law's domain. */
export const domainOfSeat = (seat: string): string | null => (/^(LAW|DAO|CORE|ZONE)-/.test(seat) ? 'law' : LOBBY_DOMAINS.find(d => seatHit(d, seat))?.id ?? null)

const bare = (t: string) => t.replace(/^(?:mail-)?(?:thread:)?/, '')

export type Person = { thread: string; name: string; domain: string | null; heard: string | null }

/** Everyone on the map that sits a thread, with the domain they work on and when they were last heard. */
export function peopleOf(map: AliveMap): Map<string, Person> {
  const members = map.domains.flatMap(d => d.members ?? [])
  const bySeat = new Map<string, AliveMember>(), byThread = new Map<string, AliveMember>()
  for (const m of members) { bySeat.set(m.seat, m); if (m.thread) byThread.set(bare(m.thread), m) }
  const domain = (m: AliveMember, left = 4): string | null => {
    const own = domainOfSeat(m.seat)
    if (own || !left || !m.invited_by) return own
    const by = bySeat.get(m.invited_by) ?? byThread.get(bare(m.invited_by))
    return by && by !== m ? domain(by, left - 1) : domainOfSeat(m.invited_by)
  }
  /** "Base · CI/CD 发布底座" is CI/CD; "Agent · Bus 接口" is Bus agent; a side session no one named is left out. */
  const short = (m: AliveMember): string | null => {
    if (/^local_/.test(m.seat)) return null
    const parts = (m.display_name ?? m.seat).replace(/[\u3000-\u9fff\uff00-\uffef（）()]+.*?(?= · |$)/g, '').split(' · ').map(x => x.trim()).filter(Boolean)
    const last = parts.pop()
    // A name that is only a family's (SDK, UI) says nothing: the roster's title then.
    if (last && last.length <= 3 && !parts.length && m.title) return m.title
    return last ? (parts[0] === 'Agent' ? `${last} agent` : last) : m.seat
  }
  const out = new Map<string, Person>()
  for (const m of members) {
    if (!m.thread || out.has(bare(m.thread))) continue
    const name = short(m)
    if (!name) continue
    const heard = [m.awake?.last_beat, m.awake?.last_read, m.sessions?.[0]?.last_beat].filter((x): x is string => !!x).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null
    out.set(bare(m.thread), { thread: bare(m.thread), name, domain: domain(m), heard })
  }
  return out
}
