import { describe, expect, it } from 'vitest'
import type { BriefSources, Reading } from '../briefCells'
import { checkOf, readCheck } from '../sdkBook'
import { SDK_DAYS_SOURCE, wasOf } from '../sdkDays'

/* Progress (BRIEF-SPEC 5q): the first kept day on which the same sum was counted; the last day is now, not before. */

const A = 'law_scan_ui_routes_no_block', B = 'law_scan_ui_readings_no_block'
const row = (name: string, day: string, n: number, of: number): Reading => ({ name, value: n, labels: { of: String(of), rule: '2' }, window: { from: `${day}T06:00:00Z`, to: '' } })
const now = (n: string[]) => n.map(x => readCheck(checkOf(x)!, [{ name: x, value: 1, labels: { of: '10', rule: '2' } }]))
const src = (rows: Reading[]) => ({ [`src:${SDK_DAYS_SOURCE.name}`]: { ok: true, data: rows } }) as unknown as BriefSources

describe('what a layer was before', () => {
  const rows = [row(A, '2026-12-08', 9, 10), row(B, '2026-12-08', 9, 10), row(A, '2026-12-09', 4, 10), row(A, '2026-12-10', 3, 10), row(B, '2026-12-10', 5, 20), row(A, '2026-12-11', 1, 10), row(B, '2026-12-11', 1, 10)]
  it('is the first day kept, never one before the counts began', () => {
    expect(wasOf(src(rows), now([A]), '2026-12-09')).toEqual({ good: 6, of: 10, since: 'Dec 9' })
  })
  it('skips a day one of its checks was not counted', () => {
    expect(wasOf(src(rows), now([A, B]), '2026-12-09')).toEqual({ good: 22, of: 30, since: 'Dec 10' })
  })
  it('is none with only the day the card already shows, or when the days were not read', () => {
    expect(wasOf(src(rows.slice(-1)), now([B]), '2026-12-09')).toBeNull()
    expect(wasOf({} as BriefSources, now([A]))).toBeNull()
  })
})
