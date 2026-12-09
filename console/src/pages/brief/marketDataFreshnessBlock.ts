/*
 * Market data (#brief?b=market-data-freshness; line 7-payload): is the market data fresh. Asked 「行情数据新不新」
 * 「行情插件还好吗」.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (tenant ·
 * market.plugin-status, ZONE-2), get_brief from the platform (/api/v1/plugins/market-data/status). The route answers
 * one object: the plugin's reachability, its deployments and workers, and per dimension when it last ran, how many rows
 * it wrote, how old that is and a verdict. Every verdict is the platform's; this file only picks and lays out. A verdict
 * judges that the job ran, not that each trading day's rows are complete (12-08: the daily bars sat under the wrong day
 * and every verdict read ok): the age stands beside it so a reader can judge. A failed read, a plugin not reached, or an
 * answer with `error` is unmeasured, never fresh (LAW-8).
 * Made by scripts/ui-blocks/new_block.py --shape object, then filled in by hand.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason, secondsText } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'

export const MARKET_DATA_FRESHNESS_BLOCKS = defineBlocks('market-data-freshness')
export type MarketDataFreshnessId = (typeof MARKET_DATA_FRESHNESS_BLOCKS)[number]

/** The route's answer (the fields the block reads). */
export type FreshDimension = { dimension: string; last_run_at?: string; rows_written?: number; verdict?: string; age_hours?: number }
export type MarketDataFreshnessAnswer = { generated_at?: string; reachable: boolean; reachability: string; summary?: string; freshness: FreshDimension[]; deployments?: { name: string; ready: string; reachability: string }[] }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: the plugin reached and its dimensions named; or it throws, so a bad answer is a reason. */
export function marketDataFreshnessOf(body: unknown): MarketDataFreshnessAnswer {
  if (!isObj(body)) throw new Error('market data: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (body.reachable === false) throw new Error(`the market-data plugin was not reached${typeof body.summary === 'string' ? `: ${body.summary}` : ''}`)
  if (typeof body.reachability !== 'string' || !Array.isArray(body.freshness)) throw new Error('market data: unexpected answer: no reachability or freshness')
  if (!body.freshness.every(d => isObj(d) && typeof d.dimension === 'string')) throw new Error('market data: unexpected answer: a dimension without a name')
  return body as unknown as MarketDataFreshnessAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const MARKET_DATA_FRESHNESS_SOURCE = blockSource<MarketDataFreshnessAnswer>({
  name: 'market-data-freshness', label: 'market data', path: '/api/v1/plugins/market-data/status', engine: { group: 'tenant', name: 'market.plugin-status', params: {} },
  parse: marketDataFreshnessOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=market-data-freshness'
const fresh = (d: FreshDimension): boolean => d.verdict === 'ok'
const ageText = (h: number | undefined): string => (h == null ? '–' : secondsText(Math.round(h * 3600)))
/** Not ok first, then the oldest run first. */
const order = (a: FreshDimension, b: FreshDimension): number => Number(fresh(a)) - Number(fresh(b)) || (b.age_hours ?? Infinity) - (a.age_hours ?? Infinity)
const upText = (d: { ready: string; reachability: string }): Cell => ({ text: `${d.ready} ready`, tone: d.reachability === 'ok' ? 'up' : 'down' })

/** The full form (XL, as=page, as=text): the deployments, then one row per dimension. */
function table(id: MarketDataFreshnessId, src: BriefSources): Block {
  const r = MARKET_DATA_FRESHNESS_SOURCE.of(src)
  const base = { id, title: NAME.get(id) ?? id, columns: ['What', 'Verdict', 'Last run', 'Rows'], cols: [{ role: 'text', wrap: 'word' }, {}, {}, {}] as Block['cols'], source: '/api/v1/plugins/market-data/status (engine tenant · market.plugin-status)', wholeInText: true as const }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `market data not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const dep: Cell[][] = (r.data.deployments ?? []).map(d => [{ text: d.name }, upText(d), muted('–'), muted('–')])
  const dims: Cell[][] = [...r.data.freshness].sort(order).map(d => [
    { text: d.dimension }, { text: d.verdict ?? 'not judged', tone: fresh(d) ? 'up' : 'down' }, { text: d.age_hours == null ? '–' : `${ageText(d.age_hours)} ago` }, d.rows_written == null ? muted('–') : { text: String(d.rows_written) },
  ])
  return { ...base, rows: [...dep, ...dims] }
}

/** The card (S): how many dimensions read ok, and the ones (or the deployments) that do not. */
function card(id: MarketDataFreshnessId, src: BriefSources, now: number): CardSummary {
  const r = MARKET_DATA_FRESHNESS_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'market-data plugin · dimensions', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, main: { value: '–', unit: '' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured', exceptions: [] }
  }
  const s = r.data
  const stale = [...s.freshness].sort(order).filter(d => !fresh(d))
  const down = (s.deployments ?? []).filter(d => d.reachability !== 'ok')
  const exceptions: CardException[] = [
    ...down.map(d => ({ key: 'you' as const, text: d.name, aside: `${d.ready} ready`, href: HREF })),
    ...stale.map(d => ({ key: 'you' as const, text: d.dimension, aside: `${d.verdict ?? 'not judged'} · ${ageText(d.age_hours)}`, href: HREF })),
  ].slice(0, 3)
  const clear = s.reachability === 'ok' && stale.length === 0 && down.length === 0
  return {
    ...base, at: s.generated_at || base.at, main: { value: `${s.freshness.length - stale.length}/${s.freshness.length}`, unit: 'dimensions ok', tone: clear ? 'done' : 'you' },
    say: s.summary ?? `plugin ${s.reachability}`, state: clear ? 'clear' : 'watch', exceptions, ...(exceptions.length ? { size: 'm' as const } : {}),
  }
}

export function marketDataFreshnessBlock(id: MarketDataFreshnessId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Market data (Brief spec 3b): its blocks, and the source they read. */
export const MARKET_DATA_FRESHNESS = blockModule({ ids: MARKET_DATA_FRESHNESS_BLOCKS, readings: noReadings(MARKET_DATA_FRESHNESS_BLOCKS), build: marketDataFreshnessBlock, card: true, sources: [MARKET_DATA_FRESHNESS_SOURCE] })
