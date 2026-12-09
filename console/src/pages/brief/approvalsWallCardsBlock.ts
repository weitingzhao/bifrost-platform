/*
 * Walls that made cards (#brief?b=approvals-wall-cards; line 5-approvals): the times a platform action's tier stopped
 * an action and made it a card (LAW-1 五 5), over the last 30 days, as GET /api/v1/readings/wall-blocks answers it:
 * folded into walls (one tier of one action, named by its declaration's id), each with its count, the seats that hit
 * it, and its cards with what became of them and their scope. From the event ledger's approval_seen, so pruned approval
 * records still count; a card recorded before the requester was carried counts for its wall with the seat unmeasured.
 *
 * Not the evaluation readout's wall_blocks (audit-refused, station-lines): that one counts the changes CI, the landing
 * train, the PROD gate and delivery stopped, by commit; this one is the action cards alone.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents ·
 * wall-blocks, ZONE-2), get_brief from the platform (/api/v1/readings/wall-blocks). The route answers one object. A
 * failed read, or an answer that says it could not look (error), says why, never 0 (LAW-8). Every count is the
 * route's (total, each wall's count and by_seat, seat_unmeasured); this file only orders and says them.
 * Made by scripts/ui-blocks/new_block.py --shape object.
 */

import { defineBlocks } from './blockRegistry'
import { type Cell, muted } from './briefCells'
import { blockSource } from './blockSource'
import { CT_DAY, clip, isObj } from './briefKit'
import { type CardFace, type Face, answerObject, sourceBlock } from './sourceBlock'

export const APPROVALS_WALL_CARDS_BLOCKS = defineBlocks('approvals-wall-cards')

/** One card a wall made (approvalreadings.Block); seat "" is not measured. */
export type WallCard = { card: number; seat: string; at: string; status: string; decided_by?: string; scope?: string }
/** One wall's cards in the window, newest first (approvalreadings.WallBlocks). */
export type Wall = { wall: string; action: string; tier: string; count: number; by_seat: Record<string, number>; blocks: WallCard[] }
/** The reading (approvalreadings.BlocksReading). */
export type ApprovalsWallCardsAnswer = { definition_version: string; from: string; to: string; total: number; walls: Wall[]; seat_unmeasured: number }

const isWall = (v: unknown): v is Wall =>
  isObj(v) && typeof v.wall === 'string' && typeof v.tier === 'string' && typeof v.count === 'number' && isObj(v.by_seat) && Array.isArray(v.blocks)
  && v.blocks.every(b => isObj(b) && typeof b.card === 'number' && typeof b.status === 'string')

/** The answer checked: the reading, or it throws, so a failed read is a reason, never an empty block. */
export function approvalsWallCardsOf(body: unknown): ApprovalsWallCardsAnswer {
  answerObject(body, 'Walls that made cards')
  if (typeof body.from !== 'string' || typeof body.to !== 'string' || typeof body.total !== 'number' || !Array.isArray(body.walls) || typeof body.seat_unmeasured !== 'number') {
    throw new Error('Walls that made cards: unexpected answer: no from, to, total, walls or seat_unmeasured')
  }
  if (!body.walls.every(isWall)) throw new Error('Walls that made cards: unexpected answer: a wall without wall, tier, count, by_seat or blocks')
  return body as ApprovalsWallCardsAnswer
}

/** Its source: the page asks the engine, get_brief the platform path (the route's default window, 30 days). */
export const APPROVALS_WALL_CARDS_SOURCE = blockSource<ApprovalsWallCardsAnswer>({
  name: 'approvals-wall-cards', label: 'walls that made cards', path: '/api/v1/readings/wall-blocks', engine: { group: 'agents', name: 'wall-blocks', params: {} },
  parse: approvalsWallCardsOf, page: { staleTime: 60_000, retry: false },
})

/** Cards shown in a wall's row, newest first; the rest are said as +N. */
const CARDS_SHOWN = 4
/** Walls in the card's chart, the most first (the route's order). */
const CHART_WALLS = 6

const windowText = (a: ApprovalsWallCardsAnswer) => {
  const f = Date.parse(a.from), t = Date.parse(a.to)
  return Number.isFinite(f) && Number.isFinite(t) ? `${CT_DAY.format(f)} – ${CT_DAY.format(t)}` : `${a.from} – ${a.to}`
}
/** The seats as the route counts them, the most first; "unmeasured" is the route's own key for a seat not known. */
const seatsCell = (w: Wall): Cell => {
  const s = Object.entries(w.by_seat).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
  const text = s.map(([k, n]) => `${k} ${n}`).join(' · ')
  return s.length ? { text: clip(text, 80), title: text } : muted('–')
}
const cardsCell = (w: Wall): Cell => {
  const shown = w.blocks.slice(0, CARDS_SHOWN).map(b => `#${b.card} ${b.status}${b.scope ? ` (${b.scope})` : ''}`)
  const more = w.blocks.length - shown.length
  const title = w.blocks.map(b => `#${b.card} ${b.status}${b.decided_by ? ` by ${b.decided_by}` : ''}${b.scope ? `, ${b.scope}` : ''}, ${b.seat || 'seat unmeasured'}, ${b.at}`).join('\n')
  return { text: `${shown.join(' · ')}${more > 0 ? ` +${more} more` : ''}`, title }
}

/** The full form (XL, as=page, as=text): one row per wall, the most cards first (the route's order). */
function table(answer: ApprovalsWallCardsAnswer): Face {
  const a = answer
  const notes = [`Window ${windowText(a)}, dates in Chicago, ending when it was read; definition ${a.definition_version}.`, ...(a.seat_unmeasured > 0 ? [`${a.seat_unmeasured} card${a.seat_unmeasured === 1 ? '' : 's'} with the seat unmeasured: no requester on the record, or a requester no seat sits as.`] : [])]
  if (a.walls.length === 0) return { rows: [], empty: `No wall made a card in ${windowText(a)}.`, notes }
  return {
    notes,
    rows: a.walls.map(w => [{ text: w.wall, title: w.action }, { text: w.tier }, { text: String(w.count) }, seatsCell(w), cardsCell(w)]),
  }
}

/** The card (S): how many cards the walls made in the window, and which wall made the most. Reported, not judged:
 *  a wall making a card is the tier doing its work, so the card is clear whenever it is read. */
function card(answer: ApprovalsWallCardsAnswer): CardFace {
  const a = answer
  const side = a.seat_unmeasured > 0 ? [`${a.seat_unmeasured} with the seat unmeasured`] : []
  if (a.walls.length === 0) {
    return { at: a.to, main: { value: '0', unit: 'cards', aside: windowText(a) }, say: 'No wall made a card in the window.', state: 'clear', chart: null, zero: true }
  }
  const top = a.walls[0]!
  return {
    at: a.to,
    main: { value: String(a.total), unit: `card${a.total === 1 ? '' : 's'} from ${a.walls.length} wall${a.walls.length === 1 ? '' : 's'}`, aside: windowText(a) },
    say: `Most from ${top.wall} (tier ${top.tier}): ${top.count}.`,
    state: 'clear',
    chart: { kind: 'columns', parts: a.walls.slice(0, CHART_WALLS).map(w => ({ key: 'grey-2' as const, label: w.action, value: w.count, title: `${w.wall}: ${w.count} card${w.count === 1 ? '' : 's'}` })) },
    ...(side.length ? { side } : {}),
  }
}

/** Walls that made cards (Brief spec 3b): its blocks, and the source they read. */
export const APPROVALS_WALL_CARDS = sourceBlock({
  ids: APPROVALS_WALL_CARDS_BLOCKS, source: APPROVALS_WALL_CARDS_SOURCE, scope: 'every wall and seat · 30 d', unit: 'cards',
  frame: {
    columns: ['Wall', 'Tier', 'Cards', 'By seat', 'Newest cards'],
    cols: [{ width: '26%', wrap: 'word' as const }, undefined, undefined, { role: 'text' as const, wrap: 'word' as const }, { role: 'text' as const, wrap: 'word' as const }],
    source: `/api/v1/readings/wall-blocks (engine agents · wall-blocks): the event ledger's approval_seen, the last 30 days`,
    rules: ['A wall is one tier of one platform action (action.<id>, or action.<id>.<tier> where its parameters raise it); every card is one time a wall stopped an action. Counted by the route.'],
  },
  table, card,
})
export const approvalsWallCardsBlock = APPROVALS_WALL_CARDS.build
