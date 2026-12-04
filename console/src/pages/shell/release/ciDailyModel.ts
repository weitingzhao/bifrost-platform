/**
 * Work → Report, the daily part: the evaluation readout's day series (GET /api/v1/readings/evaluation?series=day),
 * one reading per name and labels per closed day in America/Chicago, from the event ledger. Nothing is computed here:
 * a day shows the platform's value, the day before is the series' previous point, and a missing point stays missing.
 */
/** Seven days: the readout answers series=day for 7 in time on STG (2026-12-04); 14 still runs past its timeout. */
export const DAILY_DAYS = 7
export const DAILY_READINGS = [
  'ci_success_ratio', 'ci_run_p50_seconds', 'ci_failures',
  'land_run_p50_seconds', 'land_outcomes', 'main_to_prod_p50_seconds', 'prod_deploys',
] as const

export type DayReading = {
  name: string
  labels?: Record<string, string>
  value: number | null
  unit?: string
  status?: string
  note?: string
  window?: { from: string; to: string; days: number; zone?: string }
}
export type DaySeries = { readings: DayReading[]; window?: { from: string; to: string; days: number; zone?: string }; definition_version?: number | string }

/** The day a reading belongs to, YYYY-MM-DD in Chicago (a closed day's window starts at its local midnight). */
export function dayOf(r: DayReading): string {
  const from = r.window?.from
  if (!from) return ''
  return new Intl.DateTimeFormat('en-CA', { timeZone: r.window?.zone ?? 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(from))
}

/** Every day the series covers, oldest first. */
export function daysOf(s: DaySeries | undefined): string[] {
  return [...new Set((s?.readings ?? []).map(dayOf).filter(Boolean))].sort()
}

export type Point = { day: string; value: number | null; status?: string }
export type Line = { key: string; labels: Record<string, string>; points: Point[] }

/** One line per labels of a name, a point for every day (null where the platform gave none that day). */
export function linesOf(s: DaySeries | undefined, name: string, days: readonly string[]): Line[] {
  const by = new Map<string, { labels: Record<string, string>; at: Map<string, DayReading> }>()
  for (const r of s?.readings ?? []) {
    if (r.name !== name) continue
    const labels = r.labels ?? {}
    // A day with no record carries no labels; it is the line's gap, not a line of its own.
    if (Object.keys(labels).length === 0 && r.value == null) continue
    const key = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('&')
    const e = by.get(key) ?? { labels, at: new Map() }
    e.at.set(dayOf(r), r)
    by.set(key, e)
  }
  return [...by.entries()].map(([key, e]) => ({
    key,
    labels: e.labels,
    points: days.map(day => { const r = e.at.get(day); return { day, value: r?.value ?? null, status: r?.status } }),
  }))
}

export const at = (l: Line | undefined, day: string): Point | undefined => l?.points.find(p => p.day === day)

/** The point the day before `day` in the same line, when the series has that day. */
export function dayBefore(l: Line | undefined, day: string): Point | undefined {
  if (!l) return undefined
  const i = l.points.findIndex(p => p.day === day)
  return i > 0 ? l.points[i - 1] : undefined
}

/** A value as the readout means it: ratio as a percent, seconds as m:ss or h:mm, counts as they are. */
export function valueText(v: number | null | undefined, unit: string | undefined, status?: string): string {
  if (v == null) return status === 'too_few' ? 'too few' : '—'
  if (unit === 'ratio') return `${Math.round(v * 1000) / 10}%`
  if (unit === 'seconds') {
    const s = Math.round(v)
    if (s < 60) return `${s}s`
    if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
    return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`
  }
  return String(Math.round(v * 100) / 100)
}

/** The unit a name's readings carry, from any of its readings. */
export const unitOf = (s: DaySeries | undefined, name: string): string | undefined => (s?.readings ?? []).find(r => r.name === name && r.unit)?.unit

/** A day as a reader says it: Wed Dec 2. */
export function dayLabel(day: string): string {
  if (!day) return ''
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
}

/** The day's failed CI runs by task, most first, each beside the day before. */
export function failuresOn(s: DaySeries | undefined, days: readonly string[], day: string): { task: string; pipeline: string; value: number; before: number | null }[] {
  return linesOf(s, 'ci_failures', days)
    .map(l => ({ task: l.labels.failed_task ?? '?', pipeline: l.labels.pipeline ?? '?', value: at(l, day)?.value ?? 0, before: dayBefore(l, day)?.value ?? null }))
    .filter(x => x.value > 0)
    .sort((a, b) => b.value - a.value || a.task.localeCompare(b.task))
}

export const short = (name: string) => name.replace(/^bifrost-ci-/, '').replace(/^bifrost-/, '')

/** A name with one reading a day whatever its labels (main_to_prod_p50_seconds; prod_deploys, whose labels count per repository). */
export function oneLine(s: DaySeries | undefined, name: string, days: readonly string[]): Line {
  const at = new Map<string, DayReading>()
  for (const r of s?.readings ?? []) if (r.name === name) at.set(dayOf(r), r)
  return { key: name, labels: {}, points: days.map(day => { const r = at.get(day); return { day, value: r?.value ?? null, status: r?.status } }) }
}
