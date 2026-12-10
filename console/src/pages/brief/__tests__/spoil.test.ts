import { describe, expect, it } from 'vitest'
import { saveReading, watched } from '../spoil'

describe('a reading that is saved', () => {
  it('keeps the fields a widget asked for, and nothing of an account nor anybody\'s words', () => {
    const used = new Set<string>(), body = { slots: [{ connected: true, note: 'somebody said this', size: 3 }], account_snapshot: { cash: 1 }, other: 1 }
    const b = watched(body, used); void b.slots[0]!.connected; void b.slots.map(x => x.note); void b.account_snapshot.cash
    expect(saveReading(body, used)).toEqual({ slots: [{ connected: true, note: 'Words' }] })
  })
})
