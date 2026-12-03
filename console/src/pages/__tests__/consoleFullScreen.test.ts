import { describe, expect, it } from 'vitest'
import { fullScreenOf } from '@/pages/consoleFullScreen'

// 2026-12-03 PROD 375 wide: from #collaboration?look=console the search icon moved the address to #loop-search,
// but the Agents full screen drew instead, because the classic location underneath was still collaboration.
describe('full screens under a Loop page of its own', () => {
  const shell = (id: string) => ({ kind: 'shell', id }) as Parameters<typeof fullScreenOf>[0]
  it('never draws Agents, Signals or the City over loop-search, loop-map, loop-issues or loop-soon', () => {
    for (const own of ['loop-search', 'loop-map', 'loop-issues', 'loop-soon'] as const) {
      expect(fullScreenOf(shell('collaboration'), `#${own}`, own, true)).toBeNull()
      expect(fullScreenOf(shell('observation'), `#${own}`, own, true)).toBeNull()
      expect(fullScreenOf(shell('city'), `#${own}`, own, true)).toBeNull()
    }
  })
  it('still draws them on their own addresses', () => {
    expect(fullScreenOf(shell('collaboration'), '#collaboration', null, true)).toBe('agents')
    expect(fullScreenOf(shell('collaboration'), '#collaboration?look=console', null, true)).toBeNull()
    expect(fullScreenOf(shell('observation'), '#observation', null, true)).toBe('signals')
    expect(fullScreenOf(shell('city'), '#city', null, true)).toBe('city')
  })
})
