// a6541214, 2026-12-05: right after a platform release the ledger serves items_unread and no percent_done (items-v3);
// the bar fell back to a share counted here and read 0%. While any item is unread the bar has no percent and says so.
import { describe, expect, it } from 'vitest'
import { barOf, barText } from '../planView'

describe('barOf while items are unread', () => {
  it('gives no percent and says the items are being read', () => {
    const b = barOf({ items_done: 0, items_open: 12, items_unread: 12 })
    expect(b.percent).toBeNull()
    expect(b.unread).toBe(12)
    expect(b.percentOf).toBe('12 items being read after a release')
    expect(barText(b)).toMatch(/^done share pending: 12 items being read after a release/)
  })
  it('reads as before when nothing is unread', () => {
    const b = barOf({ items_done: 4, items_open: 4, percent_done: 50, items_unread: 0 })
    expect(b.percent).toBe(50)
    expect(b.unread).toBeUndefined()
  })
})
