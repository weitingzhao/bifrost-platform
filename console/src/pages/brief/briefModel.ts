import type { BlockId, BriefSpec } from './briefSpec'

/*
 * The brief's blocks, built from what the system answered. Every number is a reading's own value or a count of a
 * list the platform served; the page adds nothing up that it could get wrong except plain sums of one reading's rows
 * and counts of distinct names, and says which. A read that failed is that block's reason; a reading the readout has
 * no value for says "not measured" (LAW-8).
 */

export type Reading = {
  name: string
  labels?: Record<string, string>
  value: number | null
  unit?: string
  status?: string
  samples?: number
  note?: string
  prev?: number | null
  prev_status?: string
  delta?: number | null
  definition?: { code?: string; version?: string }
}
export type Window = { from: string; to: string; days: number; zone?: string }
export type Evaluation = { window?: Window; previous_window?: Window; readings?: Reading[] }
export type HookSets = { hosts?: { host: string; vendor: string; hooks?: string[] | null; skills?: string[] | null; stale?: boolean }[] }

/** One source's answer, or why there is none. */
export type Read<T> = { ok: true; data: T } | { ok: false; reason: string }

export type BriefSources = {
  evaluation: Read<Evaluation>
  /** The services' readings over this window and the one before together (days × 2, no compare): the window
   *  before is that less this window, exact for these counts. Absent when the span is past the readout's 31 days. */
  servicesTwoWindows?: Read<Evaluation>
  mcpTools?: Read<{ tools: unknown[]; implemented_count: number }>
  actions?: Read<unknown[]>
  hooks?: Read<HookSets>
}

export type Cell = { text: string; title?: string; tone?: 'up' | 'down' | 'muted' }
export type Block = {
  id: BlockId
  title: string
  columns: string[]
  rows: Cell[][]
  /** Why the block has no rows, when it has none. */
  empty?: string
  /** Where the numbers come from, one short line. */
  source: string
  /** Why a cell says not measured or too few, one line each, so a phone (no hover) sees it too. */
  notes?: string[]
}

export const NOT_MEASURED = 'not measured'

export const READINGS_FOR: Record<BlockId, string[]> = {
  services: ['mcp_tool_calls', 'agent_actions', 'skill_calls', 'guard_blocks'],
  'ci-runs': ['ci_success_ratio'],
  'ci-duration': ['ci_run_p50_seconds'],
  'ci-queue': ['ci_queue_p50_seconds'],
  'ci-failures': ['ci_failures'],
}

/** The reading names a recipe needs, in one read. */
export function readingNames(blocks: readonly BlockId[]): string[] {
  const out: string[] = []
  for (const b of blocks) for (const n of READINGS_FOR[b]) if (!out.includes(n)) out.push(n)
  return out
}

export function secondsText(s: number): string {
  const v = Math.round(Math.abs(s))
  const m = Math.floor(v / 60)
  const r = v % 60
  return m === 0 ? `${r}s` : r === 0 ? `${m}m` : `${m}m ${r}s`
}

const pct = (r: number) => `${(Math.round(r * 1000) / 10).toFixed(1)}%`

/** The reading's own value as text; null value says why (not measured, too few). */
export function valueText(r: Reading | undefined): Cell {
  if (!r) return { text: NOT_MEASURED, tone: 'muted' }
  if (r.value == null) {
    if (r.status === 'too_few') return { text: `too few (${r.samples ?? 0})`, tone: 'muted', title: r.note }
    return { text: NOT_MEASURED, tone: 'muted', title: r.note }
  }
  if (r.unit === 'seconds') return { text: secondsText(r.value) }
  if (r.unit === 'ratio') return { text: pct(r.value) }
  return { text: String(Math.round(r.value)) }
}

/** The window before, as the readout set it beside the reading (compare=1). */
export function prevText(r: Reading | undefined): Cell {
  if (!r || r.prev_status === 'absent' || r.prev_status === undefined) return { text: '–', tone: 'muted', title: 'no row in the window before' }
  if (r.prev == null) return { text: r.prev_status === 'too_few' ? 'too few' : NOT_MEASURED, tone: 'muted' }
  return valueText({ ...r, value: r.prev, status: 'ok' })
}

/** The change from the window before; for times and failures up is worse, for success up is better. */
export function deltaText(r: Reading | undefined, worseWhenUp: boolean): Cell {
  if (!r || r.delta == null || r.value == null) return { text: '–', tone: 'muted' }
  const d = r.delta
  if (d === 0) return { text: 'same', tone: 'muted' }
  const sign = d > 0 ? '+' : '−'
  const text = r.unit === 'seconds' ? `${sign}${secondsText(d)}` : r.unit === 'ratio' ? `${sign}${(Math.round(Math.abs(d) * 1000) / 10).toFixed(1)}` : `${sign}${Math.abs(Math.round(d))}`
  return { text, tone: (d > 0) === worseWhenUp ? 'down' : 'up', ...(r.unit === 'ratio' ? { title: 'percentage points' } : {}) }
}

/** A CI pipeline's or run's short name: bifrost-ci-platform and ci-platform are platform. */
export function shortPipeline(label: string | undefined): string {
  return (label ?? '').replace(/^bifrost-/, '').replace(/^ci-/, '') || '?'
}

const rowsOf = (ev: Evaluation, name: string) => (ev.readings ?? []).filter(r => r.name === name)

function inScope(label: string | undefined, spec: BriefSpec): boolean {
  return spec.pipeline == null || shortPipeline(label) === spec.pipeline
}

const sumOf = (rows: Reading[]): number | null => {
  const measured = rows.filter(r => r.value != null)
  return measured.length === 0 ? null : measured.reduce((s, r) => s + (r.value ?? 0), 0)
}

function usedCell(rows: Reading[], what: string): Cell {
  const total = sumOf(rows)
  if (total == null) return { text: NOT_MEASURED, tone: 'muted', title: rows[0]?.note }
  return { text: `${Math.round(total)} ${what}` }
}

/** The window before, from the two-window reading less this one; '–' when it is not read. */
function beforeCell(now: Reading[], both: Reading[] | null): Cell {
  const a = sumOf(now)
  const b = both ? sumOf(both) : null
  if (a == null || b == null) return { text: '–', tone: 'muted' }
  return { text: String(Math.max(0, Math.round(b - a))) }
}

function servicesBlock(src: BriefSources): Block {
  const ev = src.evaluation.ok ? src.evaluation.data : null
  const two = src.servicesTwoWindows?.ok ? src.servicesTwoWindows.data : null
  const failed = (r: Read<unknown> | undefined) => (r == null ? 'not read' : r.ok ? null : r.reason)
  const used = (name: string, what: string): Cell => (ev ? usedCell(rowsOf(ev, name), what) : { text: NOT_MEASURED, tone: 'muted', title: failed(src.evaluation) ?? undefined })
  const before = (name: string): Cell => beforeCell(ev ? rowsOf(ev, name) : [], two ? rowsOf(two, name) : null)
  const rows: Cell[][] = []
  // MCP tools: the platform server's catalog.
  if (src.mcpTools?.ok) rows.push([{ text: 'MCP tools' }, { text: String(src.mcpTools.data.tools.length), title: `${src.mcpTools.data.implemented_count} implemented` }, used('mcp_tool_calls', 'calls'), before('mcp_tool_calls')])
  else rows.push([{ text: 'MCP tools' }, { text: NOT_MEASURED, tone: 'muted', title: failed(src.mcpTools) ?? undefined }, used('mcp_tool_calls', 'calls'), before('mcp_tool_calls')])
  // Platform actions: the action catalog; records of actions asked for, whatever their outcome.
  if (src.actions?.ok) rows.push([{ text: 'Platform actions' }, { text: String(src.actions.data.length) }, used('agent_actions', 'records'), before('agent_actions')])
  else rows.push([{ text: 'Platform actions' }, { text: NOT_MEASURED, tone: 'muted', title: failed(src.actions) ?? undefined }, used('agent_actions', 'records'), before('agent_actions')])
  // Skills and hooks: distinct names the hosts' heartbeats reported (sets not stale).
  const sets = src.hooks?.ok ? (src.hooks.data.hosts ?? []).filter(h => !h.stale) : null
  const distinct = (pick: (h: NonNullable<HookSets['hosts']>[number]) => string[] | null | undefined): Cell => {
    if (sets == null) return { text: NOT_MEASURED, tone: 'muted', title: failed(src.hooks) ?? undefined }
    const reported = sets.filter(h => pick(h) != null)
    if (reported.length === 0) return { text: NOT_MEASURED, tone: 'muted', title: 'no host has reported them yet' }
    const names = new Set(reported.flatMap(h => pick(h) ?? []))
    return { text: String(names.size), title: `distinct names over ${reported.length} host and harness pair${reported.length === 1 ? '' : 's'}` }
  }
  rows.push([{ text: 'Skills' }, distinct(h => h.skills), used('skill_calls', 'runs'), before('skill_calls')])
  const blocks = ev ? sumOf(rowsOf(ev, 'guard_blocks')) : null
  rows.push([{ text: 'Hooks' }, distinct(h => h.hooks), blocks == null ? { text: NOT_MEASURED, tone: 'muted' } : { text: `${Math.round(blocks)} blocked`, title: 'runs are not counted; blocks by the boundary hook are' }, before('guard_blocks')])
  return { id: 'services', title: 'Services for agents', columns: ['Service', 'How many', 'Used', 'Before'], rows, source: 'catalogs: MCP tools, actions, host heartbeats · use: evaluation readings; before: two windows less this one' }
}

function ciBlock(id: Exclude<BlockId, 'services'>, ev: Evaluation, spec: BriefSpec): Block {
  const src = 'evaluation readings, the window before beside each'
  const none = (what: string) => (spec.pipeline ? 'no reading for this pipeline in the window' : what)
  if (id === 'ci-runs') {
    const rs = rowsOf(ev, 'ci_success_ratio').filter(r => inScope(r.labels?.pipeline, spec))
    return {
      id, title: 'CI runs and success', columns: ['Pipeline', 'Runs', 'Success', 'Before', 'Change'], source: src,
      rows: rs.map(r => [{ text: shortPipeline(r.labels?.pipeline) }, { text: String(r.samples ?? 0) }, valueText(r), prevText(r), deltaText(r, false)]),
      ...(rs.length ? {} : { empty: none('no CI run finished in the window') }),
    }
  }
  if (id === 'ci-duration') {
    const rs = rowsOf(ev, 'ci_run_p50_seconds').filter(r => inScope(r.labels?.pipeline, spec))
    return {
      id, title: 'CI run time (median)', columns: ['Pipeline', 'Median', 'Before', 'Change'], source: src,
      rows: rs.map(r => [{ text: shortPipeline(r.labels?.pipeline) }, valueText(r), prevText(r), deltaText(r, true)]),
      ...(rs.length ? {} : { empty: none('no CI run finished in the window') }),
    }
  }
  if (id === 'ci-queue') {
    const rs = rowsOf(ev, 'ci_queue_p50_seconds').filter(r => inScope(r.labels?.run_prefix, spec))
    return {
      id, title: 'CI queue before start (median)', columns: ['Runs', 'Median wait', 'Before', 'Change'], source: src,
      rows: rs.map(r => [{ text: shortPipeline(r.labels?.run_prefix) }, valueText(r), prevText(r), deltaText(r, true)]),
      ...(rs.length ? {} : { empty: none('no queue reading in the window') }),
    }
  }
  const rs = rowsOf(ev, 'ci_failures').filter(r => inScope(r.labels?.pipeline, spec)).sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
  return {
    id, title: 'Where CI fails', columns: ['Pipeline', 'Failed step', 'Runs', 'Before'], source: src,
    rows: rs.map(r => [{ text: shortPipeline(r.labels?.pipeline) }, { text: (r.labels?.failed_task ?? '?').replace(/^reason:/, '') }, valueText(r), prevText(r)]),
    ...(rs.length ? {} : { empty: none('no failed CI run in the window') }),
  }
}

/** The short name of the chosen pipeline as the readings name it, or null when no reading has it (never the address's text). */
export function knownPipeline(ev: Evaluation | undefined, pipeline: string | null): string | null {
  if (!ev || pipeline == null) return null
  for (const r of ev.readings ?? []) {
    for (const l of [r.labels?.pipeline, r.labels?.run_prefix]) if (l && shortPipeline(l) === pipeline) return shortPipeline(l)
  }
  return null
}

function withNotes(b: Block): Block {
  const notes: string[] = []
  for (const row of b.rows)
    for (const c of row)
      if (c.title && (c.text === NOT_MEASURED || c.text.startsWith('too few'))) {
        const line = `${row[0].text}: ${c.title}`
        if (!notes.includes(line)) notes.push(line)
      }
  return notes.length ? { ...b, notes } : b
}

/** The blocks a recipe asks for, in its order. A failed evaluation read empties the CI blocks with its reason. */
export function buildBlocks(spec: BriefSpec, src: BriefSources): Block[] {
  return spec.blocks.map(id => withNotes(buildBlock(id, spec, src)))
}

function buildBlock(id: BlockId, spec: BriefSpec, src: BriefSources): Block {
  if (id === 'services') return servicesBlock(src)
  if (!src.evaluation.ok) {
    const b = ciBlock(id, {}, spec)
    return { ...b, rows: [], empty: `readings not read: ${src.evaluation.reason}` }
  }
  return ciBlock(id, src.evaluation.data, spec)
}
