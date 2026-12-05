import { describe, expect, it } from 'vitest'
import { overviewAnswer, type WaitingRow } from '../loopWaitingModel'

// PROD review of Loop · Overview at 1440, 2026-12-05 (10-cockpit/I1): the page had no answer at its top under layout
// rules v0; the total sat in a card below the figure, and a short read still said a number.

const NOW = Date.parse('2026-12-05T08:00:00Z')
const DAY = 86_400_000
const row = (id: string, segment: WaitingRow['segment'], daysAgo?: number): WaitingRow => ({
  id, segment, title: id, href: '#', action: 'Open', tags: [],
  ...(daysAgo == null ? {} : { since: new Date(NOW - daysAgo * DAY).toISOString() }),
})
const KNOWN = { state: 'known', count: 0 } as const

describe('overview answer', () => {
  it('says nothing waits, ok, only when every list was read', () => {
    expect(overviewAnswer([], KNOWN, null, NOW)).toEqual({ answer: 'Nothing waits on you', status: 'ok', loading: false, causes: [] })
  })

  it('counts what waits and names each busy group in loop order, with its oldest wait', () => {
    const a = overviewAnswer([row('p', 'platform', 1), row('l1', 'laws', 3), row('l2', 'laws', 1)], KNOWN, null, NOW)
    expect(a.answer).toBe('3 things wait on you')
    expect(a.status).toBe('degraded')
    expect(a.causes.map(c => [c.key, c.status])).toEqual([['laws', 'degraded'], ['platform', 'degraded']])
    expect(a.causes[0].text).toMatch(/^Laws: 2 · oldest waiting 3\s?d/)
  })

  it('is failing when something waited two weeks', () => {
    const a = overviewAnswer([row('w', 'work', 15), row('h', 'hands')], KNOWN, null, NOW)
    expect(a.answer).toBe('2 things wait on you')
    expect(a.status).toBe('failing')
    expect(a.causes.find(c => c.key === 'hands')?.text).toBe('Your hands: 1')
  })

  // A list not read is not an empty list: never ok, and a count is a floor.
  it('never says ok on a short read, and says "at least" when some rows were read', () => {
    const short = { state: 'unknown', reason: 'approvals: HTTP 401' } as const
    const none = overviewAnswer([], short, null, NOW)
    expect(none.status).toBe('unknown')
    expect(none.answer).toBe('Not everything that waits on you could be read')
    expect(none.causes).toEqual([{ key: 'short', status: 'unknown', text: 'These lists may be short: approvals: HTTP 401' }])
    const some = overviewAnswer([row('q', 'plan', 0)], short, null, NOW)
    expect(some.answer).toBe('At least 1 thing waits on you')
    expect(some.status).toBe('degraded')
  })

  it('keeps a failed hands read from ok, and waits while the count loads', () => {
    expect(overviewAnswer([], KNOWN, 'HTTP 502', NOW).status).toBe('unknown')
    expect(overviewAnswer([], { state: 'loading' }, null, NOW)).toMatchObject({ loading: true, status: 'unknown' })
  })
})
