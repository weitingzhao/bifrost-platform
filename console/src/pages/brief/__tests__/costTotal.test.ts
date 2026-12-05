import { describe, expect, it } from 'vitest'
import { COST_NOT_MEASURED, costMinutes, costTotal } from '../handedOut'

// UI chief of staff's acceptance of the plan page, 2026-12-05 (10-cockpit/I20, task m_01M92JWQXE): Costs reported and
// Handed out said "total not measured" though the deliver letters' costs name times that can be summed.

describe('cost total', () => {
  it('reads the time a cost names, English or Chinese, hours and minutes', () => {
    expect(costMinutes('45 min, Owner 0')).toBe(45)
    expect(costMinutes('约 25 分钟，0 次找 Owner')).toBe(25)
    expect(costMinutes('1 h 20 min, 2 CI runs')).toBe(80)
    expect(costMinutes('1.5 小时')).toBe(90)
    expect(costMinutes('2 CI runs, Owner 0')).toBeNull()
    expect(costMinutes('m_01M92 delivered')).toBeNull()
  })

  it('sums what names a time and counts apart what does not', () => {
    const t = costTotal([{ cost: 'cost 45 min' }, { cost: 'cost 约 25 分钟' }, { cost: 'cost 2 CI runs' }, { cost: COST_NOT_MEASURED }, { cost: null }])
    expect(t).toMatchObject({ costed: 3, summed: 2, minutes: 70 })
    expect(t.text.replace(/\u00a0/g, ' ')).toBe('time 1 h 10 min from 2 of 3 (1 name no time, not summed)')
  })

  it('says not measured, and why, when nothing can be summed', () => {
    expect(costTotal([{ cost: COST_NOT_MEASURED }]).text).toBe('total not measured: no task names a cost')
    expect(costTotal([{ cost: 'cost 2 CI runs' }]).text).toBe('total not measured: none of the 1 costs names a time')
  })
})
