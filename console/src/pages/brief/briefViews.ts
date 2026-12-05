import { type Block, type BriefSources, type Cell, type Evaluation, type Reading, NOT_MEASURED, muted, pct, rowsOf, valueText } from './briefCells'
import type { BlockId, BriefSpec } from './briefSpec'
import { shortPipeline, stepName } from './briefModel'

/*
 * The brief's other ways to draw a block (view=trend, view=share), the same for every block that can take them: a
 * block is a reading by name, one row per name. The numbers are the readings' own; a share is a row over the rows'
 * sum (a count only), a trend is the readout's per-day series (series=day) as it answered.
 */

/** The reading a block is drawn from in the other views, and the name of each row. */
type Source = {
  name: string; row: (r: Reading) => string; /** The first column's header when the rows are not the table's. */ head?: string
  /** The label pipeline= scopes the rows by, as the table does; blocks without one take no pipeline. */ scope?: (r: Reading) => string | undefined
}

const pipeline = (r: Reading) => (r.labels?.pipeline ?? '?').replace(/^bifrost-/, '').replace(/^ci-/, '')
const by = (label: string) => (r: Reading) => r.labels?.[label] ?? '?'
const pipelineLabel = (r: Reading) => r.labels?.pipeline
const runPrefixLabel = (r: Reading) => r.labels?.run_prefix

export const VIEW_SOURCE: Partial<Record<BlockId, Source>> = {
  'ci-runs': { name: 'ci_success_ratio', row: pipeline, scope: pipelineLabel },
  'ci-duration': { name: 'ci_run_p50_seconds', row: pipeline, scope: pipelineLabel },
  'ci-queue': { name: 'ci_queue_p50_seconds', row: r => (r.labels?.run_prefix ?? '?').replace(/^bifrost-/, '').replace(/^ci-/, ''), scope: runPrefixLabel },
  // stepName is called per row, never while modules load, so the import cycle with briefModel is harmless.
  'ci-failures': { name: 'ci_failures', row: r => `${pipeline(r)} · ${stepName(r.labels?.failed_task)}`, head: 'Where', scope: pipelineLabel },
  'services-tools': { name: 'mcp_tool_calls', row: by('tool') },
  'services-users': { name: 'mcp_tool_calls', row: by('harness') },
  'services-actions': { name: 'agent_actions_by_action', row: by('action') },
}

/** The reading names the trend view reads per day for these blocks. */
export function seriesNames(blocks: readonly BlockId[]): string[] {
  const out: string[] = []
  for (const b of blocks) {
    const n = VIEW_SOURCE[b]?.name
    if (n && !out.includes(n)) out.push(n)
  }
  return out
}

const SHARE_ROWS = 12
const CT_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })

function keep(b: Block, view: 'trend' | 'share', why: string): Block {
  return { ...b, noView: view, notes: [`view=${view}: ${why}; the table is shown.`, ...(b.notes ?? [])] }
}

function sumByRow(rs: Reading[], src: Source): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rs) if (r.value != null && r.labels) m.set(src.row(r), (m.get(src.row(r)) ?? 0) + r.value)
  return m
}

/**
 * A block's readings within the address's pipeline, as its table keeps them; a row without labels (the readout's
 * "nothing that day") stays, it dates the window.
 */
function scoped(rs: Reading[], src: Source, spec: BriefSpec): Reading[] {
  if (spec.pipeline == null || !src.scope) return rs
  return rs.filter(r => !r.labels || shortPipeline(src.scope!(r)) === spec.pipeline)
}

function shareView(b: Block, src: Source, ev: Evaluation, spec: BriefSpec): Block {
  const rs = scoped(rowsOf(ev, src.name), src, spec)
  if (rs.length > 0 && rs.every(r => r.unit !== 'count')) return keep(b, 'share', 'its rows are not counts, so they are not parts of one whole')
  const m = sumByRow(rs, src)
  const total = [...m.values()].reduce((a, v) => a + v, 0)
  if (total <= 0) return keep(b, 'share', rs.some(r => r.value != null) ? 'nothing was counted in the window' : `${NOT_MEASURED}: ${rs.find(r => r.note)?.note ?? 'no reading in the window'}`)
  const sorted = [...m].sort((x, y) => y[1] - x[1])
  // One row left over is shown as itself, not as "1 more" (STG walk 2026-12-04).
  const shown = sorted.length === SHARE_ROWS + 1 ? sorted : sorted.slice(0, SHARE_ROWS)
  const rest = sorted.slice(shown.length)
  const rows: Cell[][] = shown.map(([name, v]) => [{ text: name }, { text: pct(v / total), share: v / total }, { text: String(Math.round(v)) }])
  if (rest.length) {
    const v = rest.reduce((a, [, n]) => a + n, 0)
    rows.push([{ text: `${rest.length} more`, sub: rest.map(([n]) => n).join(', ') }, { text: pct(v / total), share: v / total }, { text: String(Math.round(v)) }])
  }
  return { ...b, columns: [src.head ?? b.columns[0], 'Share', 'Count'], rows, lead: undefined, notes: [`Share: each row's part of ${Math.round(total)} (${src.name}) in the window.`] }
}

function trendView(b: Block, src: Source, series: BriefSources['series'], spec: BriefSpec): Block {
  if (!series) return keep(b, 'trend', `per day ${NOT_MEASURED}: the per-day readings were not read`)
  if (!series.ok) return keep(b, 'trend', `per day ${NOT_MEASURED}: ${series.reason}`)
  const rs = scoped(rowsOf(series.data, src.name), src, spec)
  const days = [...new Set(rs.map(r => r.window?.from).filter((d): d is string => !!d))].sort()
  // The per-day series reads the event ledger only: a reading kept elsewhere (Prometheus) answers unmeasured every day,
  // whatever its own note says, so the block says that first (STG 2026-12-04: ci_queue_p50_seconds, "Prometheus is not
  // reachable from this platform" on every day).
  if (days.length === 0 || !rs.some(r => r.value != null))
    return keep(b, 'trend', `per day ${NOT_MEASURED}: the per-day series reads the event ledger only, and this reading is not in it`)
  const at = new Map(days.map((d, i) => [d, i]))
  const byRow = new Map<string, (Reading | undefined)[]>()
  for (const r of rs) {
    const i = r.window?.from ? at.get(r.window.from) : undefined
    // A row without labels is the readout's "nothing that day", not a name of its own.
    if (i == null || !r.labels) continue
    const name = src.row(r)
    const line = byRow.get(name) ?? Array<Reading | undefined>(days.length).fill(undefined)
    line[i] = r
    byRow.set(name, line)
  }
  // Counts (failures a day) share one scale and are read on the window's last day: per-row scales drew one failure as
  // tall as 38, and "the latest day with a value" showed Dec 1's one failure as if it were yesterday's (STG walk
  // 2026-12-04). Ratios and times keep each row's own scale and its latest value, dated when it is not the last day.
  const counts = rs.some(r => r.unit === 'count')
  const last = days.length - 1
  const first = CT_DAY.format(new Date(days[0]))
  const end = CT_DAY.format(new Date(days[last]))
  const lines = [...byRow].filter(([, line]) => line.some(r => r?.value != null || r?.status === 'too_few'))
  const total = (line: (Reading | undefined)[]) => line.reduce((a, r) => a + (r?.status === 'too_few' ? 0 : r?.value ?? 0), 0)
  if (counts) lines.sort((x, y) => total(y[1]) - total(x[1]))
  const least = rs.find(r => r.status === 'too_few' && r.min_samples != null)?.min_samples
  const gaps = least != null
    ? `– is a day with no record; few is a day with too few to judge (under ${least})`
    : 'a gap (–) is a day with no record'
  const top = counts ? Math.max(0, ...lines.flatMap(([, line]) => line.map(r => (r?.status === 'too_few' ? 0 : r?.value ?? 0)))) : undefined
  const rows: Cell[][] = lines.map(([name, line]) => {
    // A day the readout judged too few (a row, too_few) is not a day with no record (no row): drawn and written apart
    // (UI chief of staff, 2026-12-04: Nov 27–29 read as missing records; they were days with almost no runs). Its value,
    // when the readout sends one, is not a reading: drawn hollow, never as a 0 bar (2026-12-05, ci-queue trend).
    const few = line.map(r => r?.status === 'too_few')
    const values = line.map((r, i) => (few[i] ? null : r?.value ?? null))
    const bars: Cell = { text: line.map((r, i) => (few[i] ? 'few' : r?.value == null ? '–' : valueText(r).text)).join(' '), bars: values, title: `${first} to ${end}, oldest first`, ...(top != null ? { barsTop: top } : {}), ...(few.some(Boolean) ? { barsFew: few } : {}) }
    if (counts) {
      const r = line[last]
      return [{ text: name }, bars, few[last] ? muted('too few', r?.note ?? `too few to judge on ${end}`) : r?.value != null ? valueText(r) : muted('–', `none recorded on ${end}`)]
    }
    const i = values.map(v => v != null).lastIndexOf(true)
    if (i < 0) return [{ text: name }, bars, muted('too few', `every day with a reading was too few to judge`)]
    const r = line[i]!
    return [{ text: name }, bars, i === last ? valueText(r) : { ...valueText(r), sub: CT_DAY.format(new Date(days[i])) }]
  })
  return {
    ...b, columns: [src.head ?? b.columns[0], 'By day', counts ? end : 'Last'], rows, lead: undefined, axis: `${first} – ${end}`,
    notes: [counts
      ? `By day: ${first} to ${end} (Chicago), oldest first, one scale for the whole block; ${gaps}. ${end}: the window's last day. Rows: the most in the window first.`
      : `By day: ${first} to ${end} (Chicago), oldest first, each row on its own scale; ${gaps}. Last: the latest day that has one, dated when it is not ${end}.`],
  }
}

/** The block drawn as the address asks; a block that cannot be keeps its table and says why. */
export function drawn(b: Block, spec: BriefSpec, src: BriefSources): Block {
  if (spec.view === 'table' || b.rows.length === 0) return b
  const s = VIEW_SOURCE[b.id]
  if (!s) return keep(b, spec.view, `this block is not one reading by name, so it has no ${spec.view} view`)
  if (spec.view === 'share') return src.evaluation.ok ? shareView(b, s, src.evaluation.data, spec) : b
  return trendView(b, s, src.series, spec)
}
