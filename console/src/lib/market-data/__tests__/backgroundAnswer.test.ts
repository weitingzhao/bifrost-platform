import { describe, expect, it } from 'vitest'
import { pollWhileComputing, stillCounting } from '../backgroundAnswer'

// Origin: 2026-12-09, 0-foundation-decouple/I76 — the plugin's slow counts answer from a cache, whose first answer has no
// figures; a panel must not draw those as zero or as "no data".
describe('stillCounting', () => {
  it('is the first count under way, not a recount behind an older answer and not a plain empty one', () => {
    expect(stillCounting({ ok: true, counts: {}, computing: true })).toBe(true)
    expect(stillCounting({ ok: true, computing: true })).toBe(true)
    expect(stillCounting({ ok: true, counts: { stock_daily: 7 }, computing: true })).toBe(false)
    expect(stillCounting({ ok: true, counts: {}, computing: false })).toBe(false)
    expect(stillCounting({ ok: false, error: 'HTTP 502' })).toBe(false)
    expect(stillCounting(undefined)).toBe(false)
  })
  it('is asked again sooner than a settled answer', () => {
    const poll = pollWhileComputing(60_000)
    expect(poll({ state: { data: { computing: true } } })).toBe(15_000)
    expect(poll({ state: { data: { computing: false } } })).toBe(60_000)
  })
})
