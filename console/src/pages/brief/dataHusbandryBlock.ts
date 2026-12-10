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

import { defineBlocks } from './blockRegistry'
import { type Block, type Cell, muted } from './briefCells'
import type { CardException } from './cards/cardTypes'
import { blockSource } from './blockSource'
import { clip, isObj } from './briefKit'
import { type CardFace, type Face, answerObject, sourceBlock } from './sourceBlock'

export const DATA_HUSBANDRY_BLOCKS = defineBlocks('data-husbandry')

/** The route's answer (the fields the block reads). */
export type DataLane = { id: string; label?: string; verdict: string; detail?: string }
export type DataHusbandryAnswer = { generated_at?: string; overall: string; detail?: string; lanes: DataLane[]; note?: string }

/** The answer checked: overall a word, every lane with an id and a verdict; or it throws, so a bad answer is a reason. */
export function dataHusbandryOf(body: unknown): DataHusbandryAnswer {
  answerObject(body, 'data lanes')
  if (typeof body.overall !== 'string' || !Array.isArray(body.lanes)) throw new Error('data lanes: unexpected answer: no overall or lanes')
  if (!body.lanes.every(l => isObj(l) && typeof l.id === 'string' && typeof l.verdict === 'string')) throw new Error('data lanes: unexpected answer: a lane without id or verdict')
  return body as unknown as DataHusbandryAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const DATA_HUSBANDRY_SOURCE = blockSource<DataHusbandryAnswer>({
  name: 'data-husbandry', label: 'data lanes', path: '/api/v1/data-husbandry', engine: { group: 'catalog', name: 'data-husbandry', params: {} },
  parse: dataHusbandryOf, page: { staleTime: 60_000, retry: false },
})

const HREF = '#brief?b=data-husbandry'
/** Nothing wrong: healthy, or a lane at work (due, draining), as the platform's own rollup counts it (husbandry/service.go). */
const fine = (l: DataLane): boolean => ['healthy', 'due', 'draining'].includes(l.verdict)
/** A verdict the platform could not reach is not a lane that broke. */
const KEY: Record<string, CardException['key']> = { unknown: 'waiting', caution: 'idle' }

/** The full form (XL, as=page, as=text): one row per lane. */
function table(answer: DataHusbandryAnswer): Face {
  const rows: Cell[][] = answer.lanes.map(l => [{ text: l.label ?? l.id }, { text: l.verdict, tone: fine(l) ? 'up' as const : l.verdict === 'unknown' ? 'muted' as const : 'down' as const }, l.detail ? { text: l.detail } : muted('–')])
  return { rows, empty: 'the platform lists no data lane' }
}

/** The card (S): how many lanes have nothing wrong, and the ones that do. */
function card(answer: DataHusbandryAnswer): CardFace {
  const s = answer
  const bad = s.lanes.filter(l => !fine(l))
  const exceptions: CardException[] = bad.slice(0, 3).map(l => ({ key: KEY[l.verdict] ?? 'you', text: l.label ?? l.id, aside: l.verdict, href: HREF, ...(l.detail ? { title: clip(l.detail, 200) } : {}) }))
  const clear = bad.length === 0
  return {
    at: s.generated_at, main: { value: `${s.lanes.length - bad.length}/${s.lanes.length}`, unit: 'lanes ok', tone: clear ? 'done' : s.overall === 'unknown' ? 'waiting' : 'you' }, met: { good: s.lanes.length - bad.length, of: s.lanes.length },
    say: `${s.overall}${s.detail ? `: ${clip(s.detail, 120)}` : ''}`, state: clear ? 'clear' : s.overall === 'unknown' ? 'unmeasured' : 'watch', ...(clear || s.overall === 'unknown' ? {} : { fault: s.overall }), exceptions, ...(exceptions.length ? { size: 'm' as const } : {}),
  }
}

/** Data lanes (Brief spec 3b): its blocks, and the source they read. */
export const DATA_HUSBANDRY = sourceBlock({
  ids: DATA_HUSBANDRY_BLOCKS, source: DATA_HUSBANDRY_SOURCE, scope: 'market data, IB Flex, Research',
  frame: { columns: ['Lane', 'Verdict', 'Why'], cols: [{ width: '20%', wrap: 'word' }, {}, { role: 'text', wrap: 'word' }] as Block['cols'] },
  table, card,
})
export const dataHusbandryBlock = DATA_HUSBANDRY.build
