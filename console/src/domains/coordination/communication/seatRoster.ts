import type { Member, Membership } from '@bifrost/ui/communication'
import { notServedText } from '@/api/engineGroupRead'
import { engineQueryKey, engineUnreachableText, readEngine } from '@/api/engine'
import { engineServes, type EngineLive } from '@/api/engineLive'

/*
 * Who sits which seat, read live (the map line's GET /api/v1/catalog/seats, platform 3f804e06/f2744415; through the
 * engine /engine/v1/catalog?read=seats). A copy of seats.yaml cannot name a session opened after it was taken (such a
 * session shows as a raw thread id "not in the seat roster"), so there is no copy: when the roster cannot be read,
 * membership is unknown and the page says why.
 */

/** One seat as the roster serves it. */
export type SeatRow = {
  seat: string
  name?: string
  thread?: string
  domain?: string | null
  domain_name?: string
  also_domains?: string[]
  kind?: string
  harness?: string
  mailbox?: string
  charter?: string
  started?: string
  ended?: string | null
  /** Whom the seat reports to, as the roster writes it (roster.seats[].reports_to); absent at the top. */
  reports_to?: string
}
/** The people of the roster as written (seats.yaml humans: {id: owner, role: lawgiver, …}). */
export type HumanRow = { id?: string; role?: string; name?: string; harness?: string; mailbox?: string }
export type SeatRoster = { commit?: string; at?: string; seats: SeatRow[]; domains?: Record<string, string>; humans?: HumanRow[] }

const PATH = '/engine/v1/catalog'
/** The roster is read through the engine where the engine lists catalog?read=seats (GET /engine/v1/live). */
export const engineSeatsOn = (live: EngineLive | null | undefined): boolean => engineServes(live, PATH, 'seats')
export const seatsQueryKey = (viaEngine: boolean) => (viaEngine ? engineQueryKey(PATH, { read: 'seats' }) : ['catalog', 'seats'])

function parse(body: unknown): SeatRoster {
  const b = body as Partial<SeatRoster> | null
  if (!b || !Array.isArray(b.seats)) throw new Error('seat roster: the answer has no seats')
  // The people are in the roster as written (platform f2744415: roster.humans); an older platform has none.
  const written = (body as { roster?: { humans?: unknown } } | null)?.roster?.humans
  const humans = Array.isArray(written) ? written.filter((h): h is HumanRow => !!h && typeof h === 'object' && typeof (h as HumanRow).id === 'string') : undefined
  // Who reports to whom is in the roster as written (seats[].reports_to); the served rows do not carry it.
  const lead = new Map<string, string>()
  const writtenSeats = (body as { roster?: { seats?: unknown } } | null)?.roster?.seats
  if (Array.isArray(writtenSeats)) for (const w of writtenSeats as { id?: unknown; reports_to?: unknown }[]) if (typeof w?.id === 'string' && typeof w.reports_to === 'string') lead.set(w.id, w.reports_to)
  const seats = lead.size ? b.seats.map(x => (lead.has(x.seat) ? { ...x, reports_to: lead.get(x.seat)! } : x)) : b.seats
  return { seats, ...(b.commit ? { commit: b.commit } : {}), ...(b.at ? { at: b.at } : {}), ...(b.domains ? { domains: b.domains } : {}), ...(humans ? { humans } : {}) }
}

/** The roster, through the engine (an unreached engine is said so); `viaEngine` false (the engine does not list the
 *  read, or none runs) fails as not served. */
export async function fetchSeatRoster(viaEngine: boolean, signal?: AbortSignal): Promise<SeatRoster> {
  if (!viaEngine) throw new Error(notServedText('seats'))
  const a = await readEngine<unknown>(PATH, { query: { read: 'seats' }, ...(signal ? { signal } : {}) })
  if (!a.reached) throw new Error(engineUnreachableText(a))
  if (a.data == null) throw new Error('seat roster (engine): ' + (a.evidence.map(e => e.detail ?? e.outcome).join('; ') || 'no data'))
  return parse(a.data)
}

const ROLE: Record<string, Membership['role']> = { owner: 'owner', temporary: 'temporary', human: 'human', outside: 'outside' }

/**
 * The roster as members: one per session (its thread, as the letters name it), with every seat it sits. A seat
 * nobody sits (no thread) or one that ended is no member: nothing to match a letter to. A seat's domain is its own; no
 * domain is none.
 */
export function membersOfRoster(r: SeatRoster): Member[] {
  const out = new Map<string, Member>()
  // The tool and the mailbox, as the roster says (harness; mailbox: registered); none when it says nothing.
  const toolOf = (harness?: string): Partial<Member> => (harness ? { tool: harness } : {})
  const mailboxOf = (mailbox?: string): Partial<Member> => (mailbox ? { mailbox: mailbox === 'registered' ? 'registered' : 'not registered' } : {})
  for (const s of r.seats) {
    // A temporary seat that ended is nobody's now (the engine's rule too, 17c30a7).
    if (!s.thread || s.ended) continue
    const membership: Membership = { seat: s.seat, organization: s.domain_name || s.domain || 'no domain', domain: s.domain || null, role: ROLE[s.kind ?? ''] ?? 'temporary' }
    const old = out.get(s.thread)
    out.set(s.thread, old
      // The owner seat names the member when a session sits several.
      ? { ...toolOf(s.harness), ...mailboxOf(s.mailbox), ...old, label: membership.role === 'owner' && old.memberships[0]?.role !== 'owner' ? (s.name || s.seat) : old.label, memberships: membership.role === 'owner' ? [membership, ...old.memberships] : [...old.memberships, membership] }
      : { id: s.thread, label: s.name || s.seat, memberships: [membership], ...toolOf(s.harness), ...mailboxOf(s.mailbox) })
  }
  // The people (the Owner): a member each, with no domain.
  for (const h of r.humans ?? []) if (h.id && !out.has(h.id)) out.set(h.id, { id: h.id, label: h.name || h.id, memberships: [{ seat: h.role || h.id, organization: 'people', domain: null, role: 'human' }], ...toolOf(h.harness), ...mailboxOf(h.mailbox) })
  return [...out.values()]
}

/** The members to show, and one sentence on where they come from (unknown, and why, when the roster is not read). */
export function seatSource(read: SeatRoster | undefined, error: unknown): { members: Member[]; note: string } {
  if (read) return { members: membersOfRoster(read), note: `Seats from the seat roster (read ${read.at ?? 'at an unknown time'}${read.commit ? ', infra ' + read.commit.slice(0, 8) : ''}); it says who sits which seat, not who is online.` }
  const why = error instanceof Error ? error.message : error ? String(error) : 'reading'
  return { members: [], note: `Seats unknown: the seat roster is not read (${why}). Members show as their thread ids, with no domain.` }
}

/**
 * The roster members last read on this page, for the shared context's adapter (which reads only an address): the
 * scope of a member in focus is its domain here. Empty until the roster is read: then no scope, never a guess.
 */
let known: readonly Member[] = []
export function noteRosterMembers(members: readonly Member[]): void { known = members }
export function domainOfMember(id: string | undefined): string | undefined {
  if (!id) return undefined
  return known.find(m => m.id === id)?.memberships.find(s => s.domain)?.domain ?? undefined
}
