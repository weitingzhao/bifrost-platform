import { type GoesBad, goesBadOf } from 'bifrost-sdk/agents'
import { ctDate } from '../ctDate'
import type { ReadDef } from '../briefReadList'

/*
 * What the hourly check of the widgets against their sources (sourceCheck.ts) last answered, as the Lobby keeps it.
 * An answer more than two hours old is none: the widget reads Not checked, as it does when the check could not tell.
 */

export const CHECKS_PATH = '/own/checks'
export const CHECKS_HOLD_MS = 2 * 3_600_000

/** Whether a widget shows what its source gives, when that was looked at, and the numbers compared. */
export type Agreement = { yes: boolean; at: number; say: string }
/** One widget's answer in a report; agrees null: not checked, say why. */
/** good of of: the share of its goal the widget shows, when it has one. */
export type CheckRow = { id: string; agrees: boolean | null; say: string; good?: number; of?: number }
/** days: the shares of each day's last report, by widget, the oldest day first (the Lobby writes them). */
/** goes_bad: whether each widget can go bad, worked out by the same run from what it read (goesBad.ts); why: why not this time. */
export type CheckReport = { checked_at: string; widgets: CheckRow[]; days?: { date: string; shares: Record<string, [number, number]> }[]; goes_bad?: { at: string; by: Record<string, boolean>; why?: string } | { why: string } }

export function reportOf(body: unknown): CheckReport {
  const b = (body ?? {}) as Partial<CheckReport>
  if (!Array.isArray(b.widgets)) throw new Error('widget checks: unexpected answer')
  return { checked_at: b.checked_at ?? '', widgets: b.widgets.filter(w => typeof w?.id === 'string'), ...(Array.isArray(b.days) ? { days: b.days } : {}), ...(b.goes_bad && typeof b.goes_bad === 'object' ? { goes_bad: b.goes_bad } : {}) }
}
export const CHECKS_READ: ReadDef<CheckReport> = { label: 'widget checks', path: CHECKS_PATH, parse: reportOf }

/** The answers of a report that still hold. */
export function agreementsOf(r: CheckReport | undefined, now: number): ReadonlyMap<string, Agreement> {
  const at = Date.parse(r?.checked_at ?? '')
  if (!r || Number.isNaN(at) || now - at > CHECKS_HOLD_MS) return new Map()
  return new Map(r.widgets.flatMap(w => (typeof w.agrees === 'boolean' ? [[w.id, { yes: w.agrees, at, say: w.say ?? '' }] as const] : [])))
}

/** Whether each widget can go bad, as the check last worked it out: the page counts it while it is young enough (trust.ts). */
export const goesBadIn = (r: CheckReport | undefined): GoesBad | undefined => (r?.goes_bad && 'by' in r.goes_bad ? goesBadOf(r.goes_bad) : undefined)

/** The share each widget showed on the last day before today that has a report. */
export function earlierOf(r: CheckReport | undefined, now: number): ReadonlyMap<string, Earlier> {
  const today = ctDate(now), day = [...(r?.days ?? [])].filter(d => d.date < today).sort((a, b) => b.date.localeCompare(a.date))[0]
  return new Map(Object.entries(day?.shares ?? {}).map(([id, [good, of]]) => [id, { good, of, since: day!.date.slice(5) }]))
}
export type Earlier = { good: number; of: number; since: string }
