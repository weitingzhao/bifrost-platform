import { describe, expect, it } from 'vitest'
import { instantTitle, localInstant, localInstantSortable } from '../localInstant'

// 2026-12-02: the Releases page showed absolute times as raw UTC ("2026-12-02 19:12Z"); people read them in their own
// zone with its abbreviation, the exact instant on hover.
describe('localInstant', () => {
  it('formats in the given zone with its abbreviation', () => {
    expect(localInstant('2026-12-02T19:12:00Z', 'America/Chicago')).toBe('Dec 2, 1:12 PM CST')
    expect(localInstant('2026-07-02T19:12:00Z', 'America/Chicago')).toBe('Jul 2, 2:12 PM CDT')
    expect(localInstant('2026-12-02T19:12:00Z', 'UTC')).toBe('Dec 2, 7:12 PM UTC')
  })
  it('says — for a missing, unparsable or Go zero time, and gives no title for it', () => {
    for (const bad of [undefined, '', 'nope', '0001-01-01T00:00:00Z']) expect(localInstant(bad)).toBe('—')
    expect(instantTitle('0001-01-01T00:00:00Z')).toBeUndefined()
    expect(instantTitle('2026-12-02T19:12:00Z')).toBe('2026-12-02T19:12:00Z')
  })
})

// 2026-12-02: the History Ledger sorts by displayed text; this form's text order must be its time order.
describe('localInstantSortable', () => {
  it('writes the local time year first, 24-hour, with the zone', () => {
    expect(localInstantSortable('2026-12-02T19:12:00Z', 'America/Chicago')).toBe('2026-12-02 13:12 CST')
    expect(localInstantSortable('2026-12-01T05:30:00Z', 'America/Chicago')).toBe('2026-11-30 23:30 CST')
    expect(localInstantSortable('0001-01-01T00:00:00Z')).toBe('—')
  })
})
