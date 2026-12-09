/*
 * Data lanes (#brief?b=data-husbandry; line 7-payload): are the data lanes (market data, IB Flex, Research) healthy.
 * Asked 「数据管线健康吗」「数据三条线怎么样」.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (catalog ·
 * data-husbandry, ZONE-2), get_brief from the platform (/api/v1/data-husbandry). The route answers one object: the
 * lanes, each with the platform's verdict and why, and `overall`. This file only picks and lays out. A failed read, or
 * an answer with `error`, is unmeasured, never healthy (LAW-8).
 * Made by scripts/ui-blocks/new_block.py --shape object, then filled in by hand.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import { clip } from './briefKit'

export const DATA_HUSBANDRY_BLOCKS = defineBlocks('data-husbandry')
export type DataHusbandryId = (typeof DATA_HUSBANDRY_BLOCKS)[number]

/** The route's answer (the fields the block reads). */
export type DataLane = { id: string; label?: string; verdict: string; detail?: string }
export type DataHusbandryAnswer = { generated_at?: string; overall: string; detail?: string; lanes: DataLane[]; note?: string }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: overall a word, every lane with an id and a verdict; or it throws, so a bad answer is a reason. */
export function dataHusbandryOf(body: unknown): DataHusbandryAnswer {
  if (!isObj(body)) throw new Error('data lanes: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (typeof body.overall !== 'string' || !Array.isArray(body.lanes)) throw new Error('data lanes: unexpected answer: no overall or lanes')
  if (!body.lanes.every(l => isObj(l) && typeof l.id === 'string' && typeof l.verdict === 'string')) throw new Error('data lanes: unexpected answer: a lane without id or verdict')
  return body as unknown as DataHusbandryAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const DATA_HUSBANDRY_SOURCE = blockSource<DataHusbandryAnswer>({
  name: 'data-husbandry', label: 'data lanes', path: '/api/v1/data-husbandry', engine: { group: 'catalog', name: 'data-husbandry', params: {} },
  parse: dataHusbandryOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=data-husbandry'
/** Nothing wrong: healthy, or a lane at work (due, draining), as the platform's own rollup counts it (husbandry/service.go). */
const fine = (l: DataLane): boolean => ['healthy', 'due', 'draining'].includes(l.verdict)
/** A verdict the platform could not reach is not a lane that broke. */
const KEY: Record<string, CardException['key']> = { unknown: 'waiting', caution: 'idle' }

/** The full form (XL, as=page, as=text): one row per lane. */
function table(id: DataHusbandryId, src: BriefSources): Block {
  const r = DATA_HUSBANDRY_SOURCE.of(src)
  const base = { id, title: NAME.get(id) ?? id, columns: ['Lane', 'Verdict', 'Why'], cols: [{ width: '20%', wrap: 'word' }, {}, { role: 'text', wrap: 'word' }] as Block['cols'], source: '/api/v1/data-husbandry (engine catalog · data-husbandry)' }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `data lanes not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const rows: Cell[][] = r.data.lanes.map(l => [{ text: l.label ?? l.id }, { text: l.verdict, tone: fine(l) ? 'up' as const : l.verdict === 'unknown' ? 'muted' as const : 'down' as const }, l.detail ? { text: l.detail } : muted('–')])
  return { ...base, rows, empty: 'the platform lists no data lane' }
}

/** The card (S): how many lanes have nothing wrong, and the ones that do. */
function card(id: DataHusbandryId, src: BriefSources, now: number): CardSummary {
  const r = DATA_HUSBANDRY_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'market data, IB Flex, Research', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, main: { value: '–', unit: '' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured', exceptions: [] }
  }
  const s = r.data
  const bad = s.lanes.filter(l => !fine(l))
  const exceptions: CardException[] = bad.slice(0, 3).map(l => ({ key: KEY[l.verdict] ?? 'you', text: l.label ?? l.id, aside: l.verdict, href: HREF, ...(l.detail ? { title: clip(l.detail, 200) } : {}) }))
  const clear = bad.length === 0
  return {
    ...base, at: s.generated_at || base.at, main: { value: `${s.lanes.length - bad.length}/${s.lanes.length}`, unit: 'lanes ok', tone: clear ? 'done' : s.overall === 'unknown' ? 'waiting' : 'you' },
    say: `${s.overall}${s.detail ? `: ${clip(s.detail, 120)}` : ''}`, state: clear ? 'clear' : s.overall === 'unknown' ? 'unmeasured' : 'watch', exceptions, ...(exceptions.length ? { size: 'm' as const } : {}),
  }
}

export function dataHusbandryBlock(id: DataHusbandryId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Data lanes (Brief spec 3b): its blocks, and the source they read. */
export const DATA_HUSBANDRY = blockModule({ ids: DATA_HUSBANDRY_BLOCKS, readings: noReadings(DATA_HUSBANDRY_BLOCKS), build: dataHusbandryBlock, card: true, sources: [DATA_HUSBANDRY_SOURCE] })
