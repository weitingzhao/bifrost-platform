/*
 * Problems (#brief?b=bus-problems; line 8-2-comm-desk): Which problem letters (alerts, failed deliveries) of the last 7 days still wait for a verdict.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (bus · problems,
 * ZONE-2), get_brief from the platform (/api/v1/bus/problems). The route answers one object. A failed read, or an answer that
 * says it could not look (error), says why, never 0 (LAW-8). This file only picks and lays out what the source
 * answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py --shape object (8-2-comm-desk, 12-09, task m_01M9CRG3XD5YJT9GXFVQSSNNXQ).
 */

import { defineBlocks } from './blockRegistry'
import { type Cell, muted } from './briefCells'
import { CT_DAY, clip, isObj } from './briefKit'
import type { CardException } from './cards/cardTypes'
import { agoText } from './lineBlocks'
import { blockSource } from './blockSource'
import { type CardFace, type Face, answerObject, sourceBlock } from './sourceBlock'

export const BUS_PROBLEMS_BLOCKS = defineBlocks('bus-problems')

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

/** The answer checked: one object with its counts and cases, or it throws, so a failed read is a reason, never an empty block. */
export function busProblemsOf(body: unknown): BusProblemsAnswer {
  answerObject(body, 'Problems')
  if (!isObj(body.counts) || typeof body.counts.raised !== 'number' || !Array.isArray(body.cases) || typeof body.since !== 'string')
    throw new Error('Problems: unexpected answer: no counts, cases or since')
  return body as unknown as BusProblemsAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const BUS_PROBLEMS_SOURCE = blockSource<BusProblemsAnswer>({
  name: 'bus-problems', label: 'problems', engine: { group: 'bus', name: 'problems', params: {} },
  parse: busProblemsOf, page: { staleTime: 60_000, retry: false },
})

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
function table(answer: BusProblemsAnswer, now: number): Face {
  const verdict = (c: ProblemCase): Cell => (c.verdict ? { text: `${c.verdict}, ${c.outcome}${c.ref ? ` (${clip(c.ref, 60)})` : ''}` } : muted('none yet'))
  return {
    empty: `no problem letters since ${day(answer.since)}`,
    rows: ordered(answer.cases).map(c => [{ text: c.state }, { text: c.subject }, { text: c.kind }, { text: who(c.receiver) }, { text: agoText(c.letter_at, now) }, verdict(c)]),
  }
}

/** The problems not closed: one letter each, though it was raised many times; the newest of its letters says whether it
 *  is closed, the oldest one that is not, since when. A letter waits for a verdict whether or not what it told of still
 *  goes on, so it is owed and has not stopped (sdk-audit m_01M9JDV1SC). */
export function openOf(cases: readonly ProblemCase[]): ProblemCase[] {
  const by = new Map<string, ProblemCase[]>()
  for (const c of [...cases].sort((a, b) => Date.parse(b.letter_at) - Date.parse(a.letter_at))) { const k = `${c.kind} ${c.subject}`; by.set(k, [...(by.get(k) ?? []), c]) }
  return [...by.values()].flatMap(cs => (cs[0]!.closed ? [] : [{ ...cs[0]!, letter_at: (cs.filter(c => !c.closed).at(-1) ?? cs[0]!).letter_at }]))
}

/** The card (S): how many letters still wait for a verdict; the counts are the route's own. */
function card(answer: BusProblemsAnswer, now: number): CardFace {
  const { counts, cases, since } = answer
  const waiting = ordered(cases.filter(unjudged)), open = openOf(cases)
  const oldest = [...open].sort((a, b) => Date.parse(a.letter_at) - Date.parse(b.letter_at))[0]
  const exceptions: CardException[] = waiting.slice(0, 3).map(c => ({ key: 'you', text: clip(c.subject, 48), aside: `${who(c.receiver)}, ${agoText(c.letter_at, now)}`, href: HREF, title: `${c.subject} (${c.event}, ${c.row})` }))
  return {
    exceptions,
    counted: { n: open.length, called: 'problems not closed' },
    main: { value: String(waiting.length), unit: 'unjudged', tone: waiting.length ? 'you' : 'done' },
    say: `${oldest ? `The oldest, ${clip(oldest.subject, 48)}: first letter ${agoText(oldest.letter_at, now)} ago. ` : ''}${waiting.length} of ${counts.raised} problem letters since ${day(since)} have no verdict; ${counts.judged} judged (${counts.real} real, ${counts.false} false), ${counts.closed} closed.`,
    state: waiting.length ? 'watch' : 'clear',
  }
}

/** Problems (Brief spec 3b): its blocks, and the source they read. */
export const BUS_PROBLEMS = sourceBlock({
  ids: BUS_PROBLEMS_BLOCKS, source: BUS_PROBLEMS_SOURCE, scope: 'problem letters of the last 7 days with no verdict', unit: 'unjudged',
  frame: {
    columns: ['State', 'Subject', 'Kind', 'Receiver', 'Letter', 'Verdict'],
    cols: [undefined, { role: 'text' as const, wrap: 'word' as const }, undefined, undefined, undefined, { role: 'text' as const, wrap: 'word' as const }],
  },
  table, card,
})
export const busProblemsBlock = BUS_PROBLEMS.build
