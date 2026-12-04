/*
 * The release line's report (ISSUE-113): CI, landing and delivery on one page, every number the platform's own —
 * the evaluation readout (GET /api/v1/readings/evaluation, 7 days against the 7 before) and what each environment
 * runs (GET /api/v1/delivery/released). Nothing here is computed beyond picking rows and formatting; a reading the
 * readout marks unmeasured or too few shows its own note.
 */
import type { QueueRepo, Queued } from './releaseReportReads'

export const REPORT_READINGS = [
  'ci_success_ratio', 'ci_run_p50_seconds', 'ci_failures', 'ci_queue_p50_seconds', 'wall_blocks',
  'land_run_p50_seconds', 'land_outcomes', 'land_reruns',
  'delivery_success_ratio', 'prod_deploys', 'main_to_prod_p50_seconds', 'post_release_fixes', 'line_rollbacks',
] as const
export const REPORT_DAYS = 7

export type Reading = { name: string; labels?: Record<string, string>; value: number | null; unit?: string; status?: string; previous?: number | null; note?: string }
export type Window = { from: string; to: string; days: number; zone?: string }
export type Readout = { readings: Reading[]; window?: Window; previous_window?: Window; definition_version?: number | string }

export const rowsOf = (r: Readout | undefined, name: string): Reading[] => (r?.readings ?? []).filter(x => x.name === name)
export const one = (r: Readout | undefined, name: string): Reading | undefined => rowsOf(r, name)[0]

/** A reading's value as the page shows it, by the unit the readout gives; no value says why. */
export function shown(x: Pick<Reading, 'value' | 'unit' | 'status' | 'note'> | undefined): string {
  if (!x) return 'not measured'
  if (x.value == null) return x.status === 'too_few' ? 'too few samples' : x.note ? `not measured (${x.note.split(';')[0]})` : 'not measured'
  return byUnit(x.value, x.unit)
}
export function byUnit(v: number, unit?: string): string {
  if (unit === 'ratio') return `${Math.round(v * 1000) / 10}%`
  if (unit === 'seconds') return v >= 2 * 86400 ? `${Math.round(v / 86400)} d` : v >= 2 * 3600 ? `${Math.round(v / 3600)} h` : v >= 120 ? `${Math.round(v / 60)} min` : `${Math.round(v)} s`
  return String(Math.round(v * 10) / 10)
}
/** The previous window's value beside this one, when the readout gives it. */
export const before = (x: Pick<Reading, 'previous' | 'unit'> | undefined): string | null =>
  x?.previous == null ? null : byUnit(x.previous, x.unit)

/** Sum of a count reading's rows grouped by one label (land outcomes, walls by wall). */
export function sumBy(rows: readonly Reading[], label: string): [string, number][] {
  const m = new Map<string, number>()
  for (const r of rows) if (r.value != null) m.set(r.labels?.[label] ?? '?', (m.get(r.labels?.[label] ?? '?') ?? 0) + r.value)
  return [...m].sort((a, b) => b[1] - a[1])
}

/** One row per CI pipeline: its success ratio, median run and failures by task, from the readout's pipeline label. */
export function ciPipelines(r: Readout | undefined): { pipeline: string; success?: Reading; p50?: Reading; failures: [string, number][] }[] {
  const names = new Set([...rowsOf(r, 'ci_success_ratio'), ...rowsOf(r, 'ci_run_p50_seconds')].map(x => x.labels?.pipeline ?? '?'))
  return [...names].sort().map(pipeline => ({
    pipeline,
    success: rowsOf(r, 'ci_success_ratio').find(x => x.labels?.pipeline === pipeline),
    p50: rowsOf(r, 'ci_run_p50_seconds').find(x => x.labels?.pipeline === pipeline),
    failures: sumBy(rowsOf(r, 'ci_failures').filter(x => x.labels?.pipeline === pipeline), 'failed_task'),
  }))
}

/** The readings the readout could not give, with its own reason. */
export const unmeasured = (r: Readout | undefined): Reading[] =>
  (r?.readings ?? []).filter(x => x.value == null && (x.status === 'unmeasured' || x.status === 'too_few'))

/** The ready queue as the report shows it: the repositories not read (each with its reason), and the waiting branches. */
export type QueueView = {
  unread: { repo: string; reason: string }[]
  waiting: { repo: string; x: Queued }[]
  /** Refused, CI red or idle, nothing under way: they wait for a new push, not for a landing. */
  stopped: { repo: string; x: Queued }[]
  /** Branches whose head main is known not to have; the rest of waiting are unknown (main was not read for them). */
  notOnMain: number
  mainUnread: number
  byState: [string, number][]
}

// A branch's reason names this when whether main has its head was not read (deliveryview.FoldReadyBranch).
const MAIN_UNREAD = 'whether main has the change was not read'

export function queueView(repos: readonly QueueRepo[]): QueueView {
  const unread = repos.filter(q => q.reason).map(q => ({ repo: q.repo, reason: q.reason as string }))
  // Newest pushed first.
  const waiting = repos.flatMap(q => q.waiting.map(x => ({ repo: q.repo, x }))).sort((a, b) => (b.x.pushed_at ?? '').localeCompare(a.x.pushed_at ?? ''))
  const mainUnread = waiting.filter(w => (w.x.reason ?? '').includes(MAIN_UNREAD)).length
  const counts = waiting.reduce((m, a) => m.set(a.x.state, (m.get(a.x.state) ?? 0) + 1), new Map<string, number>())
  // Refused, CI red, or idle past 4 h with nothing under way: only a new push moves them, so they are not waiting (STG 4b846d3a5, 29042cf37).
  const stopped = repos.flatMap(q => (q.stopped ?? []).map(x => ({ repo: q.repo, x }))).sort((a, b) => (b.x.pushed_at ?? '').localeCompare(a.x.pushed_at ?? ''))
  return { unread, waiting, stopped, notOnMain: waiting.length - mainUnread, mainUnread, byState: [...counts] }
}

/** The queue's headline: known not on main apart from not known, by state. */
export function queueHeadline(v: QueueView): string {
  const parts = [v.notOnMain ? `${v.notOnMain} not on main` : '', v.mainUnread ? `${v.mainUnread} not known whether on main` : ''].filter(Boolean)
  return `${parts.join(' · ')}: ${v.byState.map(([k, n]) => `${k} ${n}`).join(' · ')}`
}

