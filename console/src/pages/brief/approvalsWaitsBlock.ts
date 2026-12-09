/*
 * Who waits on whom (#brief?b=approvals-waits; line 5-approvals): what the system waits on now, as GET
 * /api/v1/readings/waits answers it (LAW-6 八, #797): the approval cards still pending, the questions to the Owner still
 * open, and each seat whose latest status says it waits; who waits, on what, since when, until when at most, whom to
 * call when that passes, and which are past their until.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents · waits,
 * ZONE-2), get_brief from the platform (/api/v1/readings/waits). The route answers one object. A failed read, or an
 * answer that says it could not look (error), says why, never 0 (LAW-8). Every verdict is the route's: complete (the
 * four parts are there), overdue (max_until has passed), complete_ratio and overdue_not_rung. This file only orders,
 * counts the rows and says them; times are said as how long ago or how long to go from the route's own as_of.
 * Made by scripts/ui-blocks/new_block.py --shape object.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason, secondsText } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import { seatName } from './aliveBlocks'

export const APPROVALS_WAITS_BLOCKS = defineBlocks('approvals-waits')
export type ApprovalsWaitsId = (typeof APPROVALS_WAITS_BLOCKS)[number]

/** One thing waited on, as the route serves it (approvalreadings.Wait). */
export type Wait = {
  source: string
  ref: string
  waiting_for: string
  waiter?: string
  since?: string
  max_until?: string
  escalate_to?: string
  /** The seats waiter and escalate_to sit, when they are threads the roster seats (absent: none, or an older platform). */
  waiter_seat?: string
  escalate_seat?: string
  complete: boolean
  overdue: boolean
}
/** The reading (approvalreadings.Waits). */
export type ApprovalsWaitsAnswer = { as_of: string; waits: Wait[]; complete_ratio: number | null; overdue_not_rung: number }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)
const isWait = (v: unknown): v is Wait =>
  isObj(v) && typeof v.source === 'string' && typeof v.ref === 'string' && typeof v.waiting_for === 'string' && typeof v.complete === 'boolean' && typeof v.overdue === 'boolean'

/** The answer checked: the reading, or it throws, so a failed read is a reason, never an empty block. */
export function approvalsWaitsOf(body: unknown): ApprovalsWaitsAnswer {
  if (!isObj(body)) throw new Error('Who waits on whom: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (typeof body.as_of !== 'string' || !Array.isArray(body.waits) || typeof body.overdue_not_rung !== 'number' || !(body.complete_ratio === null || typeof body.complete_ratio === 'number')) {
    throw new Error('Who waits on whom: unexpected answer: no as_of, waits, complete_ratio or overdue_not_rung')
  }
  if (!body.waits.every(isWait)) throw new Error('Who waits on whom: unexpected answer: a wait without source, ref, waiting_for, complete or overdue')
  return body as ApprovalsWaitsAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const APPROVALS_WAITS_SOURCE = blockSource<ApprovalsWaitsAnswer>({
  name: 'approvals-waits', label: 'who waits on whom', path: '/api/v1/readings/waits', engine: { group: 'agents', name: 'waits', params: {} },
  parse: approvalsWaitsOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=approvals-waits'
const SOURCE_WORD: Record<string, string> = { approval: 'card', question: 'question', seat: 'seat' }

/** Past the until first, then the ones missing a part, then the rest; the route's order (oldest since first) within. */
const rank = (w: Wait) => (w.overdue ? 0 : !w.complete ? 1 : 2)
const ordered = (a: ApprovalsWaitsAnswer) => a.waits.map((w, i) => ({ w, i })).sort((x, y) => rank(x.w) - rank(y.w) || x.i - y.i).map(x => x.w)

/** How long from the route's as_of to a time, in words; null without a time. */
const span = (at: string | undefined, asOf: number): number | null => {
  const t = at ? Date.parse(at) : NaN
  return Number.isFinite(t) && Number.isFinite(asOf) ? (asOf - t) / 1000 : null
}
const missing = (what: string): Cell => muted('missing', `the wait does not say ${what} (LAW-6 八)`)
const sinceCell = (w: Wait, asOf: number): Cell => {
  const s = span(w.since, asOf)
  return s == null ? missing('since when') : { text: `${secondsText(s)} ago`, title: w.since }
}
const untilCell = (w: Wait, asOf: number): Cell => {
  const s = span(w.max_until, asOf)
  if (s == null) return missing('until when at most')
  return w.overdue ? { text: `passed ${secondsText(s)} ago`, title: w.max_until, tone: 'down' } : { text: `in ${secondsText(-s)}`, title: w.max_until }
}
/** A party as a person reads it: the seat's name, or a thread no seat has, by the head of its id; the id on hover. */
const party = (actor: string, seat: string | undefined): string => {
  const id = seat || /^roster:(.+)$/.exec(actor)?.[1]
  if (id) return seatName(id)
  const thread = /^thread:(?:local_)?([0-9a-f]{8})/.exec(actor)
  return thread ? `thread ${thread[1]} (no seat)` : actor
}
const who = (w: Wait) => party(w.waiter || w.ref, w.waiter_seat)

/** The full form (XL, as=page, as=text): one row per wait, past the until first. */
function table(id: ApprovalsWaitsId, src: BriefSources): Block {
  const r = APPROVALS_WAITS_SOURCE.of(src)
  const base = {
    id, title: NAME.get(id) ?? id, columns: ['Who waits', 'On what', 'Since', 'Until', 'Then call'],
    cols: [{ width: '18%', wrap: 'word' as const }, { role: 'text' as const, wrap: 'word' as const }, { role: 'text' as const, wrap: 'normal' as const }, { role: 'text' as const, wrap: 'normal' as const }, { role: 'text' as const, wrap: 'word' as const }],
    source: `/api/v1/readings/waits (engine agents · waits): pending cards, open questions, seats that say they wait`,
    wholeInText: true as const,
    rules: ['A wait is complete when it says what it waits for, since when, until when at most and whom to call then (LAW-6 八); overdue when its until has passed. Both are the route\'s.'],
  }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `who waits on whom not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const asOf = Date.parse(r.data.as_of)
  if (r.data.waits.length === 0) return { ...base, rows: [], empty: 'Nothing is waited on: no card pending, no question to the Owner open, no seat says it waits.' }
  return {
    ...base,
    rows: ordered(r.data).map(w => [
      { text: who(w), sub: w.source === 'seat' ? 'seat' : `${SOURCE_WORD[w.source] ?? w.source} ${w.ref}`, title: `${w.source} ${w.ref}` },
      { text: w.waiting_for },
      sinceCell(w, asOf),
      untilCell(w, asOf),
      w.escalate_to ? { text: party(w.escalate_to, w.escalate_seat), title: w.escalate_to } : missing('whom to call'),
    ]),
  }
}

const exceptionOf = (w: Wait): CardException => ({
  key: w.overdue ? 'you' : 'idle',
  text: `${who(w)} → ${w.waiting_for}`,
  aside: w.overdue ? 'past until' : 'missing parts',
  href: HREF,
  title: `${w.source} ${w.ref}: ${w.waiting_for}`,
})

/** The card (S): how many things are waited on now, how many are past their until, and how many say all four. */
function card(id: ApprovalsWaitsId, src: BriefSources, now: number): CardSummary {
  const r = APPROVALS_WAITS_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'cards, questions and seats, now', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, at: new Date(now).toISOString(), main: { value: '–', unit: 'waits' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured', exceptions: [], chart: null }
  }
  const a = r.data
  const n = a.waits.length
  if (n === 0) {
    return { ...base, at: a.as_of, main: { value: '0', unit: 'waits' }, say: 'Nothing is waited on now.', state: 'clear', exceptions: [], chart: null, zero: true }
  }
  const rows = ordered(a)
  const overdue = rows.filter(w => w.overdue)
  const partial = rows.filter(w => !w.overdue && !w.complete)
  const onTime = rows.filter(w => !w.overdue && w.complete)
  const share = a.complete_ratio == null ? 'not measured' : `${Math.round(a.complete_ratio * 100)}%`
  return {
    ...base,
    at: a.as_of,
    main: { value: String(n), unit: `wait${n === 1 ? '' : 's'}`, ...(a.overdue_not_rung > 0 ? { tone: 'you' as const, aside: `${a.overdue_not_rung} past until` } : {}) },
    say: `${a.overdue_not_rung} past their until with no bell rung; ${share} say what, since, until and whom to call.`,
    state: overdue.length || partial.length ? 'watch' : 'clear',
    exceptions: [...overdue, ...partial].slice(0, 3).map(exceptionOf),
    chart: {
      kind: 'segments', parts: [
        { key: 'you' as const, label: 'past until', value: overdue.length, title: `${overdue.length} past their until` },
        { key: 'idle' as const, label: 'missing parts', value: partial.length, title: `${partial.length} not saying all four (what, since, until, whom to call)` },
        { key: 'waiting' as const, label: 'in time', value: onTime.length, title: `${onTime.length} complete and within their until` },
      ].filter(p => p.value > 0),
    },
  }
}

export function approvalsWaitsBlock(id: ApprovalsWaitsId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Who waits on whom (Brief spec 3b): its blocks, and the source they read. */
export const APPROVALS_WAITS = blockModule({ ids: APPROVALS_WAITS_BLOCKS, readings: noReadings(APPROVALS_WAITS_BLOCKS), build: approvalsWaitsBlock, card: true, sources: [APPROVALS_WAITS_SOURCE] })
