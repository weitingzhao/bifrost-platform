import { describe, expect, it } from 'vitest'
import { trafficPanel } from '../traffic'

// 2026-11-21 (ISSUE-9): the communication line's traffic in the City. How deliveries become trips is the engine read's
// rule, tested in pages/shell/city/__tests__/cityEngine.test.ts.
describe('the traffic card', () => {
  it('the card says the stream’s state, so an empty road is not read as quiet', () => {
    const p = trafficPanel({ trips: [], unplaced: 0, connection: 'denied', detail: 'viewer token required' })
    expect(JSON.stringify(p.cards)).toContain('denied')
  })
})
