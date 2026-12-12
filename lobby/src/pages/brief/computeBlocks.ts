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
// Relative, not '@/': get_brief loads the brief modules through tsx in the MCP server, where the alias does not resolve
// (mcp/platform/src/briefTool.test.ts).
import { formatReading } from '../shell/infrastructure/computeReadingsModel'
import { defineBlocks, UI_BLOCKS, BLOCK_NAME } from './blockRegistry'
import { interfaceLine } from './capabilityBlocks'
import { type Block, type BriefSources, type Cell, type Read, type ReadMiss, READ_MISS_TEXT, failKind, missCell, muted } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary, ChartPart } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { addressOf } from './engineReads'

/** The compute line's page (preset=compute; spec compute-conclusion-spec, 12-07): its conclusion and five detail
 *  blocks, every one from the same single read. */
export const COMPUTE_BLOCKS = defineBlocks('compute-conclusion', 'compute-pressure', 'compute-room', 'compute-disks', 'compute-homes', 'compute-gpu')
export type ComputeBlockId = (typeof COMPUTE_BLOCKS)[number]
export const isComputeBlock = (id: string): id is ComputeBlockId => (COMPUTE_BLOCKS as readonly string[]).includes(id)
/** Not evaluation readings: the compute readings come from the telemetry overview, read on their own. */
export const COMPUTE_READINGS = noReadings(COMPUTE_BLOCKS)

/** The line the block reports on: its registry entry's (ui-blocks.json), not an id written here. */
export const COMPUTE_LINE = UI_BLOCKS.find(b => b.id === 'compute-conclusion')?.line ?? ''

export const computeReadingsPath = () => addressOf({ group: 'infra', name: 'telemetry.overview', params: { group: 'compute' } })
export function computeReadingsOf(body: unknown): TelemetryOverviewResponse {
  if (body == null || typeof body !== 'object' || !Array.isArray((body as TelemetryOverviewResponse).metrics)) throw new Error('compute readings: unexpected answer')
  return body as TelemetryOverviewResponse
}

/** The pain line that is information only (the reading's note): it is listed, not counted in the main number. */
const INFO_ONLY = /GuestLoad/

/** One reading as the block uses it: its points, or why it has none to give. */
type Got = { m: TelemetryMetricResult; points: TelemetryMetricResult['points'] } | { m?: TelemetryMetricResult; reason: string; kind: ReadMiss }

/** Why a reading could not be read, without the query's whole address: Prometheus's client puts it before the cause. */
const readFault = (detail: string | undefined) => (detail ?? 'could not be read').replace(/^\w+ "[^"]*": /, '')

function got(src: Read<TelemetryOverviewResponse> | undefined, id: string, emptyIsNone = false): Got {
  if (!src) return { reason: 'compute readings not read', kind: 'read-failed' }
  if (!src.ok) return { reason: `compute readings not read: ${src.reason}`, kind: failKind(src.reason) }
  const m = src.data.metrics.find(x => x.id === id)
  if (!m) return { reason: `${id}: the platform serves no such reading`, kind: 'not-measured' }
  if (m.status === 'error') return { m, reason: `${id}: ${readFault(m.detail)}`, kind: 'read-failed' }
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

/** "ubt-k3s-07 1.2 cores" or the three-way missing word, for the side lines (the reading ids are in the table). */
function edge(g: Got, low: boolean): string {
  if (!has(g)) return missOf(g)
  const e = extreme(g, low)
  return e ? `${e.who ? `${e.who} ` : ''}${formatReading(e.value, g.m.unit)}` : 'not measured'
}

function gpuText(c: Conclusion): string {
  if (!has(c.gpuHours)) return `4090 hours on ${missOf(c.gpuHours)}`
  const h = sum(c.gpuHours)
  const busy = has(c.gpuBusy) ? `, busy ${formatReading(sum(c.gpuBusy) / Math.max(1, c.gpuBusy.points.length), 'ratio')} while on` : h > 0 ? `, busy ${missOf(c.gpuBusy)}` : ''
  return `4090 ${h.toFixed(1)} h on${busy}`
}

export function computeBlock(id: ComputeBlockId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  if (id !== 'compute-conclusion') return detailBlock(id, src.computeReadings, now)
  const c = conclusionOf(src.computeReadings)
  const row = (name: string, g: Got, rid: string, value: (g: Extract<Got, { points: unknown }>) => string, target: string): Cell[] => [
    { text: name, title: rid },
    has(g) ? { text: value(g), title: rid } : missCell((g as { kind: ReadMiss }).kind, reasonOf(g)),
    g.m?.target ? { text: g.m.target } : muted(target),
  ]
  const count = (g: Extract<Got, { points: unknown }>) => String(Math.round(sum(g)))
  const block: Block = {
    id, title: BLOCK_NAME.get(id) ?? id, columns: ['Reading', 'Value', 'Target'],
    source: `compute readings (GET ${computeReadingsPath()}); each row names its reading id`,
    rows: [
      row('Pain lines crossed now', c.pain, 'compute_pain_lines_now', () => (c.firing.length || c.info.length ? [...c.firing, ...c.info.map(x => `${x} (info)`)].join(', ') : '0'), '0'),
      row('Pods waiting for a node, average', c.pending, 'compute_pods_pending_avg', g => formatReading(sum(g), g.m.unit), '0'),
      row('CI guests on the database homes now', c.guests, 'compute_guests_on_protected_now', count, '–'),
      row('Nodes missing from the home register', c.homeless, 'compute_nodes_without_home_now', g => (g.points.length ? g.points.map(p => who(p.labels)).join(', ') : 'none'), '–'),
      row('CPU headroom vs 7-day peak, least', c.cpuRoom, 'compute_cpu_headroom_cores', g => { const e = extreme(g, true); return e ? `${e.who} ${formatReading(e.value, g.m.unit)}` : '–' }, '–'),
      row('Memory headroom vs 7-day peak, least', c.memRoom, 'compute_memory_headroom_gib', g => { const e = extreme(g, true); return e ? `${e.who} ${formatReading(e.value, g.m.unit)}` : '–' }, '–'),
      row('Disk write p99, worst', c.diskP99, 'compute_disk_write_ms_p99', g => { const e = extreme(g, false); return e ? `${e.who} ${formatReading(e.value, g.m.unit)}` : '–' }, '–'),
      row('Root disk growth, fastest', c.rootGrowth, 'compute_root_disk_growth_gb_per_day', g => { const e = extreme(g, false); return e ? `${e.who} ${formatReading(e.value, g.m.unit)}` : '–' }, '–'),
      row('4090 hours on', c.gpuHours, 'compute_gpu_hours_on', g => `${sum(g).toFixed(1)} h`, '–'),
      row('4090 busy while on', c.gpuBusy, 'compute_gpu_utilization_avg', g => formatReading(sum(g) / Math.max(1, g.points.length), 'ratio'), '–'),
    ],
    notes: [`Every reading with its note: the Infrastructure page's Compute readings. The whole page: #brief?preset=compute&line=${COMPUTE_LINE}. The compute line's plan: #brief?preset=plan&line=${COMPUTE_LINE}.`],
  }
  return { ...block, card: computeCard(id, c, src, now) }
}

function computeCard(id: ComputeBlockId, c: Conclusion, all: BriefSources, now: number): CardSummary {
  const src = all.computeReadings
  const href = `#brief?b=${id}&line=${COMPUTE_LINE}`
  const page = `#brief?preset=compute&line=${COMPUTE_LINE}`
  const base = { id, name: BLOCK_NAME.get(id) ?? id, scope: COMPUTE_LINE, at: new Date(now).toISOString(), every: '60 s', chart: null, href, source: 'system' as const, size: 'hero' as const }
  if (!has(c.pain)) return { ...base, main: { value: '–', unit: '' }, say: `${missOf(c.pain)}: ${reasonOf(c.pain)}`, state: 'unmeasured', exceptions: [], side: [interfaceLine(all.capabilities, COMPUTE_LINE)], notMeasured: [reasonOf(c.pain)] }
  const part = (label: string, g: Got, rid: string, value: (g: Extract<Got, { points: unknown }>) => number, bad: (n: number) => boolean, title?: (g: Extract<Got, { points: unknown }>) => string): ChartPart =>
    has(g)
      ? { key: bad(value(g)) ? 'idle' : 'done', label, value: Math.round(value(g) * 10) / 10, title: title?.(g) ?? `${label}: ${formatReading(value(g), g.m.unit)} (${rid})`, href }
      : { key: 'none', label, value: 0, shown: missOf(g), title: reasonOf(g), href }
  // What the detail cards find over a target their readings state, so the verdict does not read all well beside them
  // (local 5195, 12-07: 0 pain lines in green over a pressure card with 13 overs).
  const groups = src?.ok ? DETAIL_IDS.flatMap(d => groupOvers(judge(d, src).over).map(g => ({ ...g, block: d }))) : []
  const overs = groups.reduce((n, g) => n + g.items.length, 0)
  // A reading that was not read is not judged: the count says how many it misses (PROD 12-09: 12 read as 7 on timeouts).
  const unread = src?.ok ? [...new Set(DETAIL_IDS.flatMap(d => judge(d, src).unread))] : []
  const legend: ChartPart[] = [
    { key: c.firing.length ? 'idle' : 'done', label: 'pain lines', value: c.firing.length, title: `pain lines firing now that wake the compute seat (compute_pain_lines_now)${c.info.length ? `; information only: ${c.info.join(', ')}` : ''}`, href },
    { key: overs ? 'idle' : unread.length ? 'none' : 'done', label: 'over a stated target', value: overs, ...(unread.length ? { shown: `${overs}, ${unread.length} not read` } : {}), title: (groups.length ? groups.map(g => `${g.what} ${g.items.length}`).join(', ') : 'nothing over a target a reading states') + (unread.length ? `; not judged: ${unread.join('; ')}` : ''), href: page },
    part('pods waiting, avg', c.pending, 'compute_pods_pending_avg', g => sum(g), n => n > 0),
    part('CI guests on database homes', c.guests, 'compute_guests_on_protected_now', g => sum(g), () => false),
    part('nodes without a home', c.homeless, 'compute_nodes_without_home_now', g => g.points.length, n => n > 0, g => g.points.length ? `missing from the home register (off, or not registered): ${g.points.map(p => who(p.labels)).join(', ')}` : 'every cluster node has a home'),
  ]
  const exceptions: CardException[] = [
    // Only the pain lines firing: the overs are the pressure card's, right under, and listing them here too ran the hero
    // past its one grid row into a second, half empty (local 5195, 12-07).
    ...c.firing.map(a => ({ key: 'idle' as const, text: a, aside: 'firing now', href })),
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
    // The conclusion format v1 (ADDING-A-BLOCK.md): the Interface line first, in every line's words.
    side: [
      interfaceLine(all.capabilities, COMPUTE_LINE),
      // One short line per fact: the column beside the number cuts a longer one (1280 wide, 12-09).
      `CPU room, least ${edge(c.cpuRoom, true)}`,
      `Memory headroom vs 7-day peak, least ${edge(c.memRoom, true)}`,
      `Disk p99, worst ${edge(c.diskP99, false)}`,
      gpuText(c),
    ],
    ...(unmeasured.length ? { notMeasured: unmeasured } : {}),
  }
}

// ---- the detail blocks (preset=compute) ----
//
// One table and one card each, from the same compute readings as the conclusion. A row's state is judged only against
// a target the reading itself states as a number ("0", "<= 1.5", "<= 30", "<= 83"); a reading whose target says "a
// signal, no target" is shown, never judged (6-compute §5: thresholds are Unknown until agreed with the database and
// Trade lines).

/** The numeric target a reading states, as a test of a value; null when it states none. */
function overTarget(m: TelemetryMetricResult | undefined): ((v: number) => boolean) | null {
  const t = (m?.target ?? '').trim()
  const le = /^<=\s*([0-9.]+)/.exec(t)
  if (le) return v => v > Number(le[1])
  // "0" or "0 (no CPU limit)"; not "0 for DiskFlush, …": that one names its lines and is judged where it is read.
  if (/^0(\s*\(.*\))?$/.test(t)) return v => v > 0
  return null
}

/** Whose a point is: the node, with the device when the reading is per disk. */
const keyOf = (l: Record<string, string> | undefined) => [l?.nodename || l?.node || '', l?.device ?? ''].filter(Boolean).join(' ')

type Col = { id: string; head: string }
const DETAIL: Record<Exclude<ComputeBlockId, 'compute-conclusion'>, { cols: Col[]; perDisk?: boolean }> = {
  'compute-pressure': { cols: [
    { id: 'compute_node_cpu_used_avg', head: 'CPU in use, avg' },
    { id: 'compute_cpu_pressure_p99', head: 'CPU pressure p99' },
    { id: 'compute_memory_pressure_max', head: 'Memory pressure max' },
    { id: 'compute_load_per_cpu_p99', head: 'Load per CPU p99' },
    { id: 'compute_oom_kills', head: 'OOM kills' },
  ] },
  'compute-room': { cols: [
    { id: 'compute_cpu_headroom_cores', head: 'CPU headroom vs 7-day peak' },
    { id: 'compute_memory_free_gib_now', head: 'Memory free now' },
    { id: 'compute_memory_headroom_gib', head: 'Memory headroom vs 7-day peak' },
    { id: 'compute_root_disk_used_now', head: 'Root disk used' },
    { id: 'compute_root_disk_growth_gb_per_day', head: 'Root disk growth' },
  ] },
  'compute-disks': { perDisk: true, cols: [
    { id: 'compute_disks_now', head: 'Model (firmware)' },
    { id: 'compute_disk_write_ms_p50', head: 'Write, typical' },
    { id: 'compute_disk_write_ms_p99', head: 'Write, worst 1%' },
  ] },
  'compute-homes': { cols: [
    { id: 'compute_node_home_now', head: 'Home' },
    { id: 'compute_guests_on_protected_now', head: 'CI guests now' },
    { id: 'compute_guests_on_protected_max', head: 'Most guests at once' },
  ] },
  'compute-gpu': { cols: [] },
}

/** The cluster-wide readings each detail block lists under its per-node table, one row each. */
const WIDE: Record<Exclude<ComputeBlockId, 'compute-conclusion'>, { id: string; head: string }[]> = {
  'compute-pressure': [
    { id: 'compute_pods_evicted', head: 'Evicted pods still listed' },
    { id: 'compute_schedule_p99', head: 'Time to schedule a pod, p99' },
    { id: 'compute_cpu_throttled_top', head: 'CPU-throttled containers, worst' },
  ],
  'compute-room': [
    { id: 'compute_cluster_cpu_used_p50', head: 'Cluster CPU in use, median' },
    { id: 'compute_cluster_cpu_used_p95', head: 'Cluster CPU in use, p95' },
    { id: 'compute_requests_honest_share', head: 'CPU requests that fit their use' },
  ],
  'compute-disks': [],
  'compute-homes': [
    { id: 'compute_pain_minutes', head: 'Minutes each pain line fired' },
    { id: 'compute_nodes_without_home_now', head: 'Nodes missing from the home register' },
  ],
  'compute-gpu': [
    { id: 'compute_gpu_hours_on', head: 'Hours powered on' },
    { id: 'compute_gpu_utilization_avg', head: 'Busy while on, average' },
    { id: 'compute_gpu_memory_used_p95', head: 'VRAM in use while on, p95' },
    { id: 'compute_gpu_temperature_max', head: 'Temperature, highest' },
    { id: 'compute_gpu_power_avg', head: 'Power draw while on, average' },
  ],
}

/** A point's value as the reading's unit says; a list reading says its labels (home, disk model). */
function valueText(m: TelemetryMetricResult, p: TelemetryMetricResult['points'][number]): string {
  if (m.id === 'compute_node_home_now') return p.labels?.home ?? '–'
  if (m.id === 'compute_disks_now') return `${p.labels?.model ?? '?'} (${p.labels?.firmware_revision ?? '?'})`
  return formatReading(p.value, m.unit)
}
const pointName = (p: TelemetryMetricResult['points'][number]) => keyOf(p.labels) || p.labels?.alertname || [p.labels?.namespace, p.labels?.container].filter(Boolean).join('/') || ''

/** One value over its reading's stated target; n is the value, to find the worst of a reading. */
type Over = { who: string; what: string; value: string; rid: string; n: number }
type DetailId = Exclude<ComputeBlockId, 'compute-conclusion'>
const DETAIL_IDS = COMPUTE_BLOCKS.filter((b): b is DetailId => b !== 'compute-conclusion')

/** The overs of one reading together, worst first: a card names the reading once with its count and its worst, so a
 *  reading over on five nodes is not cut to the first three by node name (local 5195, 12-07: OOM kills on ubt-k3s-07 and
 *  -08, 26 and 39, hidden behind -01's 2). */
type OverGroup = { what: string; rid: string; items: Over[] }
function groupOvers(over: Over[]): OverGroup[] {
  const m = new Map<string, OverGroup>()
  for (const o of over) {
    const k = `${o.rid}|${o.what}`
    const g = m.get(k) ?? { what: o.what, rid: o.rid, items: [] }
    g.items.push(o)
    m.set(k, g)
  }
  for (const g of m.values()) g.items.sort((a, b) => b.n - a.n)
  return [...m.values()].sort((a, b) => b.items.length - a.items.length)
}
const overException = (g: OverGroup, href: string): CardException => ({
  key: 'idle', text: `${g.what} · ${g.items.length}`, aside: `worst ${g.items[0]!.who} ${g.items[0]!.value}`,
  title: `${g.rid}: ${g.items.map(o => `${o.who} ${o.value}`).join(', ')}`, href,
})

function detailBlock(id: DetailId, src: Read<TelemetryOverviewResponse> | undefined, now: number): Block {
  const href = `#brief?b=${id}&line=${COMPUTE_LINE}`
  const d = DETAIL[id], wide = WIDE[id]
  const source = `compute readings (GET ${computeReadingsPath()}); each column and row names its reading id`
  const base = { id, name: BLOCK_NAME.get(id) ?? id, scope: COMPUTE_LINE, at: new Date(now).toISOString(), every: '60 s', chart: null, href, source: 'system' as const, size: 'm' as const }
  const all = got(src, d.cols[0]?.id ?? wide[0]!.id)
  if (!src || !src.ok) {
    const kind = 'kind' in all ? all.kind : 'read-failed'
    const why = reasonOf(all)
    return { id, title: BLOCK_NAME.get(id) ?? id, columns: ['Reading', 'Value'], rows: [], empty: `${READ_MISS_TEXT[kind]}: ${why}`, source,
      card: { ...base, main: { value: '–', unit: '' }, say: `${READ_MISS_TEXT[kind]}: ${why}`, state: 'unmeasured', exceptions: [], notMeasured: [why] } }
  }
  const { rows, wideRows, over, held, missing, unread } = judge(id, src)
  const block: Block = {
    id, title: BLOCK_NAME.get(id) ?? id,
    columns: d.cols.length ? [d.perDisk ? 'Node, disk' : 'Node', ...d.cols.map(c => c.head)] : ['Reading', 'Value', 'Target'],
    rows: d.cols.length ? [...rows, ...wideRows.map(r => [r[0]!, r[1]!, ...d.cols.slice(1).map(() => muted(''))])] : wideRows,
    ...(rows.length === 0 && d.cols.length && wideRows.length === 0 ? { empty: 'no node in these readings' } : {}),
    lead: (id === 'compute-room' && fullestText(src) ? `${fullestText(src)}; ` : id === 'compute-gpu' ? `the 4090 is now: ${gpuNowText(gpuNow(src))}; ` : '') + (over.length ? `${over.length} over the reading's own target` : 'nothing over a target a reading states'),
    source,
    notes: [
      ...over.map(o => `${o.who}: ${o.what} ${o.value} (${o.rid})`),
      'A reading whose target says "a signal, no target" is shown, not judged: the compute line has no agreed threshold for it yet.',
    ],
  }
  return { ...block, card: { ...base, ...detailCard(id, src, over, missing, unread.length, rows.length), ...(id === 'compute-pressure' && held ? { met: { good: held - over.length, of: held } } : {}) } }
}

/** A detail block's table rows and what in them is over a stated target. */
function judge(id: DetailId, src: Extract<Read<TelemetryOverviewResponse>, { ok: true }>): { rows: Cell[][]; wideRows: Cell[][]; over: Over[]; /** How many values were held against a target. */ held: number; missing: string[]; unread: string[] } {
  const d = DETAIL[id], wide = WIDE[id]
  const over: Over[] = []
  let held = 0
  const missing: string[] = []
  // Only what failed to be read: a reading with no series (the 4090 off all week) leaves nothing unjudged.
  const unread: string[] = []
  const miss = (g: Got) => { missing.push(reasonOf(g)); if ('kind' in g && g.kind === 'read-failed') unread.push(reasonOf(g)) }
  // The per-node table: one row per node (per disk for the disks), one column per reading.
  const cols = d.cols.map(c => ({ ...c, g: got(src, c.id, c.id === 'compute_nodes_without_home_now') }))
  const who = new Set<string>()
  for (const c of cols) if (has(c.g)) for (const p of c.g.points) { const k = d.perDisk ? keyOf(p.labels) : (p.labels?.nodename || p.labels?.node || ''); if (k) who.add(k) }
  for (const c of cols) if (!has(c.g)) miss(c.g)
  const rows: Cell[][] = [...who].sort().map(k => [
    { text: k },
    ...cols.map((c): Cell => {
      if (!has(c.g)) return missCell((c.g as { kind: ReadMiss }).kind, reasonOf(c.g))
      const p = c.g.points.find(x => (d.perDisk ? keyOf(x.labels) : (x.labels?.nodename || x.labels?.node || '')) === k)
      if (!p) return muted('–', `${c.id}: no series for ${k}`)
      const test = overTarget(c.g.m), bad = test?.(p.value) ?? false
      if (test) held++
      if (bad) over.push({ who: k, what: c.head, value: formatReading(p.value, c.g.m.unit), rid: c.id, n: p.value })
      return { text: valueText(c.g.m, p), title: `${c.id}${c.g.m.target ? ` · target ${c.g.m.target}` : ''}`, ...(bad ? { tone: 'down' as const } : {}) }
    }),
  ])
  // The cluster-wide rows: the reading's value, or its points named, and its stated target.
  const wideRows: Cell[][] = wide.map(w => {
    const g = got(src, w.id, w.id === 'compute_nodes_without_home_now' || w.id === 'compute_cpu_throttled_top' || w.id === 'compute_pain_minutes')
    if (!has(g)) { miss(g); return [{ text: w.head, title: w.id }, missCell((g as { kind: ReadMiss }).kind, reasonOf(g)), muted('–')] }
    const test = overTarget(g.m)
    const text = g.points.length === 0 ? 'none'
      : g.points.length === 1 && !pointName(g.points[0]!) ? formatReading(g.points[0]!.value, g.m.unit)
      : g.points.map(p => `${pointName(p)} ${formatReading(p.value, g.m.unit)}`).join(', ')
    if (test) held += g.points.length
    for (const p of g.points) if (test?.(p.value)) over.push({ who: pointName(p) || 'cluster', what: w.head, value: formatReading(p.value, g.m.unit), rid: w.id, n: p.value })
    // Pain minutes: only DiskFlush, Replication and ProdThrottle have the target 0 (the reading's own target).
    if (w.id === 'compute_pain_minutes') for (const p of g.points) if (p.value > 0 && /DiskFlush|Replication|ProdThrottle/.test(p.labels?.alertname ?? '')) over.push({ who: p.labels!.alertname!, what: 'Pain line fired', value: formatReading(p.value, g.m.unit) + ' min', rid: w.id, n: p.value })
    return [{ text: w.head, title: w.id }, { text, title: w.id }, muted(g.m.target ?? '–')]
  })
  return { rows, wideRows, over, held, missing, unread }
}

/** A value with its unit: the shared formatter writes no unit for degrees and watts. */
const withUnit = (v: number, unit: string | undefined) => (unit === '°C' || unit === 'W' ? `${Math.round(v)} ${unit}` : formatReading(v, unit))

/** The mean of a reading's points in its unit (or its least or most, with whose it is), or its three-way missing word. */
function meanText(src: Read<TelemetryOverviewResponse>, rid: string, low?: boolean): string {
  const g = got(src, rid)
  if (!has(g)) return missOf(g)
  if (low != null) { const e = extreme(g, low); return e ? `${e.who} ${withUnit(e.value, g.m.unit)}` : 'not measured' }
  return withUnit(sum(g) / Math.max(1, g.points.length), g.m.unit)
}

/** The fullest machine: the one that used the highest share of its CPU or its memory at its 7-day peak. Null until both
 *  shares are read: one alone could name the wrong machine. */
function fullestText(src: Read<TelemetryOverviewResponse>): string | null {
  const ends = [['CPU', 'compute_cpu_peak_share'], ['memory', 'compute_memory_peak_share']].map(([what, rid]) => {
    const g = got(src, rid!), e = has(g) ? extreme(g, false) : null
    return e ? { ...e, what: what! } : null
  })
  const [a, b] = ends
  if (!a || !b) return null
  const top = b.value > a.value ? b : a
  return `${top.who} is the fullest: ${formatReading(top.value, 'ratio')} of its ${top.what} in use at its 7-day peak`
}

/** Whether the 4090 is on now, and how busy; off needs no second reading (its busy share has no value then). */
function gpuNow(src: Read<TelemetryOverviewResponse>): { on: boolean; busy: string } | null {
  const g = got(src, 'compute_gpu_on_now')
  if (!has(g)) return null
  return { on: sum(g) > 0, busy: meanText(src, 'compute_gpu_busy_now') }
}
/** The share stands before "busy": the hourly check reads "busy n%" as the 7-day average. */
const gpuNowText = (n: ReturnType<typeof gpuNow>) => (!n ? 'not measured' : n.on ? `on, ${n.busy} busy` : 'off')

/** Each detail card's number: what the block is about, from its readings, and the overs as exceptions, one per reading
 *  (its count and its worst). The sentence under the number says what the exceptions do not. */
function detailCard(id: DetailId, src: Read<TelemetryOverviewResponse>, over: Over[], missing: string[], unread: number, nodes: number): Pick<CardSummary, 'main' | 'say' | 'state' | 'exceptions' | 'notMeasured' | 'zero' | 'side' | 'names'> {
  const href = `#brief?b=${id}&line=${COMPUTE_LINE}`
  const groups = groupOvers(over)
  // Every reading over, not the first three: the rows add up to the values the number leaves out.
  const exceptions: CardException[] = groups.map(g => overException(g, href))
  const state = over.length ? 'watch' as const : 'clear' as const
  const nm = missing.length ? { notMeasured: missing } : {}
  const pick = (rid: string, low: boolean) => { const g = got(src, rid); const e = has(g) ? extreme(g, low) : null; return e && has(g) ? { ...e, unit: g.m.unit } : null }
  if (id === 'compute-pressure') {
    const s = groups.length === 1 ? '' : 's'
    return { main: { value: String(over.length), unit: 'over a stated target', tone: over.length ? 'idle' : 'done' }, say: `${over.length ? `${groups.length} reading${s} over target · pressure has no agreed threshold` : 'no node over a target its readings state'}${unread ? ` · ${unread} not read` : ''}`, state, exceptions, ...nm, zero: over.length === 0 && unread === 0 }
  }
  if (id === 'compute-room') {
    const cpu = pick('compute_cpu_headroom_cores', true)
    return { main: cpu ? { value: formatReading(cpu.value, cpu.unit), unit: `CPU headroom vs 7-day peak, least · ${cpu.who}` } : { value: '–', unit: 'CPU headroom not measured' }, say: `${fullestText(src) ?? 'the fullest machine is not measured'} · memory free now, least ${meanText(src, 'compute_memory_free_gib_now', true)} · memory headroom vs 7-day peak, least ${meanText(src, 'compute_memory_headroom_gib', true)} · root fastest ${meanText(src, 'compute_root_disk_growth_gb_per_day', false)}`, state: cpu ? state : 'unmeasured', exceptions, ...nm }
  }
  if (id === 'compute-disks') {
    const w = pick('compute_disk_write_ms_p99', false)
    return { main: w ? { value: formatReading(w.value, w.unit), unit: `worst disk write p99 · ${w.who}` } : { value: '–', unit: 'disk write p99 not measured' }, say: `${nodes} disk${nodes === 1 ? '' : 's'} · typical write, slowest ${meanText(src, 'compute_disk_write_ms_p50', false)}`, state: w ? state : 'unmeasured', exceptions, ...nm }
  }
  if (id === 'compute-homes') {
    const g = got(src, 'compute_guests_on_protected_now')
    const n = has(g) ? sum(g) : null
    const homeless = got(src, 'compute_nodes_without_home_now', true)
    const pm = got(src, 'compute_pain_minutes', true)
    const fired = has(pm) ? pm.points.filter(p => p.value > 0).map(p => `${(p.labels?.alertname ?? '?').replace(/^ComputePain/, '')} ${Math.round(p.value)} min`) : null
    const say = fired == null ? `pain minutes ${missOf(pm)}` : fired.length ? `pain minutes in 7 d: ${fired.join(', ')}` : 'no pain line fired in 7 d'
    const homed = got(src, 'compute_node_home_now')
    const names = { ...(has(homed) ? { homed: homed.points.map(p => who(p.labels)) } : {}), ...(has(homeless) ? { homeless: homeless.points.map(p => who(p.labels)) } : {}) }
    const lost = has(homeless) ? homeless.points.map(p => ({ key: 'waiting' as const, text: `${who(p.labels)} has no home reading`, aside: 'off, or not registered', href })) : []
    return { main: n == null ? { value: '–', unit: 'CI guests on database homes not measured' } : { value: String(Math.round(n)), unit: 'CI guests on the database homes now' }, say, state: n == null ? 'unmeasured' : lost.length ? 'watch' : state, exceptions: [...exceptions, ...lost].slice(0, 3), names, ...nm }
  }
  const h = got(src, 'compute_gpu_hours_on')
  const off = has(h) && sum(h) === 0
  const n = gpuNow(src)
  const main = !n ? { value: '–', unit: '4090 now: not measured' } : n.on ? { value: 'On', unit: `4090 now, ${n.busy} busy` } : { value: 'Off', unit: '4090 now' }
  const week = has(h) ? `${sum(h).toFixed(1)} h on in 7 d` : `hours on ${missOf(h)}`
  return { main, say: off ? `${week}` : `${week} · while on: busy ${meanText(src, 'compute_gpu_utilization_avg')} · VRAM p95 ${meanText(src, 'compute_gpu_memory_used_p95')} · ${meanText(src, 'compute_gpu_power_avg')} · hottest ${meanText(src, 'compute_gpu_temperature_max')}`, state: n || has(h) ? state : 'unmeasured', exceptions, ...nm }
}

/** The compute blocks (Brief spec 3b). */
export const COMPUTE = blockModule({ ids: COMPUTE_BLOCKS, readings: COMPUTE_READINGS, build: computeBlock, card: true })
