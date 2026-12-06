import type { LetterRow } from '@bifrost/ui/communication'
import { agentThreadName, type AgentThread } from '@/api/agentThreads'
import type { SeatStatus } from '@/api/seatStatus'
import type { Workforce, WorkforceMember } from '@/api/workforce'

/*
 * Crew in one page: the people from the workforce read, each joined by its addresses to the letters it sent and got,
 * by its thread to the live turn, and by its seat to its own status report. Pure: the page reads, this joins.
 */

export type Person = WorkforceMember & {
  domainId: string
  domainName: string
  name: string
  /** Depth under the lead who brought it in, within its domain (0 for a lead). */
  depth: number
  live: AgentThread | null
  status: SeatStatus | null
  /** Letters it got that ask and are not answered. */
  asksWaiting: LetterRow[]
  /** Letters it sent that ask and are not answered. */
  asksOut: LetterRow[]
  lastSign: string | null
}

export type Dept = { id: string; name: string; people: Person[]; awake: number }

/** Senders that are not people: the bus and the platform write letters too. */
export const SYSTEM_SENDERS = ['controller', 'platform', 'bus', 'system']

export const isAsk = (l: LetterRow) => (l.type ?? l.kind) === 'ask'
export const openAsk = (l: LetterRow) => isAsk(l) && l.answered_at == null

const latest = (...xs: (string | null | undefined)[]): string | null =>
  xs.filter((x): x is string => !!x).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null

/** Who an address belongs to: every address a person's letters use. */
export function addressBook(people: Person[]): Map<string, Person> {
  const book = new Map<string, Person>()
  for (const p of people) for (const a of [p.seat, p.thread, ...p.addresses]) if (a) book.set(a, p)
  return book
}

/*
 * A letter's address the roster does not hold (a Codex task session, a session started by a desk): named by the session's
 * own heartbeat (its sidebar title, else its harness and a short id), else by a short form of the address, never the
 * bare thread:<uuid> (owner_said 2630530f).
 */
export function sessionNames(threads: readonly AgentThread[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const t of threads) {
    const name = agentThreadName(t)
    for (const k of [t.thread, t.session]) if (k && !out.has(k)) out.set(k, name)
  }
  return out
}

/** How an address reads on Crew: the person on the roster, else the session's name, else a short form. */
export function nameAt(address: string, book: Map<string, Person>, names: Map<string, string> = new Map()): string {
  const p = book.get(address)
  if (p) return p.name
  const bare = address.replace(/^thread:/, '')
  const named = names.get(bare)
  if (named) return named
  if (address.startsWith('roster:')) return address.slice('roster:'.length)
  if (address.startsWith('thread:')) return `session ${bare.replace(/^local_/, '').slice(0, 8)}`
  return address
}

/** The workforce read puts seats with no domain of their own in "outside", with no name. */
const deptName = (d: { domain: string; name?: string | null }) => d.name || (d.domain === 'outside' ? 'No domain' : d.domain)

/** Lead first, then the people it brought in under it, depth by depth; someone brought in from outside is a lead. */
function ordered(xs: WorkforceMember[]): [WorkforceMember, number][] {
  const out: [WorkforceMember, number][] = []
  const here = new Set(xs.map(m => m.seat))
  const seen = new Set<string>()
  const walk = (m: WorkforceMember, d: number) => {
    if (seen.has(m.seat)) return
    seen.add(m.seat)
    out.push([m, d])
    xs.filter(k => k.invited_by === m.seat).forEach(k => walk(k, Math.min(d + 1, 4)))
  }
  xs.filter(m => !m.invited_by || !here.has(m.invited_by)).forEach(m => walk(m, 0))
  xs.forEach(m => walk(m, 0)) // a loop in invited_by still lists everyone
  return out
}

/*
 * A person is called by the roster's display name when the map gives one (display_from roster); else by the session
 * title its thread reports (what the sidebar shows), else the roster's seat name, else the seat id. One thread can sit several seats (a coordinator also on duty, a liaison holding a placeholder):
 * those keep the seat's own name after the title so the rows tell apart.
 */
function namer(wf: Workforce): (m: WorkforceMember) => string {
  const seats = new Map<string, Set<string>>()
  for (const d of wf.domains) for (const m of d.members) if (m.thread_title) seats.set(m.thread_title, (seats.get(m.thread_title) ?? new Set()).add(m.seat))
  return m => {
    if (m.display_name && m.display_from === 'roster') return m.display_name
    const own = m.title || m.seat
    if (!m.thread_title) return own
    return (seats.get(m.thread_title)?.size ?? 0) > 1 && own !== m.thread_title ? `${m.thread_title} · ${own}` : m.thread_title
  }
}

/*
 * A seat the roster holds only by its session id (a temporary seat with no title) would read as the bare local_<uuid>:
 * it reads as its session's heartbeat title when one is heard, else "session <8>", like a letter's address (I7).
 */
const BARE_SESSION = /^(?:thread:)?local_([0-9a-f]{8})-[0-9a-f-]+$/
function personName(name: string, m: WorkforceMember, live: AgentThread | null): string {
  const bare = BARE_SESSION.exec(name)
  if (!bare || name !== m.seat) return name
  return live?.title?.trim() || `session ${bare[1]}`
}

export function crewOf(wf: Workforce, letters: LetterRow[], threads: AgentThread[], statuses: SeatStatus[]): Dept[] {
  const nameOf = namer(wf)
  // The workforce names a thread by the desktop's id (thread:local_…), the beats by the vendor's transcript id; both
  // carry the session title the beats report, so a person is joined by id when they agree, else by that title. A
  // thread can have several rows (epochs): the newest heard wins.
  const bare = (t: string) => t.replace(/^thread:/, '')
  const byThread = new Map<string, AgentThread>()
  const keep = (k: string | undefined, t: AgentThread) => { if (!k) return; const had = byThread.get(k); if (!had || Date.parse(t.at) > Date.parse(had.at)) byThread.set(k, t) }
  for (const t of threads) { keep(bare(t.thread), t); keep(t.title ? `title:${t.title}` : undefined, t) }
  const bySession = (m: WorkforceMember) => (m.sessions ?? []).map(x => byThread.get(x.thread)).find(Boolean)
  // The map's sessions list is the join; the thread id and then the title stand in where it is not given yet.
  const liveOf = (m: WorkforceMember) => bySession(m) || (m.thread && byThread.get(bare(m.thread))) || (!m.sessions && m.thread_title && byThread.get(`title:${m.thread_title}`)) || null
  const bySeat = new Map(statuses.map(s => [s.seat, s]))
  return wf.domains
    .filter(d => d.members.length > 0 || d.domain !== 'owner')
    .slice()
    .sort((a, b) => a.order - b.order)
    .map(d => {
      const people = ordered(d.members).map(([m, depth]): Person => {
        const mine = new Set([m.seat, m.thread, ...m.addresses].filter(Boolean) as string[])
        const live = liveOf(m)
        return {
          ...m,
          domainId: d.domain,
          domainName: deptName(d),
          name: personName(nameOf(m), m, live),
          depth,
          live,
          status: bySeat.get(m.seat) ?? null,
          asksWaiting: letters.filter(l => mine.has(l.to) && openAsk(l)),
          asksOut: letters.filter(l => mine.has(l.from) && openAsk(l)),
          lastSign: latest(m.awake.last_beat, m.awake.last_read, m.awake.last_commit),
        }
      })
      return { id: d.domain, name: deptName(d), people, awake: people.filter(p => p.awake.value === 'awake').length }
    })
}

/** The letters a person sent or got, oldest first (a chat reads down). */
export function lettersOf(p: Person, letters: LetterRow[]): LetterRow[] {
  const mine = new Set([p.seat, p.thread, ...p.addresses].filter(Boolean) as string[])
  return letters.filter(l => mine.has(l.from) || mine.has(l.to)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

export const isSystem = (address: string, book: Map<string, Person>) => !book.has(address) && SYSTEM_SENDERS.includes(address)

/** Who a person writes with, most letters first: [address, person or null, got, sent]. */
export function partners(p: Person, letters: LetterRow[], book: Map<string, Person>): { address: string; who: Person | null; got: number; sent: number }[] {
  const mine = new Set([p.seat, p.thread, ...p.addresses].filter(Boolean) as string[])
  const rows = new Map<string, { address: string; who: Person | null; got: number; sent: number }>()
  for (const l of letters) {
    const out = mine.has(l.from), inn = mine.has(l.to)
    if (out === inn) continue
    const other = out ? l.to : l.from
    if (isSystem(other, book)) continue
    const who = book.get(other) ?? null
    const key = who?.seat ?? other
    const row = rows.get(key) ?? { address: key, who, got: 0, sent: 0 }
    if (out) row.sent++
    else row.got++
    rows.set(key, row)
  }
  return [...rows.values()].sort((a, b) => b.got + b.sent - (a.got + a.sent))
}

/** Letters between people (system notices left out), each pair counted once: for the whole crew's graph. */
export function pairCounts(letters: LetterRow[], book: Map<string, Person>): { a: string; b: string; n: number }[] {
  const out = new Map<string, number>()
  for (const l of letters) {
    const f = book.get(l.from), t = book.get(l.to)
    if (!f || !t || f.seat === t.seat) continue
    const k = [f.seat, t.seat].sort().join('|')
    out.set(k, (out.get(k) ?? 0) + 1)
  }
  return [...out.entries()].map(([k, n]) => { const [a, b] = k.split('|'); return { a, b, n } }).sort((x, y) => y.n - x.n)
}

/** The chain of leads above a person, nearest last. */
export function chainOf(p: Person, people: Person[]): Person[] {
  const bySeat = new Map(people.map(x => [x.seat, x]))
  const up: Person[] = []
  let at = p
  while (at.invited_by && bySeat.has(at.invited_by) && up.length < 6) {
    at = bySeat.get(at.invited_by)!
    if (up.includes(at)) break
    up.unshift(at)
  }
  return up
}

export const initials = (name: string) => name.split(/[\s/·_-]+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?'
