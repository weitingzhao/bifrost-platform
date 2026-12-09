/*
 * Problems (#brief?b=bus-problems; line 8-2-comm-desk): Which problem letters (alerts, failed deliveries) of the last 7 days still wait for a verdict.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (bus · problems,
 * ZONE-2), get_brief from the platform (/api/v1/bus/problems). The route answers one object. A failed read, or an answer that
 * says it could not look (error), says why, never 0 (LAW-8). This file only picks and lays out what the source
 * answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py --shape object (8-2-comm-desk, 12-09, task m_01M9CRG3XD5YJT9GXFVQSSNNXQ).
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import { CT_DAY, clip } from './briefKit'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { agoText } from './lineBlocks'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'

export const BUS_PROBLEMS_BLOCKS = defineBlocks('bus-problems')
export type BusProblemsId = (typeof BUS_PROBLEMS_BLOCKS)[number]

/** One problem letter (coord.ProblemCase): what was sent, to whom, and where its verdict stands. */
export type ProblemCase = {
  kind: string; subject: string; event: string; row: string; receiver: string; letter_at: string; acked_at: string | null
  verdict: string; outcome: string; ref: string; verdict_by: string; verdict_at: string | null; closed: boolean
  /** closed, judged (a verdict, not closed), seen (acknowledged, no verdict) or sent. */
  state: string
}
/** What GET /api/v1/bus/problems answers (coord.ProblemReport): the counts are the route's, worked out over every case. */
export type BusProblemsAnswer = {
  since: string
  counts: { raised: number; seen: number; judged: number; real: number; false: number; closed: number; open: number }
  cases: ProblemCase[]
}

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: one object with its counts and cases, or it throws, so a failed read is a reason, never an empty block. */
export function busProblemsOf(body: unknown): BusProblemsAnswer {
  if (!isObj(body)) throw new Error('Problems: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (!isObj(body.counts) || typeof body.counts.raised !== 'number' || !Array.isArray(body.cases) || typeof body.since !== 'string')
    throw new Error('Problems: unexpected answer: no counts, cases or since')
  return body as unknown as BusProblemsAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const BUS_PROBLEMS_SOURCE = blockSource<BusProblemsAnswer>({
  name: 'bus-problems', label: 'problems', path: '/api/v1/bus/problems', engine: { group: 'bus', name: 'problems', params: {} },
  parse: busProblemsOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=bus-problems'
/** A case with no verdict yet: sent, or seen and not judged. */
const unjudged = (c: ProblemCase) => c.state === 'sent' || c.state === 'seen'
/** The order of the full form: no verdict first, then judged and still open, then closed; oldest letter first within each. */
const RANK: Record<string, number> = { sent: 0, seen: 1, judged: 2, closed: 3 }
const ordered = (cs: ProblemCase[]) => [...cs].sort((a, b) => (RANK[a.state] ?? 4) - (RANK[b.state] ?? 4) || Date.parse(a.letter_at) - Date.parse(b.letter_at))
/** A receiver as its session's short name (thread:local_0646257e-… → local_0646257e). */
const who = (actor: string) => actor.replace(/^thread:/, '').split('-')[0] ?? actor
const day = (iso: string) => CT_DAY.format(new Date(iso))

/** The full form (XL, as=page, as=text): one row per letter, the ones with no verdict first. */
function table(id: BusProblemsId, src: BriefSources, now: number): Block {
  const r = BUS_PROBLEMS_SOURCE.of(src)
  const base = {
    id, title: NAME.get(id) ?? id, columns: ['State', 'Subject', 'Kind', 'Receiver', 'Letter', 'Verdict'],
    cols: [undefined, { role: 'text' as const, wrap: 'word' as const }, undefined, undefined, undefined, { role: 'text' as const, wrap: 'word' as const }],
    source: '/api/v1/bus/problems (engine bus · problems)',
  }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `problems not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const verdict = (c: ProblemCase): Cell => (c.verdict ? { text: `${c.verdict}, ${c.outcome}${c.ref ? ` (${clip(c.ref, 60)})` : ''}` } : muted('none yet'))
  return {
    ...base, empty: `no problem letters since ${day(r.data.since)}`,
    rows: ordered(r.data.cases).map(c => [{ text: c.state }, { text: c.subject }, { text: c.kind }, { text: who(c.receiver) }, { text: agoText(c.letter_at, now) }, verdict(c)]),
  }
}

/** The card (S): how many letters still wait for a verdict; the counts are the route's own. */
function card(id: BusProblemsId, src: BriefSources, now: number): CardSummary {
  const r = BUS_PROBLEMS_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'problem letters of the last 7 days with no verdict', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, exceptions: [], main: { value: '–', unit: 'unjudged' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured' }
  }
  const { counts, cases, since } = r.data
  const waiting = ordered(cases.filter(unjudged))
  const exceptions: CardException[] = waiting.slice(0, 3).map(c => ({ key: 'you', text: clip(c.subject, 48), aside: `${who(c.receiver)}, ${agoText(c.letter_at, now)}`, href: HREF, title: `${c.subject} (${c.event}, ${c.row})` }))
  return {
    ...base, exceptions,
    main: { value: String(waiting.length), unit: 'unjudged', tone: waiting.length ? 'you' : 'done' },
    say: `${waiting.length} of ${counts.raised} problem letters since ${day(since)} have no verdict; ${counts.judged} judged (${counts.real} real, ${counts.false} false), ${counts.closed} closed.`,
    state: waiting.length ? 'watch' : 'clear',
  }
}

export function busProblemsBlock(id: BusProblemsId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src, now), card: card(id, src, now) }
}

/** Problems (Brief spec 3b): its blocks, and the source they read. */
export const BUS_PROBLEMS = blockModule({ ids: BUS_PROBLEMS_BLOCKS, readings: noReadings(BUS_PROBLEMS_BLOCKS), build: busProblemsBlock, card: true, sources: [BUS_PROBLEMS_SOURCE] })
