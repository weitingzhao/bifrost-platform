import { describe, expect, it } from 'vitest'
import { BLOCK_GOAL } from '../blockRegistry'
import { jsonCard } from '../briefJson'
import { type CardSummary, cardText, gaugeMain, gradeOf, isGraded, movedBy, movedText, notJudged, shareText } from '../cards/cardTypes'

/*
 * 2026-12-09, the Owner: the numbers alone did not show whether a card's thing is healthy, how far it is, or which way it
 * moves. One rule gives every card the word; a share short of whole never reads 100%.
 */
describe('how well a card stands', () => {
  it('one rule for the word', () => {
    expect([[100, 100], [99, 100], [95, 100], [80, 100], [79, 100], [0, 2], [0, 0]].map(([good, of]) => gradeOf({ good: good!, of: of! }).word)).toEqual(['Healthy', 'Fair', 'Fair', 'Fair', 'Poor', 'Poor', 'Healthy'])
  })
  // 12-09, the Owner: the share first on every widget, however few it counts.
  it('a share of any number, none of nothing', () => {
    expect([isGraded({ of: 0 }), isGraded({ of: 1 })]).toEqual([false, true])
    expect(gaugeMain({ good: 0, of: 2 }).value).toBe('0%')
  })
  it('never 100% while something is short', () => {
    expect([[4552, 4552], [4551, 4552], [4549, 4552], [1, 14]].map(([good, of]) => shareText({ good: good!, of: of! }))).toEqual(['100%', '99.9%', '99.9%', '7.1%'])
  })
  it('where it was, up or down, and that nothing earlier is kept', () => {
    const g = { good: 14, of: 16, what: 'classes match' }
    expect(movedText({ ...g, was: { good: 13, of: 16, since: '12-07' } })).toEqual({ text: '13 → 14 since 12-07', dir: 'up' })
    expect(movedText({ ...g, was: { good: 15, of: 16, since: '12-07' } })!.dir).toBe('down')
    expect([movedBy({ ...g, was: { good: 13, of: 17, since: '12-07' } })!.text, movedBy({ ...g, was: { good: 15, of: 16, since: '12-07' } })!.text, movedBy({ ...g, was: null })]).toEqual(['+2', '−1', null])
    expect(movedText({ ...g, was: null })!.text).toBe('no earlier value kept yet')
  })
  it('the text face says the same', () => {
    const gauge = { good: 14, of: 16, what: 'classes match', was: { good: 13, of: 16, since: '12-07' } }
    expect(gaugeMain(gauge)).toMatchObject({ value: '87.5%', tone: 'idle', grade: 'Fair' })
    expect(cardText({ id: 'x', name: 'Class checks', scope: 's', href: '#', say: 'w', state: 'watch', exceptions: [], chart: null, size: 'm', main: gaugeMain(gauge), gauge } as unknown as CardSummary)).toContain('87.5% · 14 / 16 classes match (+1: 13 → 14 since 12-07)')
  })
})

// Origin: 12-09, sdk-audit: the Compute page's blocks with a goal and no reading read "clear".
describe('a card with a goal and no number against it', () => {
  const [id, goal] = [...BLOCK_GOAL][0]!
  const card = (over: Partial<CardSummary> = {}) => ({ id, name: 'Room', scope: 's', href: '#', at: null, every: '', source: 'system', say: 'w', state: 'clear', exceptions: [], chart: null, size: 'm', main: { value: '1.2', unit: 'cores' }, ...over }) as CardSummary
  it('says not measured and its goal, and clear nowhere', () => {
    expect(cardText(card())).toContain(`not measured · goal: ${goal} · 1.2 cores`)
    expect(cardText(card())).not.toContain('clear')
    expect(jsonCard(card()).state).toBe('unmeasured')
  })
  it('control: a measured one, one with no goal, one still reading and a line\'s own words stay as they are', () => {
    const measured = card({ gauge: { good: 1, of: 1, what: 'x', was: null } })
    expect([measured, card({ id: 'no-such' }), card({ reading: ['nodes'] }), card({ source: 'line' })].map(notJudged)).toEqual([false, false, false, false])
    expect([cardText(measured), jsonCard(measured).state]).toEqual([expect.stringContaining('clear'), 'clear'])
    expect(cardText(card({ state: 'watch' }))).toContain('watch')
  })
})
