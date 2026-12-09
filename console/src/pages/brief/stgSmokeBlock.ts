/*
 * STG smoke (#brief?b=stg-smoke; line 3-4-verify-release-ci): Whether each STG endpoint answers its HTTP smoke probe now.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (delivery · stg-smoke,
 * ZONE-2), get_brief from the platform (/api/v1/delivery/stg/smoke). A failed read says why, never 0 (LAW-8). This file only picks and
 * lays out what the source answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py; the TODOs are the line's to fill in.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'

export const STG_SMOKE_BLOCKS = defineBlocks('stg-smoke')
export type StgSmokeId = (typeof STG_SMOKE_BLOCKS)[number]

/** One probe of the answer's targets: { id, url, reachability: ok | ..., detail: "HTTP 200" } (get_stg_smoke 2026-12-09). */
export type StgSmokeRow = Record<string, unknown>

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: a list of rows, or it throws, so a failed read is a reason, never an empty block. It never
 *  drops what it does not know: a list of strings would read as no rows, and a card of 0 rows as all clear. */
export function stgSmokeOf(body: unknown): StgSmokeRow[] {
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (isObj(body) && typeof body.error === 'string' && body.error) throw new Error(body.error)
  // A list, or the first list in the answer's fields (most routes answer { <things>: [...], ... }).
  const list = Array.isArray(body) ? body : isObj(body) ? Object.values(body).find(Array.isArray) : null
  if (!list) throw new Error('STG smoke: unexpected answer: no list in it (a route that answers one object wants --shape object)')
  if (!list.every(isObj)) throw new Error('STG smoke: unexpected answer: the list holds values that are not rows')
  return list
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const STG_SMOKE_SOURCE = blockSource<StgSmokeRow[]>({
  name: 'stg-smoke', for: ['stg-smoke'], label: 'stg smoke', path: '/api/v1/delivery/stg/smoke', engine: { group: 'delivery', name: 'stg-smoke', params: {} },
  parse: stgSmokeOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=stg-smoke'
const COLUMNS = ['target', 'answers', 'detail']
const up = (row: StgSmokeRow) => row.reachability === 'ok'
const cell = (v: unknown): Cell => (v == null || v === '' ? muted('–') : { text: String(v) })

/** The full form (XL, as=page, as=text): one row per probe, the ones that do not answer first. */
function table(id: StgSmokeId, src: BriefSources): Block {
  const r = STG_SMOKE_SOURCE.of(src)
  const base = { id, title: NAME.get(id) ?? id, source: `/api/v1/delivery/stg/smoke (engine delivery · stg-smoke)` }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, columns: [], rows: [], empty: `stg smoke not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const rows = [...r.data].sort((a, b) => Number(up(a)) - Number(up(b)))
  return { ...base, columns: COLUMNS, rows: rows.map(row => [cell(row.id), cell(up(row) ? 'yes' : row.reachability), cell(row.detail)]), ...(rows.length ? {} : { empty: 'none' }) }
}

/** The card (S): how many STG probes answer; each one that does not is an exception. */
function card(id: StgSmokeId, src: BriefSources, now: number): CardSummary {
  const r = STG_SMOKE_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'STG HTTP probes', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, exceptions: [], main: { value: '–', unit: 'answer' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured' }
  }
  const down = r.data.filter(row => !up(row))
  const exceptions: CardException[] = down.slice(0, 3).map(row => ({ key: 'you', text: String(row.id ?? '?'), aside: String(row.detail || row.reachability || ''), href: HREF, title: String(row.url ?? '') }))
  const n = r.data.length
  return {
    ...base, exceptions,
    main: { value: `${n - down.length}`, unit: `of ${n} answer`, tone: n === 0 ? undefined : down.length ? 'you' : 'done' },
    say: n === 0 ? 'no probes configured' : down.length ? `${down.length} STG endpoint${down.length === 1 ? '' : 's'} not answering` : 'every STG endpoint answers',
    state: down.length ? 'watch' : 'clear',
  }
}

export function stgSmokeBlock(id: StgSmokeId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** STG smoke (Brief spec 3b): its blocks, and the source they read. */
export const STG_SMOKE = blockModule({ ids: STG_SMOKE_BLOCKS, readings: noReadings(STG_SMOKE_BLOCKS), build: stgSmokeBlock, card: true, sources: [STG_SMOKE_SOURCE] })
