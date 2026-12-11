import { describe, expect, it } from 'vitest'
import { wasOf } from '../mapProgress'

// 12-09, the Owner: a card says what it was before. The map keeps each day's good and of (status.progress, e857322d9).
const day = (date: string, good: number, of: number) => ({ date, domain_tests: { good, of }, domains_good: { good, of } })
describe('what a share was before', () => {
  it('is the newest kept day that differs from now, in any order served', () => {
    expect(wasOf([day('2026-12-09', 9, 14), day('2026-12-10', 10, 14), day('2026-12-08', 7, 14)], 'domains_good', { good: 10, of: 14 })).toEqual({ good: 9, of: 14, since: '12-09' })
  })
  it('is null when no kept day differs, none is kept, or that day was not measured', () => {
    expect(wasOf([day('2026-12-09', 9, 14)], 'domains_good', { good: 9, of: 14 })).toBeNull()
    expect(wasOf(undefined, 'domains_good', { good: 9, of: 14 })).toBeNull()
    expect(wasOf([{ date: '2026-12-09', domains_good: null }, { date: '2026-12-08', domains_good: { good: 0, of: 0 } }], 'domains_good', { good: 9, of: 14 })).toBeNull()
  })
  it('a day counted by another ruler is no comparison', () => {
    const days = [day('2026-12-09', 56, 63), day('2026-12-08', 60, 77)]
    expect(wasOf(days, 'domain_tests', { good: 70, of: 77 }, true)).toEqual({ good: 60, of: 77, since: '12-08' })
    expect(wasOf(days.slice(0, 1), 'domain_tests', { good: 70, of: 77 }, true)).toBeNull()
  })
})
