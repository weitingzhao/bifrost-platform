/*
 * Releases (#brief?b=release-history; line 3-4-verify-release-ci): Which release runs ran lately, and in which lane and environment.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (delivery · releases,
 * ZONE-2), get_brief from the platform (/api/v1/releases). A failed read says why, never 0 (LAW-8). This file only picks and
 * lays out what the source answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py; the TODOs are the line's to fill in.
 */

import { defineBlocks } from './blockRegistry'
import { type Cell, muted } from './briefCells'
import { blockSource } from './blockSource'
import { type CardFace, type Face, answerRows, sourceBlock } from './sourceBlock'
import { CT_TIME } from './briefKit'

export const RELEASE_HISTORY_BLOCKS = defineBlocks('release-history')

/** One of the answer's records: { run, pipeline, lane, env, revision, started_at, completed_at, missing, ... }, newest first
 *  (GET /api/v1/releases, api/internal/releases/record.go). */
export type ReleaseHistoryRow = Record<string, unknown>

/** The answer checked: a list of rows, or it throws, so a failed read is a reason, never an empty block. It never
 *  drops what it does not know: a list of strings would read as no rows, and a card of 0 rows as all clear. */
export const releaseHistoryOf = (body: unknown): ReleaseHistoryRow[] => answerRows(body, 'Releases')

/** Its source: the page asks the engine, get_brief the platform path. */
export const RELEASE_HISTORY_SOURCE = blockSource<ReleaseHistoryRow[]>({
  name: 'release-history', for: ['release-history'], label: 'releases', path: '/api/v1/releases', engine: { group: 'delivery', name: 'releases', params: {} },
  parse: releaseHistoryOf, page: { staleTime: 60_000, retry: false },
})

/** A time as Chicago time (LAW-7.6), or a dash. */
const ct = (iso: unknown): string => { const t = Date.parse(String(iso ?? '')); return Number.isFinite(t) && t > 0 ? `${CT_TIME.format(t)} CT` : '–' }
const COLUMNS = ['ended', 'lane', 'env', 'revision', 'run']
/** The full form shows the newest this many; the route answers up to 100. */
const SHOWN = 20
const DAY = 24 * 3600 * 1000
const text = (v: unknown): Cell => (v == null || v === '' ? muted('–') : { text: String(v) })
const ended = (row: ReleaseHistoryRow) => Date.parse(String(row.completed_at ?? ''))

/** The full form (XL, as=page, as=text): the newest release runs. */
function table(answer: ReleaseHistoryRow[]): Face {
  const rows = answer.slice(0, SHOWN)
  return { columns: COLUMNS, rows: rows.map(row => [text(ct(row.completed_at)), text(row.lane), text(row.env), text(String(row.revision ?? '').slice(0, 9)), text(row.run)]), ...(rows.length ? {} : { empty: 'none' }) }
}

/** The card (S): release runs that ended in the last 24 hours, and when PROD last got one. */
function card(answer: ReleaseHistoryRow[], now: number): CardFace {
  const day = answer.filter(row => now - ended(row) < DAY)
  const prod = answer.find(row => String(row.env).toLowerCase() === 'prod')
  return {
    main: { value: String(day.length), unit: day.length === 1 ? 'release' : 'releases', aside: `${day.filter(row => String(row.env).toLowerCase() === 'prod').length} to PROD` },
    say: prod ? `last PROD: ${prod.lane ?? '?'} ${ct(prod.completed_at)}` : 'no PROD release in the records',
    state: 'clear',
  }
}

/** Releases (Brief spec 3b): its blocks, and the source they read. */
export const RELEASE_HISTORY = sourceBlock({
  ids: RELEASE_HISTORY_BLOCKS, source: RELEASE_HISTORY_SOURCE, scope: 'release runs, 24 h', unit: 'releases',
  table, card,
})
export const releaseHistoryBlock = RELEASE_HISTORY.build
