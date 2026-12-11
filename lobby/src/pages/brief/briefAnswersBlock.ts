/*
 * Asked, do agents answer with a page (#brief?b=brief-answers; line sdk-widget-shell): of the replies to a question
 * about progress, how many named the page that answers it (progress-ask-hint.py judges each). Every number is a reading
 * of the evaluation readout; one it has no value for says not measured, a failed read says why, never 0 (LAW-8).
 */

import { BLOCK_NAME, defineBlocks } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Reading, READ_MISS_TEXT, failKind, muted, notMeasured, plainReason, rowsOf } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { gaugeMain, type CardGauge, type CardSummary } from './cards/cardTypes'
import { blockModule } from './blockModule'

export const BRIEF_ANSWERS_BLOCKS = defineBlocks('brief-answers')
type Id = (typeof BRIEF_ANSWERS_BLOCKS)[number]
const PROGRESS = 'progress_reply_no_brief_ratio', CI = 'ci_reply_no_brief_ratio', AGAIN = 'ci_reask_15m'
export const BRIEF_ANSWERS_READINGS: Record<Id, string[]> = { 'brief-answers': [PROGRESS, CI, AGAIN] }

/** The readings say the share that gave no page; this is the other side of the same replies. */
const gaugeOf = (r: Reading | undefined): CardGauge | null =>
  r?.value == null || !r.samples ? null : { good: r.samples - Math.round(r.value * r.samples), of: r.samples, what: 'replies about progress gave a page' }

const rowOf = (asked: string, line: string, r: Reading | undefined, name: string): Cell[] => {
  const g = gaugeOf(r)
  return [{ text: asked }, { text: line }, g ? { text: `${g.good} of ${g.of}` } : notMeasured(r?.note ?? `${name}: the readout served no row`)]
}

export function briefAnswersBlock(id: Id, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const base = { id, title: BLOCK_NAME.get(id) ?? id, columns: ['Asked about', 'Of which domain', 'Gave a page'], cols: [{ wrap: 'word' as const }, { role: 'text' as const }, undefined], source: `evaluation readings (GET /api/v1/readings/evaluation: ${BRIEF_ANSWERS_READINGS[id].join(', ')})` }
  const face = { id, name: BLOCK_NAME.get(id) ?? id, scope: `last ${spec.days} whole days`, every: 'daily', href: '#brief?b=brief-answers', source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), exceptions: [], chart: null }
  if (!src.evaluation.ok) {
    const { text, raw } = plainReason(src.evaluation.reason)
    return { ...base, rows: [], empty: `readings not read: ${text}`, ...(raw ? { details: [raw] } : {}), card: { ...face, main: { value: '–', unit: 'gave a page' }, say: `${READ_MISS_TEXT[failKind(src.evaluation.reason)]}: ${text}`, state: 'unmeasured' } }
  }
  const progress = rowsOf(src.evaluation.data, PROGRESS)
  const all = progress.find(r => !r.labels?.domain)
  const again = rowsOf(src.evaluation.data, AGAIN)[0]
  const g = gaugeOf(all)
  const card: CardSummary = g
    ? { ...face, main: gaugeMain(g), gauge: g, say: `${g.good} of ${g.of} replies about progress gave a page`, state: g.good === g.of ? 'clear' : 'watch' }
    : { ...face, main: { value: '–', unit: 'gave a page' }, say: all?.note ?? `${PROGRESS}: not measured`, state: 'unmeasured' }
  return {
    ...base, card,
    rows: [
      rowOf('Progress', 'all', all, PROGRESS),
      ...progress.filter(r => r.labels?.domain).map(r => rowOf('Progress', r.labels!.domain!, r, PROGRESS)),
      rowOf('CI', 'all', rowsOf(src.evaluation.data, CI).find(r => !r.labels?.domain), CI),
      [{ text: 'CI, asked again within 15 minutes' }, { text: 'all' }, again?.value == null ? notMeasured(again?.note ?? `${AGAIN}: the readout served no row`) : again.value === 0 ? muted('0') : { text: `${again.value} times` }],
    ],
    rules: ['A reply counts when it names any #brief address, whether or not it was put in front of the person.'],
  }
}

/** Asked, do agents answer with a page (Brief spec 3b). */
export const BRIEF_ANSWERS = blockModule({ ids: BRIEF_ANSWERS_BLOCKS, readings: BRIEF_ANSWERS_READINGS, build: briefAnswersBlock, card: true })
