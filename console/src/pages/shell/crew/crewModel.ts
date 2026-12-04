import type { LetterRow } from '@bifrost/ui/communication'
import type { AgentThread } from '@/api/agentThreads'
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

export function crewOf(wf: Workforce, letters: LetterRow[], threads: AgentThread[], statuses: SeatStatus[]): Dept[] {
  const byThread = new Map(threads.map(t => [t.thread, t]))
  const bySeat = new Map(statuses.map(s => [s.seat, s]))
  return wf.domains
    .filter(d => d.members.length > 0 || d.domain !== 'owner')
    .slice()
    .sort((a, b) => a.order - b.order)
    .map(d => {
      const people = ordered(d.members).map(([m, depth]): Person => {
        const mine = new Set([m.seat, m.thread, ...m.addresses].filter(Boolean) as string[])
        return {
          ...m,
          domainId: d.domain,
          domainName: deptName(d),
          name: m.title || m.seat,
          depth,
          live: (m.thread && byThread.get(m.thread)) || null,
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
