/*
 * Releases (#brief?b=release-history; line 3-4-verify-release-ci): Which release runs ran lately, and in which lane and environment.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (delivery · releases,
 * ZONE-2), get_brief from the platform (/api/v1/releases). A failed read says why, never 0 (LAW-8). This file only picks and
 * lays out what the source answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py; the TODOs are the line's to fill in.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'

export const RELEASE_HISTORY_BLOCKS = defineBlocks('release-history')
export type ReleaseHistoryId = (typeof RELEASE_HISTORY_BLOCKS)[number]

/** One of the answer's records: { run, pipeline, lane, env, revision, started_at, completed_at, missing, ... }, newest first
 *  (GET /api/v1/releases, api/internal/releases/record.go). */
export type ReleaseHistoryRow = Record<string, unknown>

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: a list of rows, or it throws, so a failed read is a reason, never an empty block. It never
 *  drops what it does not know: a list of strings would read as no rows, and a card of 0 rows as all clear. */
export function releaseHistoryOf(body: unknown): ReleaseHistoryRow[] {
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (isObj(body) && typeof body.error === 'string' && body.error) throw new Error(body.error)
  // A list, or the first list in the answer's fields (most routes answer { <things>: [...], ... }).
  const list = Array.isArray(body) ? body : isObj(body) ? Object.values(body).find(Array.isArray) : null
  if (!list) throw new Error('Releases: unexpected answer: no list in it (a route that answers one object wants --shape object)')
  if (!list.every(isObj)) throw new Error('Releases: unexpected answer: the list holds values that are not rows')
  return list
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const RELEASE_HISTORY_SOURCE = blockSource<ReleaseHistoryRow[]>({
  name: 'release-history', for: ['release-history'], label: 'releases', path: '/api/v1/releases', engine: { group: 'delivery', name: 'releases', params: {} },
  parse: releaseHistoryOf, page: { staleTime: 60_000, retry: false },
})

const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** A time as Chicago time (LAW-7.6), or a dash. */
const ct = (iso: unknown): string => { const t = Date.parse(String(iso ?? '')); return Number.isFinite(t) && t > 0 ? `${CT.format(t)} CT` : '–' }
const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=release-history'
const COLUMNS = ['ended', 'lane', 'env', 'revision', 'run']
/** The full form shows the newest this many; the route answers up to 100. */
const SHOWN = 20
const DAY = 24 * 3600 * 1000
const text = (v: unknown): Cell => (v == null || v === '' ? muted('–') : { text: String(v) })
const ended = (row: ReleaseHistoryRow) => Date.parse(String(row.completed_at ?? ''))

/** The full form (XL, as=page, as=text): the newest release runs. */
function table(id: ReleaseHistoryId, src: BriefSources): Block {
  const r = RELEASE_HISTORY_SOURCE.of(src)
  const base = { id, title: NAME.get(id) ?? id, source: `/api/v1/releases (engine delivery · releases)` }
  if (!r.ok) {
    const { text: why, raw } = plainReason(r.reason)
    return { ...base, columns: [], rows: [], empty: `releases not read: ${why}`, ...(raw ? { details: [raw] } : {}) }
  }
  const rows = r.data.slice(0, SHOWN)
  return { ...base, columns: COLUMNS, rows: rows.map(row => [text(ct(row.completed_at)), text(row.lane), text(row.env), text(String(row.revision ?? '').slice(0, 9)), text(row.run)]), ...(rows.length ? {} : { empty: 'none' }) }
}

/** The card (S): release runs that ended in the last 24 hours, and when PROD last got one. */
function card(id: ReleaseHistoryId, src: BriefSources, now: number): CardSummary {
  const r = RELEASE_HISTORY_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'release runs, 24 h', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), exceptions: [], chart: null }
  if (!r.ok) {
    const { text: why } = plainReason(r.reason)
    return { ...base, main: { value: '–', unit: 'releases' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${why}`, state: 'unmeasured' }
  }
  const day = r.data.filter(row => now - ended(row) < DAY)
  const prod = r.data.find(row => String(row.env).toLowerCase() === 'prod')
  return {
    ...base,
    main: { value: String(day.length), unit: day.length === 1 ? 'release' : 'releases', aside: `${day.filter(row => String(row.env).toLowerCase() === 'prod').length} to PROD` },
    say: prod ? `last PROD: ${prod.lane ?? '?'} ${ct(prod.completed_at)}` : 'no PROD release in the records',
    state: 'clear',
  }
}

export function releaseHistoryBlock(id: ReleaseHistoryId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Releases (Brief spec 3b): its blocks, and the source they read. */
export const RELEASE_HISTORY = blockModule({ ids: RELEASE_HISTORY_BLOCKS, readings: noReadings(RELEASE_HISTORY_BLOCKS), build: releaseHistoryBlock, card: true, sources: [RELEASE_HISTORY_SOURCE] })
