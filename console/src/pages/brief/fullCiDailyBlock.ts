/*
 * Full CI (#brief?b=full-ci-daily; line 3-4-verify-release-ci): Whether the full CI runs of main were green, and what failed in a red one.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents · units-full-ci,
 * ZONE-2), get_brief from the platform (/api/v1/units/full-ci). A failed read says why, never 0 (LAW-8). This file only picks and
 * lays out what the source answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py; the TODOs are the line's to fill in.
 */

import { defineBlocks } from './blockRegistry'
import { type Cell, muted } from './briefCells'
import type { CardException } from './cards/cardTypes'
import { blockSource } from './blockSource'
import { type CardFace, type Face, answerRows, sourceBlock } from './sourceBlock'

export const FULL_CI_DAILY_BLOCKS = defineBlocks('full-ci-daily')

/** One note of the answer's runs: { at, text, full_ci: { green, commit } | { run, commit, failed_tasks, suspects } | { started } }
 *  (get_full_ci 2026-12-09). Only notes of a finished run (green or run) are rows; a started note is not a verdict. */
export type FullCiDailyRow = Record<string, unknown>

/** The answer checked: a list of rows, or it throws, so a failed read is a reason, never an empty block. It never
 *  drops what it does not know: a list of strings would read as no rows, and a card of 0 rows as all clear. */
export const fullCiDailyOf = (body: unknown): FullCiDailyRow[] => answerRows(body, 'Full CI')

/** Its source: the page asks the engine, get_brief the platform path. */
export const FULL_CI_DAILY_SOURCE = blockSource<FullCiDailyRow[]>({
  name: 'full-ci-daily', for: ['full-ci-daily'], label: 'full ci', path: '/api/v1/units/full-ci', engine: { group: 'agents', name: 'units-full-ci', params: {} },
  parse: fullCiDailyOf, page: { staleTime: 60_000, retry: false },
})

const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** A time as Chicago time (LAW-7.6), or a dash. */
const ct = (iso: unknown): string => { const t = Date.parse(String(iso ?? '')); return Number.isFinite(t) && t > 0 ? `${CT.format(t)} CT` : '–' }
const HREF = '#brief?b=full-ci-daily'
const COLUMNS = ['ended', 'run', 'commit', 'result', 'failed']
const isRec = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)
type Finished = { at: unknown; run: string; commit: string; green: boolean; failed: string[]; suspects: number }
/** The notes that say how a full run ended, newest first as the route answers them. */
function finished(rows: readonly FullCiDailyRow[]): Finished[] {
  return rows.flatMap((row): Finished[] => {
    const f = isRec(row.full_ci) ? row.full_ci : {}
    if (typeof f.green === 'string') return [{ at: row.at, run: f.green, commit: String(f.commit ?? ''), green: true, failed: [], suspects: 0 }]
    if (typeof f.run === 'string') return [{ at: row.at, run: f.run, commit: String(f.commit ?? ''), green: false, failed: Array.isArray(f.failed_tasks) ? f.failed_tasks.map(String) : [], suspects: Array.isArray(f.suspects) ? f.suspects.length : 0 }]
    return []
  })
}
const cell = (v: string): Cell => (v === '' ? muted('–') : { text: v })

/** The full form (XL, as=page, as=text): one row per finished full run in the last notes. */
function table(answer: FullCiDailyRow[]): Face {
  const runs = finished(answer)
  return { columns: COLUMNS, rows: runs.map(f => [cell(ct(f.at)), cell(f.run), cell(f.commit.slice(0, 9)), cell(f.green ? 'green' : 'red'), cell(f.failed.join(', '))]), ...(runs.length ? {} : { empty: 'none' }) }
}

/** The card (S): how the newest full run ended; a red one names its failed tasks. */
function card(answer: FullCiDailyRow[]): CardFace {
  const runs = finished(answer)
  const last = runs[0]
  if (!last) return { exceptions: [], main: { value: '–', unit: '' }, say: 'no full run has ended in the last notes', state: 'clear' }
  const reds = runs.filter(f => !f.green).length
  const exceptions: CardException[] = last.green ? [] : [{ key: 'you', text: last.failed.length ? `failed: ${last.failed.slice(0, 3).join(', ')}` : 'failed tasks not read', aside: last.run, href: HREF, title: `${last.run} of ${last.commit}${last.suspects ? `, ${last.suspects} suspect commits` : ''}` }]
  return {
    exceptions,
    main: { value: last.green ? 'green' : 'red', unit: '', tone: last.green ? 'done' : 'you', aside: `${reds} red of ${runs.length}` },
    say: `newest full run of ${last.commit.slice(0, 9)} ended ${last.green ? 'green' : 'red'}, ${ct(last.at)}`,
    state: last.green ? 'clear' : 'watch',
  }
}

/** Full CI (Brief spec 3b): its blocks, and the source they read. */
export const FULL_CI_DAILY = sourceBlock({
  ids: FULL_CI_DAILY_BLOCKS, source: FULL_CI_DAILY_SOURCE, scope: 'full runs of main',
  table, card,
})
export const fullCiDailyBlock = FULL_CI_DAILY.build
