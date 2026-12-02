import { afterEach, describe, expect, it } from 'vitest'
import { instantTitle, operatorInstant, operatorSortable, operatorTime } from '../operatorClock'

// 2026-12-02: the Console wrote absolute times as raw UTC, and then in the viewer's zone; they read America/Chicago
// with the zone's abbreviation, the exact instant on hover.
describe('operatorClock', () => {
  const zone = process.env.TZ
  afterEach(() => { if (zone == null) delete process.env.TZ; else process.env.TZ = zone })

  it('writes Chicago time with its abbreviation, CST and CDT', () => {
    expect(operatorTime('2026-12-02T19:12:00Z')).toBe('Dec 2, 13:12 CST')
    expect(operatorTime('2026-07-02T19:12:00Z')).toBe('Jul 2, 14:12 CDT')
    expect(operatorTime('2026-12-02T19:12:05Z', { seconds: true })).toBe('Dec 2, 13:12:05 CST')
  })

  // Same day: a test or a browser in another zone must still read Chicago.
  it('is Chicago whatever zone the process is in', () => {
    for (const tz of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles']) {
      process.env.TZ = tz
      expect(operatorTime('2026-12-02T19:12:00Z')).toBe('Dec 2, 13:12 CST')
      expect(operatorSortable('2026-12-01T05:30:00Z')).toBe('2026-11-30 23:30 CST')
    }
  })

  it('says — for a missing, unparsable or Go zero instant, and gives no title for it', () => {
    for (const bad of [undefined, '', 'nope', '0001-01-01T00:00:00Z']) expect(operatorInstant(bad)).toBe('—')
    expect(operatorTime('nope')).toBe('nope')
    expect(operatorTime(undefined)).toBe('')
    expect(instantTitle('0001-01-01T00:00:00Z')).toBeUndefined()
    expect(instantTitle('2026-12-02T19:12:00Z')).toBe('2026-12-02T19:12:00Z')
  })

  // The History Ledger sorts by displayed text; this form's text order must be its time order.
  it('writes a sortable form year first, 24-hour, with the zone', () => {
    expect(operatorSortable('2026-12-02T19:12:00Z')).toBe('2026-12-02 13:12 CST')
    expect(operatorSortable('0001-01-01T00:00:00Z')).toBe('—')
  })
})
