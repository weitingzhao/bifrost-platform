/*
 * STG smoke (#brief?b=stg-smoke; line 3-4-verify-release-ci): Whether each STG endpoint answers its HTTP smoke probe now.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (delivery · stg-smoke,
 * ZONE-2), get_brief from the platform (/api/v1/delivery/stg/smoke). A failed read says why, never 0 (LAW-8). This file only picks and
 * lays out what the source answered; a number that needs working out is worked out behind the route, not here.
 * Made by scripts/ui-blocks/new_block.py; the TODOs are the line's to fill in.
 */

import { defineBlocks } from './blockRegistry'
import { type Cell, muted } from './briefCells'
import type { CardException } from './cards/cardTypes'
import { blockSource } from './blockSource'
import { type CardFace, type Face, answerRows, sourceBlock } from './sourceBlock'

export const STG_SMOKE_BLOCKS = defineBlocks('stg-smoke')

/** One probe of the answer's targets: { id, url, reachability: ok | ..., detail: "HTTP 200" } (get_stg_smoke 2026-12-09). */
export type StgSmokeRow = Record<string, unknown>

/** The answer checked: a list of rows, or it throws, so a failed read is a reason, never an empty block. It never
 *  drops what it does not know: a list of strings would read as no rows, and a card of 0 rows as all clear. */
export const stgSmokeOf = (body: unknown): StgSmokeRow[] => answerRows(body, 'STG smoke')

/** Its source: the page asks the engine, get_brief the platform path. */
export const STG_SMOKE_SOURCE = blockSource<StgSmokeRow[]>({
  name: 'stg-smoke', for: ['stg-smoke'], label: 'stg smoke', path: '/api/v1/delivery/stg/smoke', engine: { group: 'delivery', name: 'stg-smoke', params: {} },
  parse: stgSmokeOf, page: { staleTime: 60_000, retry: false },
})

const HREF = '#brief?b=stg-smoke'
const COLUMNS = ['target', 'answers', 'detail']
const up = (row: StgSmokeRow) => row.reachability === 'ok'
const cell = (v: unknown): Cell => (v == null || v === '' ? muted('–') : { text: String(v) })

/** The full form (XL, as=page, as=text): one row per probe, the ones that do not answer first. */
function table(answer: StgSmokeRow[]): Face {
  const rows = [...answer].sort((a, b) => Number(up(a)) - Number(up(b)))
  return { columns: COLUMNS, rows: rows.map(row => [cell(row.id), cell(up(row) ? 'yes' : row.reachability), cell(row.detail)]), ...(rows.length ? {} : { empty: 'none' }) }
}

/** The card (S): how many STG probes answer; each one that does not is an exception. */
function card(answer: StgSmokeRow[]): CardFace {
  const down = answer.filter(row => !up(row))
  const exceptions: CardException[] = down.slice(0, 3).map(row => ({ key: 'you', text: String(row.id ?? '?'), aside: String(row.detail || row.reachability || ''), href: HREF, title: String(row.url ?? '') }))
  const n = answer.length
  return {
    exceptions,
    main: { value: `${n - down.length}`, unit: `of ${n} answer`, tone: n === 0 ? undefined : down.length ? 'you' : 'done' },
    say: n === 0 ? 'no probes configured' : down.length ? `${down.length} STG endpoint${down.length === 1 ? '' : 's'} not answering` : 'every STG endpoint answers',
    state: down.length ? 'watch' : 'clear',
  }
}

/** STG smoke (Brief spec 3b): its blocks, and the source they read. */
export const STG_SMOKE = sourceBlock({
  ids: STG_SMOKE_BLOCKS, source: STG_SMOKE_SOURCE, scope: 'STG HTTP probes', unit: 'answer',
  table, card,
})
export const stgSmokeBlock = STG_SMOKE.build
