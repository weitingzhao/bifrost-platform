/*
 * What each check of the SDK's book read on earlier days (BRIEF-SPEC 5q, Progress): the daily scan's records, one a
 * day, the last seven (GET /api/v1/readings/evaluation?series=day). A card's earlier value is the first of those days
 * on which every check in its sum has a record: a sum that gained a check is not the same sum, so it has none. Days
 * before counts_from (sdk-checks.json) were counted another way and are not compared. The map's checks keep no days.
 */

import BOOK from '../../../sdk-checks.json'
import { blockSource } from './blockSource'
import type { BriefSources, Evaluation, Reading } from './briefCells'
import type { CardGauge } from './cards/cardTypes'
import { BOOK_CHECKS, type CheckRead, readCheck, totalOf } from './sdkBook'

const NAMES = BOOK_CHECKS.filter(c => c.from !== 'map').map(c => c.reading)
/** The engine's bus read takes 16 names (EVAL_NAMES_PER_READ; this module loads inside blockModules, which
 *  briefReadList imports, so it takes no value from there). */
const PARTS = Array.from({ length: Math.ceil(NAMES.length / 16) }, (_, i) => ({ series: 'day', days: '7', name: NAMES.slice(i * 16, (i + 1) * 16).join(',') }))
const pathOf = (p: Record<string, string>) => `/api/v1/readings/evaluation?${new URLSearchParams(p)}`

export const SDK_DAYS_SOURCE = blockSource<Reading[]>({
  name: 'sdk-days', label: 'each check by day', path: pathOf(PARTS[0]!), engine: { group: 'bus', name: 'evaluation', params: PARTS[0]! },
  run: get => Promise.all(PARTS.map(p => get('evaluation', p, pathOf(p)))),
  parse: body => {
    const parts = Array.isArray(body) ? (body as Evaluation[]) : []
    if (!parts.length || parts.some(p => !Array.isArray(p?.readings))) throw new Error('each check by day: the answer has no readings')
    return parts.flatMap(p => p.readings!)
  },
  for: ['sdk-layer-sources', 'sdk-layer-reads', 'sdk-layer-blocks', 'sdk-layer-assembly', 'sdk-layer-code', 'sdk-alignment'],
  page: { staleTime: 300_000, retry: false },
})

const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' })
const SAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
const COUNTS_FROM: string = BOOK.counts_from

/** What these checks' sum was on the first day kept; null when no earlier day has every one of them. */
export function wasOf(src: BriefSources, reads: readonly CheckRead[], from = COUNTS_FROM): NonNullable<CardGauge['was']> | null {
  const days = SDK_DAYS_SOURCE.of(src)
  const summed = reads.filter(r => r.n != null && r.of != null)
  if (!days.ok || !summed.length || summed.some(r => r.check.from === 'map')) return null
  const byDay = new Map<string, Reading[]>()
  for (const r of days.data) if (r.window?.from && r.value != null) byDay.set(r.window.from, [...(byDay.get(r.window.from) ?? []), r])
  const kept = [...byDay].filter(([d]) => DAY.format(new Date(d)) >= from).sort((a, b) => a[0].localeCompare(b[0]))
  // The last day is the number the card already shows.
  for (const [day, rows] of kept.slice(0, -1)) {
    const then = summed.map(r => readCheck(r.check, rows.filter(x => x.name === r.check.reading)))
    if (then.some(r => r.n == null || r.of == null)) continue
    const t = totalOf(then)
    return { good: t.keep, of: t.of, since: SAY.format(new Date(day)) }
  }
  return null
}
