import type { ReadDef } from '../briefReadList'

/*
 * What the hourly check of the widgets against their sources (sourceCheck.ts) last answered, as the platform keeps it.
 * An answer more than two hours old is none: the widget reads Not checked, as it does when the check could not tell.
 */

export const CHECKS_PATH = '/api/v1/agentrt/brief/checks'
export const CHECKS_HOLD_MS = 2 * 3_600_000

/** Whether a widget shows what its source gives, when that was looked at, and the numbers compared. */
export type Agreement = { yes: boolean; at: number; say: string }
/** One widget's answer in a report; agrees null: not checked, say why. */
/** good of of: the share of its goal the widget shows, when it has one. */
export type CheckRow = { id: string; agrees: boolean | null; say: string; good?: number; of?: number }
/** days: the shares of each day's last report, by widget, the oldest day first (the platform writes them). */
export type CheckReport = { checked_at: string; widgets: CheckRow[]; days?: { date: string; shares: Record<string, [number, number]> }[] }

export function reportOf(body: unknown): CheckReport {
  const b = (body ?? {}) as Partial<CheckReport>
  if (!Array.isArray(b.widgets)) throw new Error('widget checks: unexpected answer')
  return { checked_at: b.checked_at ?? '', widgets: b.widgets.filter(w => typeof w?.id === 'string'), ...(Array.isArray(b.days) ? { days: b.days } : {}) }
}
export const CHECKS_READ: ReadDef<CheckReport> = { label: 'widget checks', path: CHECKS_PATH, parse: reportOf }

/** The answers of a report that still hold. */
export function agreementsOf(r: CheckReport | undefined, now: number): ReadonlyMap<string, Agreement> {
  const at = Date.parse(r?.checked_at ?? '')
  if (!r || Number.isNaN(at) || now - at > CHECKS_HOLD_MS) return new Map()
  return new Map(r.widgets.flatMap(w => (typeof w.agrees === 'boolean' ? [[w.id, { yes: w.agrees, at, say: w.say ?? '' }] as const] : [])))
}

const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' })
/** The share each widget showed on the last day before today that has a report. */
export function earlierOf(r: CheckReport | undefined, now: number): ReadonlyMap<string, Earlier> {
  const today = DAY.format(now), day = [...(r?.days ?? [])].filter(d => d.date < today).sort((a, b) => b.date.localeCompare(a.date))[0]
  return new Map(Object.entries(day?.shares ?? {}).map(([id, [good, of]]) => [id, { good, of, since: day!.date.slice(5) }]))
}
export type Earlier = { good: number; of: number; since: string }
