import { describe, expect, it } from 'vitest'
import { tokens, usageOf } from '../usageModel'

// Origin: 2026-12-04, the compute line put per-session token usage on GET /api/v1/agent/threads (PROD 9bccad318);
// Crew draws it. Claude reports no limit, so the card never draws a remaining share for it.
describe('usageModel', () => {
  it('writes counts short and says not measured for a count the records lack', () => {
    expect(tokens(2038)).toBe('2,038')
    expect(tokens(504761)).toBe('505k')
    expect(tokens(1678486)).toBe('1.68M')
    expect(tokens(230190561)).toBe('230M')
    expect(tokens(3213164519)).toBe('3.21B')
    expect(tokens('unmeasured')).toBe('not measured')
  })

  it('reads both windows, and says the limit is not measured for Claude', () => {
    const v = usageOf({
      usage: { at: '2026-12-04T07:26:15Z', w5h: { input: 2038, cache_read: 230190561, cache_write: 1678486, output: 504761 }, w7d: 'unmeasured' },
      account: 'unmeasured', limits: 'unmeasured',
    })
    if (v.state !== 'read') throw new Error(v.state)
    expect(v.rows[0]).toEqual({ window: '5 h', measured: true, cells: [['Output', '505k'], ['Input', '2,038'], ['Cache read', '230M'], ['Cache write', '1.68M']] })
    expect(v.rows[1]).toEqual({ window: '7 days', measured: false, cells: [] })
    expect(v.limit).toMatch(/^Account limit not measured/)
    expect(v.account).toBeNull()
  })

  it('gives a Codex used share and its reset', () => {
    const v = usageOf({ usage: { at: 'x', w5h: 'unmeasured', w7d: 'unmeasured' }, account: 'codex-team',
      limits: { at: 'x', w5h: { used_percent: 41.6, resets_at: '2026-12-04T12:00:00Z', limit: 'unmeasured', remaining: 'unmeasured' }, w7d: 'unmeasured' } })
    if (v.state !== 'read') throw new Error(v.state)
    expect(v.limit).toBe('5 h 42% used, resets 12-04 12:00')
    expect(v.account).toBe('codex-team')
  })

  it('says why there is nothing when the session never reported', () => {
    expect(usageOf({ usage: 'unmeasured', account: 'unmeasured', limits: 'unmeasured' }).state).toBe('none')
    expect(usageOf(null).state).toBe('none')
  })

  // STG a40b058e8 review (2026-12-04): with the sessions read failing, the card said "No live session".
  it('says not read, or reading, when the sessions read failed or is pending', () => {
    expect(usageOf(null, 'error')).toEqual({ state: 'none', why: 'Not read: the sessions read failed.' })
    expect(usageOf(undefined, 'loading')).toEqual({ state: 'none', why: 'Reading…' })
  })
})
