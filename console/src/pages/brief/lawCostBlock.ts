/*
 * Law cost and landing (#brief?b=law-cost; line 1-plan): What the laws cost and whether they land: how far the clauses have landed and when at this pace, blocks by law, the Owner's wait by law, and the commits the law scans flag.
 *
 * Every number is a reading's own value (GET /api/v1/readings/evaluation, law_landing_ratio, law_landing_eta_days, law_landings_added, law_blocks, law_wait_minutes, law_scan_origin, law_scan_label). A reading the readout
 * has no value for says not measured, a failed read says why, never 0 (LAW-8). This file only picks and lays out what
 * the readout computed (ZONE-2); a number that needs working out is worked out in the readout, not here.
 */

import { BLOCK_NAME, defineBlocks } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Reading, READ_MISS_TEXT, failKind, muted, notMeasured, plainReason, rowsOf, valueText } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { type CardSummary, gaugeMain } from './cards/cardTypes'
import { blockModule } from './blockModule'

export const LAW_COST_BLOCKS = defineBlocks('law-cost')
export type LawCostId = (typeof LAW_COST_BLOCKS)[number]
/** The evaluation readings it reads; the first is the card's number. */
export const LAW_COST_READINGS: Record<LawCostId, string[]> = { 'law-cost': ['law_landing_ratio', 'law_landing_eta_days', 'law_landings_added', 'law_blocks', 'law_wait_minutes', 'law_scan_origin', 'law_scan_label'] }

const HREF = '#brief?b=law-cost'

const labelsText = (r: Reading): Cell => {
  const l = Object.entries(r.labels ?? {}).map(([k, v]) => `${k}=${v}`).join(' ')
  return l ? { text: l } : muted('–')
}

/** The full form (XL, as=page, as=text): one row per reading row, as the readout serves it. */
function table(id: LawCostId, src: BriefSources): Block {
  const names = LAW_COST_READINGS[id]
  // cols: the two text columns wrap at words; Value stays a narrow number column (Brief spec 1, ADDING step 2).
  const base = { id, title: BLOCK_NAME.get(id) ?? id, columns: ['Reading', 'Labels', 'Value'], cols: [{ wrap: 'word' as const }, { role: 'text' as const, wrap: 'word' as const }, undefined], source: `evaluation readings (GET /api/v1/readings/evaluation: ${names.join(', ')})` }
  if (!src.evaluation.ok) {
    const { text, raw } = plainReason(src.evaluation.reason)
    return { ...base, rows: [], empty: `readings not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const ev = src.evaluation.data
  const rows: Cell[][] = names.flatMap(n => {
    const rs = rowsOf(ev, n)
    return rs.length ? rs.map(r => [{ text: n }, labelsText(r), valueText(r)]) : [[{ text: n }, muted('–'), notMeasured(`${n}: the readout served no row`)]]
  })
  return { ...base, rows }
}

/** The card (S): the share of clauses landed, as the readout counts it (law_landing_ratio, whose note says "landed N of M":
 *  the gauge takes those two numbers as they are), and what the pace says (law_landing_eta_days, law_landings_added).
 *  A note without the two numbers gives no gauge and the card says it is not measured (LAW-8). */
function card(id: LawCostId, src: BriefSources, now: number): CardSummary {
  const base = { id, name: BLOCK_NAME.get(id) ?? id, scope: 'clauses of the laws in force that have landed', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), exceptions: [], chart: null }
  if (!src.evaluation.ok) {
    const { text } = plainReason(src.evaluation.reason)
    return { ...base, main: { value: '–', unit: 'landed' }, say: `${READ_MISS_TEXT[failKind(src.evaluation.reason)]}: ${text}`, state: 'unmeasured' }
  }
  const ev = src.evaluation.data
  const ratio = rowsOf(ev, 'law_landing_ratio')[0]
  if (!ratio || ratio.value == null) return { ...base, main: { value: '–', unit: 'landed' }, say: ratio?.note ?? 'law_landing_ratio: not measured', state: 'unmeasured' }
  const counts = /landed (\d+) of (\d+)/.exec(ratio.note ?? '')
  const eta = rowsOf(ev, 'law_landing_eta_days')[0]
  const added = rowsOf(ev, 'law_landings_added')[0]
  const pace = eta?.value != null ? `about ${Math.round(eta.value)} days left at this pace` : 'no clause landed in the window, so no pace'
  const say = `${added?.value != null ? `${Math.round(added.value)} landed in the window` : 'landed in the window: not measured'}; ${pace}`
  const main = counts ? { ...gaugeMain({ good: Number(counts[1]), of: Number(counts[2]) }), unit: 'landed' } : { value: valueText(ratio).text, unit: 'landed' }
  return { ...base, main, ...(counts ? { gauge: { good: Number(counts[1]), of: Number(counts[2]), what: 'clauses landed' } } : {}), say, state: eta?.value != null ? 'clear' : 'watch' }
}

export function lawCostBlock(id: LawCostId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Law cost and landing (Brief spec 3b). */
export const LAW_COST = blockModule({ ids: LAW_COST_BLOCKS, readings: LAW_COST_READINGS, build: lawCostBlock, card: true })
