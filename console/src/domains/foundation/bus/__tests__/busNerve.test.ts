import { describe, expect, it } from 'vitest'
import { isDeaf } from '../busNerve'

// 2026-11-17, the coordinator: ci.run.started is published to be watched
// (display only in the register); it must not be called deaf.
describe('isDeaf', () => {
  it('names a published, unheard topic, but never a display-only one', () => {
    const t = { type: 'alert.rule.fired', published: 3, readers: [], heard: 0, followed: 0 }
    expect(isDeaf(t)).toBe(true)
    expect(isDeaf({ ...t, display_only: true })).toBe(false)
    expect(isDeaf({ ...t, heard: 1 })).toBe(false)
    expect(isDeaf({ ...t, published: 0 })).toBe(false)
    expect(isDeaf(undefined)).toBe(false)
  })
})
