/*
 * Full CI (#brief?b=full-ci-daily; line 3-4-verify-release-ci): Whether the full CI runs of main were green, and what failed in a red one.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (agents · units-full-ci,
 * ZONE-2), get_brief from the platform (/api/v1/units/full-ci). A failed read says why, never 0 (LAW-8). This file only picks and
 * lays out what the source answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py; the TODOs are the line's to fill in.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'

export const FULL_CI_DAILY_BLOCKS = defineBlocks('full-ci-daily')
export type FullCiDailyId = (typeof FULL_CI_DAILY_BLOCKS)[number]

/** One note of the answer's runs: { at, text, full_ci: { green, commit } | { run, commit, failed_tasks, suspects } | { started } }
 *  (get_full_ci 2026-12-09). Only notes of a finished run (green or run) are rows; a started note is not a verdict. */
export type FullCiDailyRow = Record<string, unknown>

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: a list of rows, or it throws, so a failed read is a reason, never an empty block. It never
 *  drops what it does not know: a list of strings would read as no rows, and a card of 0 rows as all clear. */
export function fullCiDailyOf(body: unknown): FullCiDailyRow[] {
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (isObj(body) && typeof body.error === 'string' && body.error) throw new Error(body.error)
  // A list, or the first list in the answer's fields (most routes answer { <things>: [...], ... }).
  const list = Array.isArray(body) ? body : isObj(body) ? Object.values(body).find(Array.isArray) : null
  if (!list) throw new Error('Full CI: unexpected answer: no list in it (a route that answers one object wants --shape object)')
  if (!list.every(isObj)) throw new Error('Full CI: unexpected answer: the list holds values that are not rows')
  return list
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const FULL_CI_DAILY_SOURCE = blockSource<FullCiDailyRow[]>({
  name: 'full-ci-daily', for: ['full-ci-daily'], label: 'full ci', path: '/api/v1/units/full-ci', engine: { group: 'agents', name: 'units-full-ci', params: {} },
  parse: fullCiDailyOf, page: { staleTime: 60_000, retry: false },
})

const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** A time as Chicago time (LAW-7.6), or a dash. */
const ct = (iso: unknown): string => { const t = Date.parse(String(iso ?? '')); return Number.isFinite(t) && t > 0 ? `${CT.format(t)} CT` : '–' }
const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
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
function table(id: FullCiDailyId, src: BriefSources): Block {
  const r = FULL_CI_DAILY_SOURCE.of(src)
  const base = { id, title: NAME.get(id) ?? id, source: `/api/v1/units/full-ci (engine agents · units-full-ci)` }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, columns: [], rows: [], empty: `full ci not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const runs = finished(r.data)
  return { ...base, columns: COLUMNS, rows: runs.map(f => [cell(ct(f.at)), cell(f.run), cell(f.commit.slice(0, 9)), cell(f.green ? 'green' : 'red'), cell(f.failed.join(', '))]), ...(runs.length ? {} : { empty: 'none' }) }
}

/** The card (S): how the newest full run ended; a red one names its failed tasks. */
function card(id: FullCiDailyId, src: BriefSources, now: number): CardSummary {
  const r = FULL_CI_DAILY_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'full runs of main', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, exceptions: [], main: { value: '–', unit: '' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured' }
  }
  const runs = finished(r.data)
  const last = runs[0]
  if (!last) return { ...base, exceptions: [], main: { value: '–', unit: '' }, say: 'no full run has ended in the last notes', state: 'clear' }
  const reds = runs.filter(f => !f.green).length
  const exceptions: CardException[] = last.green ? [] : [{ key: 'you', text: last.failed.length ? `failed: ${last.failed.slice(0, 3).join(', ')}` : 'failed tasks not read', aside: last.run, href: HREF, title: `${last.run} of ${last.commit}${last.suspects ? `, ${last.suspects} suspect commits` : ''}` }]
  return {
    ...base, exceptions,
    main: { value: last.green ? 'green' : 'red', unit: '', tone: last.green ? 'done' : 'you', aside: `${reds} red of ${runs.length}` },
    say: `newest full run of ${last.commit.slice(0, 9)} ended ${last.green ? 'green' : 'red'}, ${ct(last.at)}`,
    state: last.green ? 'clear' : 'watch',
  }
}

export function fullCiDailyBlock(id: FullCiDailyId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Full CI (Brief spec 3b): its blocks, and the source they read. */
export const FULL_CI_DAILY = blockModule({ ids: FULL_CI_DAILY_BLOCKS, readings: noReadings(FULL_CI_DAILY_BLOCKS), build: fullCiDailyBlock, card: true, sources: [FULL_CI_DAILY_SOURCE] })
