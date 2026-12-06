/**
 * The seat in whoami: which roster seat the caller's thread sits, its domain,
 * and from its identity card (agent-config/charters/cards/<seat>.yaml) what
 * it decides alone and its walls, so an agent can check its own authority at
 * any point of a session, not only when the card is handed over at start.
 *
 * The roster is the one send_message resolves roster:<seat> with (roster.ts),
 * and the card is read at the same commit; source names both.
 */
import { loadRoster, type RosterSeat } from './roster.js'

export const CARDS_DIR = 'agent-config/charters/cards'

export interface SeatFields {
  seat?: string | null
  domain?: string
  also_domains?: string[]
  decide_alone?: string[]
  walls?: string[]
  source?: string
  seat_error?: string
  card_error?: string
  /** A temporary seat has no card of its own: whose brief bounds it and whose walls it stands inside. */
  bounds?: string
}

/** The block list under a top-level key of a card ("key:" then "  - item" lines). */
export function cardList(text: string, key: string): string[] | undefined {
  const lines = text.split('\n')
  const at = lines.findIndex(l => l.replace(/\s+$/, '') === `${key}:`)
  if (at < 0) return undefined
  const out: string[] = []
  for (const line of lines.slice(at + 1)) {
    if (/^\S/.test(line)) break
    const m = /^\s+-\s+(.*\S)\s*$/.exec(line)
    if (m) out.push(m[1])
  }
  return out
}

/** The seat a thread sits: the roster row whose session is the thread's (a liaison does not sit the seat). */
export function seatOfActor(actor: string, seats: readonly RosterSeat[]): RosterSeat | undefined {
  const session = actor.startsWith('thread:') ? actor.slice('thread:'.length) : ''
  if (!session) return undefined
  return seats.find(s => s.session === session)
}

/** The seat fields for an actor; a roster that cannot be read is seat_error, never a failure of whoami. */
export function seatFields(actor: string | undefined, roster: typeof loadRoster = loadRoster): SeatFields {
  let r: ReturnType<typeof loadRoster>
  try {
    r = roster()
  } catch (e) {
    return { seat_error: `the roster cannot be read: ${e instanceof Error ? e.message : String(e)}` }
  }
  const seat = actor ? seatOfActor(actor, r.seats) : undefined
  if (!seat) return { seat: null }
  const out: SeatFields = { seat: seat.id, domain: seat.domain_id }
  if (seat.also_domain_ids) out.also_domains = seat.also_domain_ids
  const card = `${CARDS_DIR}/${seat.id}.yaml`
  out.source = `${r.source}: agent-config/charters/seats.yaml, ${card}`
  try {
    const text = r.read(card)
    out.decide_alone = cardList(text, 'decide_alone')
    out.walls = cardList(text, 'walls')
  } catch {
    if (seat.kind !== 'temporary') {
      out.card_error = `${card} cannot be read`
      return out
    }
    // A temporary seat has no card (the platform's seat card says its bounds
    // are the brief of the seat that invited it): it decides nothing alone and
    // stands inside the walls of the seat it works for (pilot of 2026-12-06,
    // ui-pm-r3: card_error left it guessing from may).
    const host = seat.works_for ?? seat.invited_by
    out.bounds = `a temporary seat: no card of its own; what it may do is the brief from ${seat.invited_by ?? 'the seat that invited it'}` +
      (host ? `, inside the walls of ${host}` : '')
    out.decide_alone = []
    if (host) {
      const hostCard = `${CARDS_DIR}/${host}.yaml`
      try {
        out.walls = cardList(r.read(hostCard), 'walls')
        out.source = `${r.source}: agent-config/charters/seats.yaml, ${hostCard}`
      } catch {
        out.card_error = `${hostCard} cannot be read`
      }
    }
  }
  return out
}
