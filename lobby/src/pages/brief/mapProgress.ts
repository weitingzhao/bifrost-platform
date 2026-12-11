import type { CardGauge } from './cards/cardTypes'

/** One kept day of the map's own scores (GET /api/v1/catalog/status, part progress; the map line's e857322d9). */
export type ProgressKey = 'domains_good' | 'on_map' | 'reviewed' | 'domain_tests' | 'classes_match' | 'mcp_tools' | 'inventory'
export type ProgressDay = { date: string } & Partial<Record<ProgressKey, { good: number; of: number } | null>>

/** What a share was before it last changed: the newest kept day that differs from now; null when none does.
 *  sameRuler: a day that counted over another number is another ruler and is passed over (the domains' tests, whose
 *  number moves only when a test is added), so a new test never reads as better or worse. */
export function wasOf(days: readonly ProgressDay[] | undefined, key: ProgressKey, now: { good: number; of: number }, sameRuler = false): CardGauge['was'] {
  for (const d of [...(days ?? [])].sort((a, b) => b.date.localeCompare(a.date))) {
    const x = d[key]
    if (!x || !x.of || (x.good === now.good && x.of === now.of) || (sameRuler && x.of !== now.of)) continue
    return { good: x.good, of: x.of, since: d.date.slice(5) }
  }
  return null
}
