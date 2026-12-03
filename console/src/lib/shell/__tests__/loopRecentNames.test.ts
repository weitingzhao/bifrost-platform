// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { placeName, recentPlaces } from '@/lib/shell/loopFrame'

// 2026-12-03 PROD check at 375 wide: "Recent on this device" showed four rows all named "Loop", one per unrecognised address.
describe('recent places', () => {
  afterEach(() => localStorage.removeItem('bifrost.console.recent'))
  it('names each place by its menu and tab, keeps one row per name and leaves out addresses no page claims', () => {
    localStorage.setItem('bifrost.console.recent', JSON.stringify(['#work?section=ci', '#loop-map', '#zz-unknown-place', '#work?section=ci&x=', '#command?section=issues', '#crew?section=no-such-tab']))
    expect(recentPlaces().map(r => r.name)).toEqual(['Work · CI', 'Map', 'Laws · Issues'])
  })
  it('adds the item an address names as a third level', () => {
    expect(placeName('#command?section=issues&issue=ISSUE-114')).toBe('Laws · Issues · ISSUE-114')
    expect(placeName('#loop')).toBe('Loop · Overview')
  })
  // 2026-12-03 PROD 375 wide: a recent row read "Crew · Lines · message:m_01M8Y0A9VP3S0A8D0J3SQRQT39" and another
  // "Plan · Ledgers · 0-foundation-decouple": machine ids nobody can read.
  it('names the place by its page alone when the item is a machine id', () => {
    expect(placeName('#collaboration?look=console&pick=message:m_01M8Y0A9VP3S0A8D0J3SQRQT39')).toBe('Crew · Lines')
    expect(placeName('#command?section=ledgers&line=0-foundation-decouple')).toBe('Plan · Ledgers')
  })
})
