import { describe, expect, it } from 'vitest'
import { cityScreenHolds, loopPlaceOf } from '../loopFrame'

// Origin (2026-12-02, seen on STG): from the City, switching to its Table look (#city?look=ledger) turned the outer
// frame into the Loop frame with Loop selected in the side nav, because the Loop menu has no City and loopPlaceOf
// falls to the first menu. The Table is another look of the same City place, so the City's screen holds it.
describe('cityScreenHolds', () => {
  it('holds the Table look in the Loop frame, not only the Map look', () => {
    expect(cityScreenHolds('city', 'city', true)).toBe(true)
    expect(cityScreenHolds('city', 'ledger', true)).toBe(true)
  })

  it('leaves the classic frame its own City-crumbed header for the Table, and other routes alone', () => {
    expect(cityScreenHolds('city', 'city', false)).toBe(true)
    expect(cityScreenHolds('city', 'ledger', false)).toBe(false)
    expect(cityScreenHolds('status', null, true)).toBe(false)
    expect(cityScreenHolds(null, null, true)).toBe(false)
  })

  // Positive control for the first case: this is the mapping that drew the Loop frame around the Table.
  it('the Loop menu has no City: an unclaimed City address falls to the first menu', () => {
    expect(loopPlaceOf('#city?look=ledger').menu.id).toBe('loop')
  })
})
