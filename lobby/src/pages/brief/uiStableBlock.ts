/*
 * Does the stable bifrost-ui keep up (#brief?b=ui-stable; line sdk-widget-shell): how long a bifrost-ui commit takes to
 * reach the version the Console is built with, how often that version moved and how many commits were kept off it. Every
 * number is a reading of the evaluation readout; one it has no value for says not measured, a failed read says why,
 * never 0 (LAW-8).
 */

import { BLOCK_NAME, defineBlocks } from './blockRegistry'
import { type Block, type BriefSources, READ_MISS_TEXT, failKind, notMeasured, plainReason, prevText, rowsOf, valueText } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardSummary } from './cards/cardTypes'
import { blockModule } from './blockModule'

export const UI_STABLE_BLOCKS = defineBlocks('ui-stable')
type Id = (typeof UI_STABLE_BLOCKS)[number]
const LAG = 'ui_stable_lag_p50_seconds', MOVES = 'ui_stable_moves', KEPT_OFF = 'ui_stable_blocks'
export const UI_STABLE_READINGS: Record<Id, string[]> = { 'ui-stable': [LAG, MOVES, KEPT_OFF] }
const WHAT: [string, string][] = [[LAG, 'Half the commits reach it within'], [MOVES, 'Times it moved to a newer commit'], [KEPT_OFF, 'Commits kept off it: they would have broken the Console']]

export function uiStableBlock(id: Id, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const base = { id, title: BLOCK_NAME.get(id) ?? id, columns: ['What', 'Now', 'Window before'], cols: [{ wrap: 'word' as const }, undefined, undefined], source: `evaluation readings (GET /api/v1/readings/evaluation: ${UI_STABLE_READINGS[id].join(', ')})` }
  const face = { id, name: BLOCK_NAME.get(id) ?? id, scope: `last ${spec.days} whole days`, every: 'daily', href: '#brief?b=ui-stable', source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), exceptions: [], chart: null }
  if (!src.evaluation.ok) {
    const { text, raw } = plainReason(src.evaluation.reason)
    return { ...base, rows: [], empty: `readings not read: ${text}`, ...(raw ? { details: [raw] } : {}), card: { ...face, main: { value: '–', unit: 'to reach it' }, say: `${READ_MISS_TEXT[failKind(src.evaluation.reason)]}: ${text}`, state: 'unmeasured' } }
  }
  const ev = src.evaluation.data
  const [lag, moves, off] = [LAG, MOVES, KEPT_OFF].map(n => rowsOf(ev, n)[0])
  const say = moves?.value == null || off?.value == null ? 'how often it moved is not measured' : `moved ${moves.value} times; ${off.value} commit${off.value === 1 ? '' : 's'} kept off it`
  const card: CardSummary = lag?.value == null
    ? { ...face, main: { value: '–', unit: 'to reach it' }, say: lag?.note ?? `${LAG}: not measured`, state: 'unmeasured' }
    : { ...face, main: { value: valueText(lag).text, unit: 'to reach it' }, say, state: 'clear' }
  return {
    ...base, card,
    rows: WHAT.map(([n, what]) => {
      const r = rowsOf(ev, n)[0]
      return [{ text: what }, r ? valueText(r) : notMeasured(`${n}: the readout served no row`), prevText(r)]
    }),
  }
}

/** Does the stable bifrost-ui keep up (Brief spec 3b). */
export const UI_STABLE = blockModule({ ids: UI_STABLE_BLOCKS, readings: UI_STABLE_READINGS, build: uiStableBlock, card: true })
