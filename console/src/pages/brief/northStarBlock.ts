/*
 * North star (#brief?b=north-star; line 5-approvals): the end goal in one statement and the capability ladder toward
 * it (ISSUE-126), as GET /api/v1/agentrt/ledger/north-star answers it: each rung's state as the ledger computes it (a
 * rung is reached only when the audit concludes 达到 on north-star/<id>; its linked items' rollup shows the work toward
 * it and never reaches it alone), and next, the first rung not reached.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents ·
 * north-star, ZONE-2), get_brief from the platform (/api/v1/agentrt/ledger/north-star). The route answers one object. A
 * failed read, or an answer that says it could not look (error), says why, never 0 (LAW-8). Every state, reason and
 * share is the route's; this file only counts the rungs it calls ok and says them.
 * Made by scripts/ui-blocks/new_block.py --shape object.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary, Mark } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import { clip } from './briefKit'

export const NORTH_STAR_BLOCKS = defineBlocks('north-star')
export type NorthStarId = (typeof NORTH_STAR_BLOCKS)[number]

/** One rung as the route serves it (ledger.RungView), the fields the block uses. */
export type Rung = {
  id: string
  title: string
  accumulates: string
  breakthrough: string
  items: string[]
  state: { status: string; status_reason: string }
  rollup: { items_done: number; items_total: number; percent_done: number | null }
  linked: unknown[]
}
/** The page (ledger.NorthStarView). */
export type NorthStarAnswer = { statement: string; ideal: string; rungs: Rung[]; next: string; computed_at: string }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)
const isRung = (v: unknown): v is Rung =>
  isObj(v) && typeof v.id === 'string' && typeof v.title === 'string' && typeof v.breakthrough === 'string'
  && isObj(v.state) && typeof v.state.status === 'string' && typeof v.state.status_reason === 'string'
  && isObj(v.rollup) && typeof v.rollup.items_done === 'number' && typeof v.rollup.items_total === 'number' && Array.isArray(v.linked)

/** The answer checked: the page, or it throws, so a failed read is a reason, never an empty block. */
export function northStarOf(body: unknown): NorthStarAnswer {
  if (!isObj(body)) throw new Error('North star: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (typeof body.statement !== 'string' || !Array.isArray(body.rungs) || typeof body.next !== 'string') {
    throw new Error('North star: unexpected answer: no statement, rungs or next')
  }
  if (!body.rungs.every(isRung)) throw new Error('North star: unexpected answer: a rung without id, title, breakthrough, state, rollup or linked')
  return body as NorthStarAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const NORTH_STAR_SOURCE = blockSource<NorthStarAnswer>({
  name: 'north-star', label: 'north star', path: '/api/v1/agentrt/ledger/north-star', engine: { group: 'agents', name: 'north-star', params: {} },
  parse: northStarOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=north-star'

/** The ledger's state words as the brief says them, and their colour (card standard 4). */
const STATE: Record<string, { word: string; key: Mark }> = {
  ok: { word: 'reached', key: 'done' },
  warn: { word: 'partly (audit)', key: 'idle' },
  fail: { word: 'not reached (audit)', key: 'you' },
  pending: { word: 'not audited yet', key: 'doing' },
  unknown: { word: 'unmeasured', key: 'todo' },
}
const stateOf = (r: Rung) => STATE[r.state.status] ?? { word: r.state.status, key: 'none' as const }

const stateCell = (r: Rung): Cell => {
  const s = stateOf(r)
  return { text: s.word, title: r.state.status_reason, ...(r.state.status === 'fail' ? { tone: 'down' as const } : r.state.status === 'unknown' ? { tone: 'muted' as const } : {}) }
}
const itemsCell = (r: Rung): Cell =>
  r.linked.length === 0
    ? muted('none linked', 'no ledger item names this rung yet')
    : { text: `${r.rollup.items_done} of ${r.rollup.items_total} done`, ...(r.rollup.percent_done != null ? { sub: `${r.rollup.percent_done}%` } : {}), title: r.items.join(', ') }

/** The full form (XL, as=page, as=text): the statement over the ladder, one row per rung in order. */
function table(id: NorthStarId, src: BriefSources): Block {
  const r = NORTH_STAR_SOURCE.of(src)
  const base = {
    id, title: NAME.get(id) ?? id, columns: ['Rung', 'Breakthrough', 'State', 'Why', 'Items'],
    cols: [{ width: '16%', wrap: 'word' as const }, { role: 'text' as const, wrap: 'word' as const }, { role: 'text' as const, wrap: 'normal' as const }, { role: 'text' as const, wrap: 'word' as const }, { role: 'text' as const, wrap: 'normal' as const }],
    source: '/api/v1/agentrt/ledger/north-star (engine agents · north-star): the north star file, the ledger and the audit',
    wholeInText: true as const,
    rules: ['A rung is reached only when the audit concludes 达到 on north-star/<id>; its linked items show the work toward it and never reach it alone. Next is the first rung not reached. States are the ledger\'s.'],
  }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `north star not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const a = r.data
  return {
    ...base,
    notes: [`North star: ${a.statement}`, ...(a.ideal ? [`Ideal: ${a.ideal}`] : [])],
    rows: a.rungs.length === 0 ? [] : a.rungs.map(g => [
      { text: `${g.id} ${g.title}`, ...(g.id === a.next ? { sub: 'next' } : {}), title: g.accumulates },
      { text: g.breakthrough },
      stateCell(g),
      { text: g.state.status_reason },
      itemsCell(g),
    ]),
    ...(a.rungs.length === 0 ? { empty: 'The north star file holds no rung.' } : {}),
  }
}

/** The card (S): how many rungs the audit has reached, of all, and the next breakthrough. */
function card(id: NorthStarId, src: BriefSources, now: number): CardSummary {
  const r = NORTH_STAR_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'the capability ladder', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, at: new Date(now).toISOString(), main: { value: '–', unit: 'rungs reached' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured', exceptions: [], chart: null }
  }
  const a = r.data
  const n = a.rungs.length
  const reached = a.rungs.filter(g => g.state.status === 'ok').length
  const next = a.rungs.find(g => g.id === a.next)
  const say = next ? `Next: ${next.id} ${next.title}. ${clip(next.breakthrough, 120)}` : n ? 'Every rung is reached.' : 'The north star file holds no rung.'
  // Nothing audited and nothing linked on any rung: the ladder is not measured yet, so its 0 is no reading (LAW-8).
  const measured = a.rungs.some(g => g.state.status !== 'unknown')
  const flagged = a.rungs.filter(g => g.state.status === 'fail' || g.state.status === 'warn')
  const exceptions: CardException[] = [
    ...(next ? [next] : []),
    ...flagged.filter(g => g !== next),
  ].slice(0, 3).map(g => ({ key: stateOf(g).key, text: `${g.id} ${g.title}`, aside: g === next ? `next · ${stateOf(g).word}` : stateOf(g).word, href: HREF, title: g.state.status_reason }))
  return {
    ...base,
    at: a.computed_at || new Date(now).toISOString(),
    main: { value: measured ? String(reached) : '–', unit: `of ${n} rung${n === 1 ? '' : 's'} reached` },
    say: measured ? say : `No rung audited or linked to a ledger item yet. ${say}`,
    state: !measured ? 'unmeasured' : flagged.length ? 'watch' : 'clear',
    exceptions,
    side: [clip(a.statement, 160)],
    chart: n ? {
      kind: 'steps',
      parts: a.rungs.map(g => ({
        label: g.id, sub: stateOf(g).word,
        // Filled only when reached: the items' share is work toward a rung, never the rung (the route's rule).
        share: g.state.status === 'ok' ? 1 : g.state.status === 'unknown' ? null : 0,
        title: `${g.id} ${g.title}: ${g.state.status_reason}`, href: HREF,
      })),
    } : null,
  }
}

export function northStarBlock(id: NorthStarId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** North star (Brief spec 3b): its blocks, and the source they read. */
export const NORTH_STAR = blockModule({ ids: NORTH_STAR_BLOCKS, readings: noReadings(NORTH_STAR_BLOCKS), build: northStarBlock, card: true, sources: [NORTH_STAR_SOURCE] })
