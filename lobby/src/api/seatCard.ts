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
  const body = await readThroughEngine<Partial<SeatCard>>('catalog', 'seat', { id: seat }, signal)
  if (!body.seat) throw new Error('Seat card: incomplete answer')
  return { seat: body.seat, as_of: body.as_of ?? '', domains: body.domains ?? [], card: body.card, note: body.note }
}
