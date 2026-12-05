import { viewerRead } from '@/api/approvals'
import { readThroughEngine } from '@/api/engineGroupRead'

/*
 * One seat's card as the map computes it (GET /api/v1/catalog/seat?id=<seat>, map line): the roster row, each domain the
 * seat sits with its lights, and the seat's identity card as written beside the roster (what it owns, decides alone,
 * promises, the walls it keeps, the laws it cites, what is not its own). Read only; nothing here is the page's own.
 */

export type Light = { value: string; why: string }
export type CardDomain = {
  id: string
  status?: { name?: string; overall?: string; alive?: Light; interfaces?: Light; boundary?: Light; fresh?: Light; stale?: boolean }
}
export type IdentityCard = {
  as_of?: string
  owns?: string[]
  decide_alone?: string[]
  promises?: string[]
  walls?: string[]
  laws?: string[]
  must_answer?: string[]
  not_mine?: { to: string; what: string }[]
}
export type SeatCard = {
  seat: { seat: string; title?: string; domain?: string; domain_name?: string; kind?: string; harness?: string; charter?: string; account?: string }
  as_of: string
  domains: CardDomain[]
  card?: IdentityCard
  note?: string
}

export async function fetchSeatCard(seat: string, signal?: AbortSignal): Promise<SeatCard> {
  const body = await readThroughEngine('catalog', 'seat', { id: seat }, async () =>
    await (await viewerRead('Seat card', `/api/v1/catalog/seat?${new URLSearchParams({ id: seat })}`, signal)).json() as Partial<SeatCard>, signal)
  if (!body.seat) throw new Error('Seat card: incomplete answer')
  return { seat: body.seat, as_of: body.as_of ?? '', domains: body.domains ?? [], card: body.card, note: body.note }
}

/** How far a line's ledger is: done over done plus open, as the platform computed them; null when it has no items. */
export function ledgerPercent(l: { done: number; items: number } | undefined): number | null {
  if (!l) return null
  const all = l.done + l.items
  return all > 0 ? Math.round((l.done / all) * 100) : null
}

/** A light's value as a frame tone: good is ok, warn and bad as they are, anything else not known. */
export function lightTone(v: string | undefined): 'ok' | 'warn' | 'fail' | 'unknown' {
  return v === 'good' ? 'ok' : v === 'warn' || v === 'degraded' ? 'warn' : v === 'bad' || v === 'fail' || v === 'down' ? 'fail' : 'unknown'
}

/*
 * Who reports to a seat and what each said last (GET /api/v1/agentrt/team?seat=<seat>, coordination line I27):
 * summaries only, masked, over the last 7 days; the bodies stay with their recipients.
 */
export type Reported = { message_id: string; to: string; type: string; summary: string; at: string }
export type TeamReport = { seat: string; thread?: string; status: Reported | null; deliver: Reported | null }
export type Team = { seat: string; reports: TeamReport[]; since?: string; note?: string }

export async function fetchTeam(seat: string, signal?: AbortSignal): Promise<Team> {
  const body = await readThroughEngine('agents', 'team', { seat }, async () =>
    await (await viewerRead('Team', `/api/v1/agentrt/team?${new URLSearchParams({ seat })}`, signal)).json() as Partial<Team>, signal)
  return { seat: body.seat ?? seat, reports: Array.isArray(body.reports) ? body.reports : [], since: body.since, note: body.note }
}
