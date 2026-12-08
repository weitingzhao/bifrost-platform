import { describe, expect, it } from 'vitest'
import { withLineNote } from '../briefModel'
import type { Block } from '../briefCells'
import { cardText, type CardSummary } from '../cards/cardTypes'
import { conclusionLines } from '../conclusionFormat'
import { UI_BLOCKS } from '../blockRegistry'

// CI/CD interface line 2026-12-08: a conclusion did not carry the line's newest note; the line wrote it, nobody saw it.
describe('a conclusion carries its line\'s newest note', () => {
  const ci = UI_BLOCKS.find(b => b.id === 'ci-conclusion')!.line
  const card: CardSummary = { id: 'ci-conclusion', name: 'CI', scope: ci, at: '2026-12-08T00:00:00Z', every: '60 s', chart: null, href: '#brief?b=ci-conclusion', source: 'system', size: 'hero', main: { value: '3', unit: 'runs' }, say: 'fine', state: 'clear', exceptions: [] }
  const block = { id: 'ci-conclusion', title: 'CI', columns: ['A'], rows: [], card } as unknown as Block

  it('reads the notes of the conclusions shown, each line once', () => {
    expect(conclusionLines(['ci-conclusion', 'line-capabilities', 'ci-conclusion'])).toEqual([ci])
  })
  it('puts the note under the card, by its seat, and says it in the text face as the line\'s own words', () => {
    const notes = new Map([[ci, { id: 'abc', text: 'flaky step fixed', by: 'thread:local_x', seat: ci, at: '2026-12-08T06:00:00Z' }]])
    const b = withLineNote(block, { conclusionNotes: notes })
    expect(b.card!.lineNote).toEqual({ text: 'flaky step fixed', by: ci, at: '2026-12-08T06:00:00Z' })
    expect(cardText(b.card!)).toContain(`the line's own words (${ci}, 2026-12-08 06:00Z): flaky step fixed`)
    // The system's words stay the system's.
    expect(b.card!.say).toBe('fine')
  })
  it('adds nothing when no note was found, or for a block that is no conclusion', () => {
    expect(withLineNote(block, { conclusionNotes: new Map([[ci, { missing: 'none' }]]) }).card!.lineNote).toBeUndefined()
    expect(withLineNote({ ...block, id: 'line-capabilities' } as Block, { conclusionNotes: new Map([[ci, { id: 'a', text: 't', by: 'b', at: '' }]]) }).card!.lineNote).toBeUndefined()
  })
})
