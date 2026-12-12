import type { AliveMap, AliveMember } from './aliveBlocks'
import { REGISTERED_DOMAINS, UI_BLOCKS } from './blockRegistry'

/*
 * The domains, in the one order every page lists them: the registry's (ui-blocks.json domains), then any a block names as
 * its home that is not listed there. A domain is the seats that work on it, the map's domains whose debts are its own,
 * and its summary page. A seat no domain names is its inviter's; what still has none is counted under All only.
 */

export type Domain = { id: string; name: string; seats: string[]; map?: string[]; preset?: string; /** What it is called in a question (ui-blocks.json). */ heard?: string[]; /** Its Sources are drawn as cards. */ cards?: boolean }

/** The listed domains, then the homes blocks name that are not listed, by the order the registry names them in. */
export function domainsOf(listed: readonly Domain[], blocks: readonly { home?: string | null; class?: string }[]): Domain[] {
  const more = [...new Set(blocks.flatMap(b => (b.class && b.home ? [b.home] : [])))].filter(h => !listed.some(d => d.id === h))
  return [...listed, ...more.map(id => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, ' '), seats: [] }))]
}
export const DOMAINS: readonly Domain[] = domainsOf(REGISTERED_DOMAINS, UI_BLOCKS)
export const DOMAIN_BY_ID: ReadonlyMap<string, Domain> = new Map(DOMAINS.map(d => [d.id, d]))
/** Which of the map's domains it is, when the map has it under another name or as several. */
export const onMap = (id: string | null): string | null => {
  const d = id ? DOMAIN_BY_ID.get(id) : undefined, map = d?.map ?? []
  return d && map.length && (map.length > 1 || map[0] !== d.id) ? `On the map: ${map.join(', ')}` : null
}

const seatHit = (d: Domain, seat: string) => d.seats.some(s => (s.endsWith('*') ? seat.startsWith(s.slice(0, -1)) : s === seat))
/** The domain a seat works on; null for one no domain names. A law's number stands for the law's domain. */
export const domainOfSeat = (seat: string): string | null => (/^(LAW|DAO|CORE|ZONE)-/.test(seat) ? 'law' : DOMAINS.find(d => seatHit(d, seat))?.id ?? null)

const bare = (t: string) => t.replace(/^(?:mail-)?(?:thread:)?/, '')

export type Person = { thread: string; name: string; domain: string | null; heard: string | null }

/** Everyone on the map that sits a thread, with the domain they work on and when they were last heard. */
export function peopleOf(map: AliveMap): Map<string, Person> {
  const members = map.domains.flatMap(d => d.members ?? [])
  const bySeat = new Map<string, AliveMember>(), byThread = new Map<string, AliveMember>()
  // A thread that only answers another seat's mail (liaison) is the seat it sits itself.
  for (const m of members) { bySeat.set(m.seat, m); if (m.thread && !(m.via && byThread.has(bare(m.thread)))) byThread.set(bare(m.thread), m) }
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

/** What is wrong of the groups against the map's own domains (sdk-audit m_01M9KQAWZX): each of the map's domains is in one
 *  group and only one, and a group has one of them at least. The map's list is the map's answer, never one written here. */
export function groupFaults(groups: readonly Pick<Domain, 'id' | 'map'>[], onTheMap: readonly string[]): string[] {
  const out: string[] = []
  for (const g of groups) if (!g.map?.some(m => onTheMap.includes(m))) out.push(`${g.id}: none of the map's domains is in it`)
  for (const m of onTheMap) {
    const in_ = groups.filter(g => g.map?.includes(m)).map(g => g.id)
    if (in_.length !== 1) out.push(in_.length ? `${m}: in ${in_.join(' and ')}` : `${m}: in no group`)
  }
  for (const g of groups) for (const m of g.map ?? []) if (!onTheMap.includes(m)) out.push(`${g.id}: ${m} is not on the map`)
  return out
}
