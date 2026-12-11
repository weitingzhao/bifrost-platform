import { describe, expect, it } from 'vitest'
import { COST_NOT_MEASURED, costsNamed } from '../handedOut'

// LAW-8 (8-2-comm-desk's ruling m_01M9EHFKHTCFV93KKEERQAV9C3): a cost is its receiver's own estimate in words, so the
// page counts the costs named and sums none.
describe('costs named', () => {
  it('counts the tasks that name a cost, whatever it says', () => {
    expect(costsNamed([{ cost: 'cost 45 min' }, { cost: 'cost 2 CI runs' }, { cost: COST_NOT_MEASURED }, { cost: null }])).toBe(2)
  })
})
