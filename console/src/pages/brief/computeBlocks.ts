/*
 * The compute line's conclusion (#brief?b=compute-conclusion&line=6-compute; spec compute-conclusion-spec, the compute
 * report line, 12-07): does anything hurt the compute now, does work wait, and how much room is left. One hero card and
 * its table, from the compute readings the platform serves (GET /api/v1/telemetry/overview?group=compute, the same
 * read as the Infrastructure page's Compute readings and get_telemetry_overview(group="compute")).
 *
 * Every number is a reading's own value and names its reading id. A reading the platform did not serve, could not
 * read, or served no series for says not measured, never 0 (LAW-8); the two readings Prometheus answers with 0 when
 * nothing fires (pain lines, guests) and the list of nodes without a home (no series when every node has one) are the
 * exceptions, as their queries say.
 */

import type { TelemetryMetricResult, TelemetryOverviewResponse } from '@/api/clusterTypes'
import { formatReading } from '../shell/infrastructure/computeReadingsModel'
import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Read, type ReadMiss, READ_MISS_TEXT, failKind, missCell, muted } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary, ChartPart } from './cards/cardTypes'
import { interfaceLine } from './capabilityBlocks'
import { blockModule } from './blockModule'

export const COMPUTE_BLOCKS = defineBlocks('compute-conclusion')
export type ComputeBlockId = (typeof COMPUTE_BLOCKS)[number]
export const isComputeBlock = (id: string): id is ComputeBlockId => (COMPUTE_BLOCKS as readonly string[]).includes(id)
/** Not evaluation readings: the compute readings come from the telemetry overview, read on their own. */
export const COMPUTE_READINGS: Record<ComputeBlockId, string[]> = { 'compute-conclusion': [] }

/** The line the block reports on: its registry entry's (ui-blocks.json), not an id written here. */
export const COMPUTE_LINE = UI_BLOCKS.find(b => b.id === 'compute-conclusion')?.line ?? ''

export const computeReadingsPath = () => `/api/v1/telemetry/overview?${new URLSearchParams({ group: 'compute' })}`
export function computeReadingsOf(body: unknown): TelemetryOverviewResponse {
  if (body == null || typeof body !== 'object' || !Array.isArray((body as TelemetryOverviewResponse).metrics)) throw new Error('compute readings: unexpected answer')
  return body as TelemetryOverviewResponse
}

/** The pain line that is information only (the reading's note): it is listed, not counted in the main number. */
const INFO_ONLY = /GuestLoad/

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))

/** One reading as the block uses it: its points, or why it has none to give. */
type Got = { m: TelemetryMetricResult; points: TelemetryMetricResult['points'] } | { m?: TelemetryMetricResult; reason: string; kind: ReadMiss }

function got(src: Read<TelemetryOverviewResponse> | undefined, id: string, emptyIsNone = false): Got {
  if (!src) return { reason: 'compute readings not read', kind: 'read-failed' }
  if (!src.ok) return { reason: `compute readings not read: ${src.reason}`, kind: failKind(src.reason) }
  const m = src.data.metrics.find(x => x.id === id)
  if (!m) return { reason: `${id}: the platform serves no such reading`, kind: 'not-measured' }
  if (m.status === 'error') return { m, reason: `${id}: ${m.detail ?? 'could not be read'}`, kind: 'read-failed' }
  if (m.points.length === 0 && !emptyIsNone) return { m, reason: `${id}: no series`, kind: 'not-measured' }
  return { m, points: m.points }
}
const has = (g: Got): g is Extract<Got, { points: unknown }> => 'points' in g

const sum = (g: Extract<Got, { points: unknown }>) => g.points.reduce((a, p) => a + p.value, 0)
const who = (l: Record<string, string> | undefined) => l?.nodename || l?.node || l?.alertname || ''
/** The point with the lowest (least room) or highest value, with whom it belongs to. */
function extreme(g: Extract<Got, { points: unknown }>, low: boolean): { who: string; value: number } | null {
  const ps = [...g.points].filter(p => Number.isFinite(p.value)).sort((a, b) => (low ? a.value - b.value : b.value - a.value))
  return ps[0] ? { who: who(ps[0].labels), value: ps[0].value } : null
}

type Conclusion = {
  pain: Got; pending: Got; guests: Got; homeless: Got
  cpuRoom: Got; memRoom: Got; diskP99: Got; rootGrowth: Got; gpuHours: Got; gpuBusy: Got
  /** The pain lines firing now that wake the compute seat, and the information-only ones. */
  firing: string[]; info: string[]
}

function conclusionOf(src: Read<TelemetryOverviewResponse> | undefined): Conclusion {
  const pain = got(src, 'compute_pain_lines_now')
  const firing: string[] = [], info: string[] = []
  if (has(pain)) for (const p of pain.points) if (p.value > 0 && p.labels?.alertname) (INFO_ONLY.test(p.labels.alertname) ? info : firing).push(p.labels.alertname)
  return {
    pain, firing, info,
    pending: got(src, 'compute_pods_pending_avg'),
    guests: got(src, 'compute_guests_on_protected_now'),
    homeless: got(src, 'compute_nodes_without_home_now', true),
    cpuRoom: got(src, 'compute_cpu_headroom_cores'),
    memRoom: got(src, 'compute_memory_headroom_gib'),
    diskP99: got(src, 'compute_disk_write_ms_p99'),
    rootGrowth: got(src, 'compute_root_disk_growth_gb_per_day'),
    gpuHours: got(src, 'compute_gpu_hours_on'),
    gpuBusy: got(src, 'compute_gpu_utilization_avg'),
  }
}

const reasonOf = (g: Got) => ('reason' in g ? g.reason : '')
/** A missing reading's three-way word (signed out, not measured, read failed). */
const missOf = (g: Got) => ('kind' in g ? READ_MISS_TEXT[g.kind] : '')
const idOf = (g: Got, id: string) => g.m?.id ?? id

/** "least on node-3: 1.2 cores" or not measured, for the side lines. */
function edge(g: Got, id: string, what: string, low: boolean): string {
  if (!has(g)) return `${what}: ${missOf(g)} (${reasonOf(g)})`
  const e = extreme(g, low)
  return e ? `${what}: ${e.who ? `${e.who} ` : ''}${formatReading(e.value, g.m.unit)} (${idOf(g, id)})` : `${what}: not measured (${id}: no value)`
}

function gpuText(c: Conclusion): string {
  if (!has(c.gpuHours)) return `4090: hours on ${missOf(c.gpuHours)} (${reasonOf(c.gpuHours)})`
  const h = sum(c.gpuHours)
  const busy = has(c.gpuBusy) ? `, busy ${formatReading(sum(c.gpuBusy) / Math.max(1, c.gpuBusy.points.length), 'ratio')} while on` : h > 0 ? `, busy ${missOf(c.gpuBusy)} (${reasonOf(c.gpuBusy)})` : ''
  return `4090: ${h.toFixed(1)} h on${busy} (compute_gpu_hours_on)`
}

export function computeBlock(id: ComputeBlockId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  const c = conclusionOf(src.computeReadings)
  const row = (name: string, g: Got, rid: string, value: (g: Extract<Got, { points: unknown }>) => string, target: string): Cell[] => [
    { text: name, title: rid },
    has(g) ? { text: value(g), title: rid } : missCell((g as { kind: ReadMiss }).kind, reasonOf(g)),
    g.m?.target ? { text: g.m.target } : muted(target),
  ]
  const count = (g: Extract<Got, { points: unknown }>) => String(Math.round(sum(g)))
  const block: Block = {
    id, title: NAME.get(id) ?? id, columns: ['Reading', 'Value', 'Target'],
    source: `compute readings (GET ${computeReadingsPath()}); each row names its reading id`,
    rows: [
      row('Pain lines crossed now', c.pain, 'compute_pain_lines_now', () => (c.firing.length || c.info.length ? [...c.firing, ...c.info.map(x => `${x} (info)`)].join(', ') : '0'), '0'),
      row('Pods waiting for a node, average', c.pending, 'compute_pods_pending_avg', g => formatReading(sum(g), g.m.unit), '0'),
      row('CI guests on the database homes now', c.guests, 'compute_guests_on_protected_now', count, '–'),
      row('Nodes missing from the home register', c.homeless, 'compute_nodes_without_home_now', g => (g.points.length ? g.points.map(p => who(p.labels)).join(', ') : 'none'), '–'),
      row('CPU headroom, least', c.cpuRoom, 'compute_cpu_headroom_cores', g => { const e = extreme(g, true); return e ? `${e.who} ${formatReading(e.value, g.m.unit)}` : '–' }, '–'),
      row('Memory headroom, least', c.memRoom, 'compute_memory_headroom_gib', g => { const e = extreme(g, true); return e ? `${e.who} ${formatReading(e.value, g.m.unit)}` : '–' }, '–'),
      row('Disk write p99, worst', c.diskP99, 'compute_disk_write_ms_p99', g => { const e = extreme(g, false); return e ? `${e.who} ${formatReading(e.value, g.m.unit)}` : '–' }, '–'),
      row('Root disk growth, fastest', c.rootGrowth, 'compute_root_disk_growth_gb_per_day', g => { const e = extreme(g, false); return e ? `${e.who} ${formatReading(e.value, g.m.unit)}` : '–' }, '–'),
      row('4090 hours on', c.gpuHours, 'compute_gpu_hours_on', g => `${sum(g).toFixed(1)} h`, '–'),
      row('4090 busy while on', c.gpuBusy, 'compute_gpu_utilization_avg', g => formatReading(sum(g) / Math.max(1, g.points.length), 'ratio'), '–'),
    ],
    notes: [`Every reading with its note: the Infrastructure page's Compute readings. The compute line's plan: #brief?preset=plan&line=${COMPUTE_LINE}.`],
  }
  return { ...block, card: computeCard(id, c, now, interfaceLine(src.capabilities, COMPUTE_LINE).text) }
}

function computeCard(id: ComputeBlockId, c: Conclusion, now: number, iface: string): CardSummary {
  const href = `#brief?b=${id}&line=${COMPUTE_LINE}`
  const base = { id, name: NAME.get(id) ?? id, scope: COMPUTE_LINE, at: new Date(now).toISOString(), every: '60 s', chart: null, href, source: 'system' as const, size: 'hero' as const }
  if (!has(c.pain)) return { ...base, main: { value: '–', unit: '' }, say: `${missOf(c.pain)}: ${reasonOf(c.pain)}`, state: 'unmeasured', exceptions: [], side: [iface], notMeasured: [reasonOf(c.pain)] }
  const part = (label: string, g: Got, rid: string, value: (g: Extract<Got, { points: unknown }>) => number, bad: (n: number) => boolean): ChartPart =>
    has(g)
      ? { key: bad(value(g)) ? 'idle' : 'done', label, value: Math.round(value(g) * 10) / 10, title: `${label}: ${formatReading(value(g), g.m.unit)} (${rid})`, href }
      : { key: 'none', label, value: 0, shown: missOf(g), title: reasonOf(g), href }
  const legend: ChartPart[] = [
    { key: c.firing.length ? 'idle' : 'done', label: 'pain lines', value: c.firing.length, title: `pain lines firing now that wake the compute seat (compute_pain_lines_now)${c.info.length ? `; information only: ${c.info.join(', ')}` : ''}`, href },
    part('pods pending', c.pending, 'compute_pods_pending_avg', g => sum(g), n => n > 0),
    part('guests on database homes', c.guests, 'compute_guests_on_protected_now', g => sum(g), () => false),
    part('nodes without a home', c.homeless, 'compute_nodes_without_home_now', g => g.points.length, n => n > 0),
  ]
  const exceptions: CardException[] = [
    ...c.firing.map(a => ({ key: 'idle' as const, text: a, aside: 'firing now', href })),
    ...(has(c.homeless) ? c.homeless.points.map(p => ({ key: 'waiting' as const, text: `${who(p.labels)} has no home reading`, aside: 'off, or not registered', href })) : []),
  ].slice(0, 3)
  const unmeasured = [c.pending, c.guests, c.homeless, c.cpuRoom, c.memRoom, c.diskP99, c.rootGrowth, c.gpuHours].filter(g => !has(g)).map(reasonOf)
  const n = c.firing.length
  return {
    ...base,
    main: { value: String(n), unit: `pain line${n === 1 ? '' : 's'} crossed now`, tone: n ? 'idle' : 'done' },
    say: n ? `${c.firing.join(', ')} firing: the compute seat takes guests back` : c.info.length ? `no pain line that wakes the seat; ${c.info.join(', ')} (information only)` : 'no pain line crossed',
    state: exceptions.length ? 'watch' : 'clear',
    exceptions,
    legend,
    // The conclusion format v1's Interface line comes first, the same words on every line's conclusion (capabilityBlocks).
    side: [
      iface,
      edge(c.cpuRoom, 'compute_cpu_headroom_cores', 'CPU headroom, least', true),
      edge(c.memRoom, 'compute_memory_headroom_gib', 'memory headroom, least', true),
      edge(c.diskP99, 'compute_disk_write_ms_p99', 'disk write p99, worst', false),
      edge(c.rootGrowth, 'compute_root_disk_growth_gb_per_day', 'root disk growth, fastest', false),
      gpuText(c),
    ],
    ...(unmeasured.length ? { notMeasured: unmeasured } : {}),
  }
}

/** The compute block (Brief spec 3b). */
export const COMPUTE = blockModule({ ids: COMPUTE_BLOCKS, readings: COMPUTE_READINGS, build: computeBlock, card: true })
