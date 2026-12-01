import type { Member, Membership } from '@bifrost/ui/communication'
import { viewerRead } from '@/api/approvals'
import { engineQueryKey, engineUnreachableText, readEngine } from '@/api/engine'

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
}
/** The people of the roster as written (seats.yaml humans: {id: owner, role: lawgiver, …}). */
export type HumanRow = { id?: string; role?: string; name?: string; harness?: string; mailbox?: string }
export type SeatRoster = { commit?: string; at?: string; seats: SeatRow[]; domains?: Record<string, string>; humans?: HumanRow[] }

/** Where Agents reads the roster through the engine, by the platform's viewer_env (PROD has no engine yet). */
export const ENGINE_SEATS: Readonly<Partial<Record<string, boolean>>> = { stg: true }
export const engineSeatsOn = (env: string | null | undefined): boolean => {
  const key = (env ?? '').trim().toLowerCase()
  return key !== '' && Object.hasOwn(ENGINE_SEATS, key) && ENGINE_SEATS[key] === true
}
const PATH = '/engine/v1/catalog'
export const seatsQueryKey = (viaEngine: boolean) => (viaEngine ? engineQueryKey(PATH, { read: 'seats' }) : ['catalog', 'seats'])

function parse(body: unknown): SeatRoster {
  const b = body as Partial<SeatRoster> | null
  if (!b || !Array.isArray(b.seats)) throw new Error('seat roster: the answer has no seats')
  // The people are in the roster as written (platform f2744415: roster.humans); an older platform has none.
  const written = (body as { roster?: { humans?: unknown } } | null)?.roster?.humans
  const humans = Array.isArray(written) ? written.filter((h): h is HumanRow => !!h && typeof h === 'object' && typeof (h as HumanRow).id === 'string') : undefined
  return { seats: b.seats, ...(b.commit ? { commit: b.commit } : {}), ...(b.at ? { at: b.at } : {}), ...(b.domains ? { domains: b.domains } : {}), ...(humans ? { humans } : {}) }
}

/** The roster, through the engine (an unreached engine is said so) or directly; never a quiet switch between them. */
export async function fetchSeatRoster(viaEngine: boolean, signal?: AbortSignal): Promise<SeatRoster> {
  if (viaEngine) {
    const a = await readEngine<unknown>(PATH, { query: { read: 'seats' }, ...(signal ? { signal } : {}) })
    if (!a.reached) throw new Error(engineUnreachableText(a))
    if (a.data == null) throw new Error('seat roster (engine): ' + (a.evidence.map(e => e.detail ?? e.outcome).join('; ') || 'no data'))
    return parse(a.data)
  }
  const r = await viewerRead('Seat roster', '/api/v1/catalog/seats', signal)
  return parse(await r.json())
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
    const membership: Membership = { seat: s.seat, organization: 'Platform', domain: s.domain || null, role: ROLE[s.kind ?? ''] ?? 'temporary' }
    const old = out.get(s.thread)
    out.set(s.thread, old
      // The owner seat names the member when a session sits several.
      ? { ...toolOf(s.harness), ...mailboxOf(s.mailbox), ...old, label: membership.role === 'owner' && old.memberships[0]?.role !== 'owner' ? (s.name || s.seat) : old.label, memberships: membership.role === 'owner' ? [membership, ...old.memberships] : [...old.memberships, membership] }
      : { id: s.thread, label: s.name || s.seat, memberships: [membership], ...toolOf(s.harness), ...mailboxOf(s.mailbox) })
  }
  // The people (the Owner): a member each, with no domain.
  for (const h of r.humans ?? []) if (h.id && !out.has(h.id)) out.set(h.id, { id: h.id, label: h.name || h.id, memberships: [{ seat: h.role || h.id, organization: 'Platform', domain: null, role: 'human' }], ...toolOf(h.harness), ...mailboxOf(h.mailbox) })
  return [...out.values()]
}

/**
 * The tool and mailbox of the roster's members onto members read elsewhere (the engine's communication read, which
 * does not carry them yet), by id; nothing else of a member changes.
 */
export function withToolAndMailbox(members: readonly Member[], roster: readonly Member[]): Member[] {
  const byId = new Map(roster.map(m => [m.id, m]))
  return members.map(m => {
    const r = byId.get(m.id)
    return r && (r.tool || r.mailbox) ? { ...m, ...(m.tool ? {} : r.tool ? { tool: r.tool } : {}), ...(m.mailbox ? {} : r.mailbox ? { mailbox: r.mailbox } : {}) } : m
  })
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
