// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { KEEP_MS, keep, takeKept } from '../readKeep'
import { readingCard } from '../briefCards'
import { withGroups } from '../briefText'

// 2026-12-08, BRIEF-SPEC 5j: a page opens on what it read last time, with its age, and reads again behind it.
describe('the last answer kept in this browser', () => {
  beforeEach(() => localStorage.clear())

  it('gives back the raw answer parsed again, with its time; not when older than a day or no longer parsing', () => {
    keep(['r', 1], { n: 2 }, 1000)
    expect(takeKept(['r', 1], b => (b as { n: number }).n * 10, 2000)).toEqual({ data: 20, at: 1000 })
    expect(takeKept(['r', 1], b => b, 1000 + KEEP_MS + 1)).toBeUndefined()
    expect(takeKept(['r', 1], () => { throw new Error('new shape') }, 2000)).toBeUndefined()
    expect(localStorage.length).toBe(0)
    expect(takeKept(['none'], b => b)).toBeUndefined()
  })

  it('does not keep an answer too big to keep', () => {
    keep(['big'], 'x'.repeat(500_000))
    expect(takeKept(['big'], b => b)).toBeUndefined()
  })
})

// 2026-12-08, BRIEF-SPEC 5i: the agent's text names each group before its cards.
describe('groups in the text face', () => {
  it('writes a group line before its first card and indents its cards', () => {
    const c = (id: string) => ({ ...readingCard(id, []), reading: undefined, name: id, main: { value: '1', unit: 'x' }, state: 'clear' as const })
    const text = withGroups([c('a'), c('x'), c('y'), c('b')], { arrangement: { order: ['a', 'group-1', 'b'], groups: { 'group-1': { title: 'Use', size: 'L', blocks: ['x', 'y'] } } } })
    expect(text[1]).toBe('Group: Use (L, 2 widgets)')
    expect(text[2]!.startsWith('  ')).toBe(true)
    expect(text[0]!.startsWith('  ')).toBe(false)
    expect(text).toHaveLength(5)
  })
})
