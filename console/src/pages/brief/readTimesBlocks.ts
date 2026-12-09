/*
 * The slowest reads (BRIEF-SPEC 5j; #brief?b=sdk-read-times): every listed engine read, its time over the last day as
 * the engine records it (engine_read_seconds{handler,read}, bifrost-engine metrics.ts), the 90th percentile and the
 * median as Prometheus works them out, and how often it was read. A page waits for nothing but its own cards' reads
 * since 5j; a read slower than SLOW_S still keeps its own card waiting, and this block says which, so the read's owner
 * fixes it (LAW-7.4). Every number is Prometheus's own; this file only sorts and lays out (ZONE-2).
 *
 * Read through the engine's named queries (config/signal-queries.json): engine.reads.slow, engine.reads.median,
 * engine.reads.calls, all over PROD's engine. The engine's histogram tops out at 10 s: a value of 10 is "10 s or more".
 */

import { defineBlocks, UI_BLOCKS, BLOCK_NAME } from './blockRegistry'
import { type Block, type BriefSources, type Cell } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import type { RunGet } from './briefReadList'

export const READ_TIME_BLOCKS = defineBlocks('sdk-read-times')
export type ReadTimeId = (typeof READ_TIME_BLOCKS)[number]

/** One engine read over the last day: its group (bus, agents…), its name, p90 and median in seconds, reads a day. */
export type ReadTime = { group: string; read: string; p90: number | null; p50: number | null; calls: number | null }

/** A read whose p90 is past this keeps its card waiting longer than a page should (the page's own first card comes
 *  in about a second): it is slow, and the card watches it. */
export const SLOW_S = 2.5
/** The engine histogram's top bucket (metrics.ts BUCKETS): a quantile there means at least this long. */
export const TOP_S = 10

export const READ_TIME_QUERIES = { p90: 'engine.reads.slow', p50: 'engine.reads.median', calls: 'engine.reads.calls' } as const
/** The PromQL behind each name, as the engine holds it; the text face asks the platform with it. */
const PROD = 'namespace="bifrost-platform-prod"'
export const READ_TIME_PROMQL: Record<keyof typeof READ_TIME_QUERIES, string> = {
  p90: `histogram_quantile(0.9, sum by (le, handler, read) (rate(engine_read_seconds_bucket{${PROD}}[1d])))`,
  p50: `histogram_quantile(0.5, sum by (le, handler, read) (rate(engine_read_seconds_bucket{${PROD}}[1d])))`,
  calls: `sum by (handler, read) (increase(engine_read_seconds_count{${PROD}}[1d]))`,
}
const promqlPath = (q: string) => `/api/v1/telemetry/promql?q=${encodeURIComponent(q)}`
export const READ_TIMES_PATH = promqlPath(READ_TIME_PROMQL.p90)

type Point = { labels?: Record<string, string>; value?: number | string | null }
const pointsOf = (body: unknown, what: string): Point[] => {
  const b = body as { points?: unknown; data?: { points?: unknown } } | null
  const p = b?.points ?? b?.data?.points
  if (!Array.isArray(p)) throw new Error(`${what}: unexpected answer`)
  return p as Point[]
}
const num = (v: unknown): number | null => { const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN; return Number.isFinite(n) ? n : null }

/** The three answers joined by group and read; the read's group is its handler's last part (/engine/v1/agents). */
export function readTimesOf(body: unknown): ReadTime[] {
  const b = body as Record<keyof typeof READ_TIME_QUERIES, unknown>
  const by = new Map<string, ReadTime>()
  for (const k of ['p90', 'p50', 'calls'] as const) {
    for (const p of pointsOf(b?.[k], `read times (${k})`)) {
      const read = p.labels?.read
      if (!read) continue
      const group = (p.labels?.handler ?? '').split('/').filter(Boolean).at(-1) ?? ''
      const key = `${group}?${read}`
      const t = by.get(key) ?? { group, read, p90: null, p50: null, calls: null }
      t[k] = num(p.value)
      by.set(key, t)
    }
  }
  return [...by.values()].filter(t => (t.calls ?? 0) > 0 || t.p90 != null)
}

/** The three named queries, each through the face's getter. */
export const readTimesRun = async (get: RunGet) => {
  const ask = (k: keyof typeof READ_TIME_QUERIES) => get('telemetry.query', { q: READ_TIME_QUERIES[k] }, promqlPath(READ_TIME_PROMQL[k]))
  const [p90, p50, calls] = await Promise.all([ask('p90'), ask('p50'), ask('calls')])
  return { p90, p50, calls }
}

const LINE = UI_BLOCKS.find(b => b.id === 'sdk-read-times')?.line ?? ''
const HREF = `#brief?b=sdk-read-times${LINE ? `&line=${LINE}` : ''}`
const secs = (s: number | null) => (s == null ? '–' : s >= TOP_S ? `≥ ${TOP_S} s` : s >= 1 ? `${s.toFixed(1)} s` : `${Math.round(s * 1000)} ms`)
const calls = (n: number | null) => (n == null ? '–' : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)))
/** Slowest first, the busier first among equals. */
const order = (ts: readonly ReadTime[]) => [...ts].sort((a, b) => (b.p90 ?? -1) - (a.p90 ?? -1) || (b.calls ?? 0) - (a.calls ?? 0))

function build(_id: ReadTimeId, _spec: BriefSpec, src: BriefSources): Block {
  const r = READ_TIMES_SOURCE.of(src)
  const base = { id: 'sdk-read-times' as const, title: BLOCK_NAME.get('sdk-read-times') ?? 'Slowest reads', columns: ['Read', 'p90', 'Median', 'Reads a day'], source: 'engine_read_seconds on PROD, last day: p90 and median by Prometheus (engine reads infra · telemetry.query)' }
  if (!r?.ok) return { ...base, rows: [], empty: `read times not read: ${r?.reason ?? 'not asked'}`, card: cardOf(null, r?.ok === false ? r.reason : 'not asked') }
  const ts = order(r.data)
  const rows: Cell[][] = ts.map(t => [
    { text: t.read, sub: t.group },
    { text: secs(t.p90), ...(t.p90 != null && t.p90 >= SLOW_S ? { tone: 'down' as const } : {}) },
    { text: secs(t.p50) },
    { text: calls(t.calls) },
  ])
  const slow = ts.filter(t => (t.p90 ?? 0) >= SLOW_S)
  return { ...base, rows, empty: 'no engine read recorded in the last day', lead: slow.length ? `${slow.length} of ${ts.length} reads take ${SLOW_S} s or more at p90` : undefined, card: cardOf(ts, null) }
}

function cardOf(ts: ReadTime[] | null, reason: string | null): CardSummary {
  const base = { id: 'sdk-read-times', name: BLOCK_NAME.get('sdk-read-times') ?? 'Slowest reads', tab: 'Slow reads', scope: 'PROD engine · last day', at: null, every: '60 s', href: HREF, source: 'system' as const, chart: null,
    // Half a row, by the widget count (the SDK page's Standard group), measured or not.
    family: 'L' as const }
  if (!ts) return { ...base, main: { value: '–', unit: '' }, say: reason ?? 'not read', state: 'unmeasured', exceptions: [], size: 's' }
  const slow = order(ts).filter(t => (t.p90 ?? 0) >= SLOW_S)
  const exceptions: CardException[] = slow.slice(0, 3).map(t => ({ key: (t.p90 ?? 0) >= TOP_S / 2 ? 'you' : 'waiting', text: t.read, aside: `p90 ${secs(t.p90)} · ${calls(t.calls)}/day`, href: HREF, title: `${t.group} · ${t.read}: p90 ${secs(t.p90)}, median ${secs(t.p50)}, ${calls(t.calls)} reads a day` }))
  return {
    ...base,
    main: { value: String(slow.length), unit: slow.length === 1 ? 'slow read' : 'slow reads', ...(slow.length ? { tone: 'waiting' as const } : {}) },
    say: slow.length ? `p90 ${SLOW_S} s or more, of ${ts.length} engine reads; slowest ${slow[0]!.read} ${secs(slow[0]!.p90)}` : `all ${ts.length} engine reads under ${SLOW_S} s at p90`,
    gauge: { good: ts.length - slow.length, of: ts.length, what: `engine reads answer within ${SLOW_S} s`, was: null },
    state: slow.length ? 'watch' : 'clear',
    exceptions,
    size: slow.length ? 'm' : 's',
  }
}

/** How long each engine read takes: three of the engine's named PromQL queries in one read (sdk-widget-shell/I36:
 *  the first source a block file declares for itself). */
export const READ_TIMES_SOURCE = blockSource<ReadTime[]>({
  name: 'read-times', label: 'read times', path: READ_TIMES_PATH, engine: { group: 'infra', name: 'telemetry.query', params: {} },
  run: readTimesRun, parse: readTimesOf, page: { staleTime: 60_000, retry: false },
})

export const READ_TIMES = blockModule({ ids: READ_TIME_BLOCKS, readings: noReadings(READ_TIME_BLOCKS), build, card: true, sources: [READ_TIMES_SOURCE] })
