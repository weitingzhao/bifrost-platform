import { describe, expect, it } from 'vitest'
import { type CardSummary, cardText, gaugeMain, gradeOf, isGraded, movedText, shareText } from '../cards/cardTypes'

/*
 * 2026-12-09, the Owner: the numbers alone did not show whether a card's thing is healthy, how far it is, or which way it
 * moves. One rule gives every card the word; a share short of whole never reads 100%.
 */
describe('how well a card stands', () => {
  it('one rule for the word', () => {
    expect([[96, 100], [95, 100], [94, 100], [80, 100], [79, 100], [0, 2], [0, 0]].map(([good, of]) => gradeOf({ good: good!, of: of! }).word)).toEqual(['Healthy', 'Healthy', 'Fair', 'Fair', 'Poor', 'Poor', 'Healthy'])
  })
  // The framework's review (2026-12-09): a share of two says nothing.
  it('no word for a share of fewer than five', () => {
    expect([isGraded({ of: 4 }), isGraded({ of: 5 })]).toEqual([false, true])
    expect(gaugeMain({ good: 0, of: 2 })).toEqual({ value: '0 / 2', unit: '' })
  })
  it('never 100% while something is short', () => {
    expect([[4552, 4552], [4551, 4552], [4549, 4552], [1, 14]].map(([good, of]) => shareText({ good: good!, of: of! }))).toEqual(['100%', '99.9%', '99.9%', '7%'])
  })
  it('where it was, up or down, and that nothing earlier is kept', () => {
    const g = { good: 14, of: 16, what: 'classes match' }
    expect(movedText({ ...g, was: { good: 13, of: 16, since: '12-07' } })).toEqual({ text: '13 → 14 since 12-07', dir: 'up' })
    expect(movedText({ ...g, was: { good: 15, of: 16, since: '12-07' } })!.dir).toBe('down')
    expect(movedText({ ...g, was: null })!.text).toBe('no earlier value kept yet')
  })
  it('the text face says the same', () => {
    const gauge = { good: 14, of: 16, what: 'classes match', was: { good: 13, of: 16, since: '12-07' } }
    expect(gaugeMain(gauge)).toMatchObject({ value: '88%', tone: 'idle', grade: 'Fair' })
    expect(cardText({ id: 'x', name: 'Class checks', scope: 's', href: '#', say: 'w', state: 'watch', exceptions: [], chart: null, size: 'm', main: gaugeMain(gauge), gauge } as unknown as CardSummary)).toContain('88% Fair · 14 of 16 classes match (13 → 14 since 12-07)')
  })
})
