import { describe, expect, it } from 'vitest'
import type { RegisteredPreset } from '../blockRegistry'
import { UI_BLOCKS, UI_PRESETS } from '../blockRegistry'
import type { CardSummary } from '../cards/cardTypes'
import { summaryGoal, summaryGoalText } from '../summaryGoal'

/* A summary's opening (BRIEF-SPEC 5q): blocks counted, never their shares; unmeasured is not met; what is in no count
   is named. */

const card = (id: string, rest: Partial<CardSummary> = {}): CardSummary => ({ id, name: id, scope: '', at: null, every: '', main: { value: '1', unit: '' }, say: '', state: 'watch', exceptions: [], chart: null, href: `#brief?b=${id}`, source: 'system', size: 's', ...rest })
const preset = { id: 'p', goal: 'All of it' } as RegisteredPreset
const goals = new Map([['big', 'Every place'], ['small', 'Every one'], ['done', 'Every bit'], ['dark', 'Every read'], ['slow', 'Every call'], ['p-conclusion', 'The whole']])
const cards = [
  card('p-conclusion', { gauge: { good: 1, of: 2, what: 'all', was: null } }),
  card('big', { gauge: { good: 900, of: 1000, what: 'places', was: { good: 850, of: 1000, since: 'Dec 2' } } }),
  card('small', { gauge: { good: 1, of: 4, what: 'ones', was: null } }),
  card('done', { gauge: { good: 3, of: 3, what: 'bits', was: null }, state: 'clear' }),
  card('dark', { state: 'unmeasured' }),
  card('slow', { reading: ['calls'] }),
  card('plain'),
  card('cut', { gauge: { good: 1, of: 9, what: 'places', was: null } }),
]

describe('a summary opens with its goal', () => {
  const s = summaryGoal('p', cards.filter(c => c.id !== 'slow'), preset, goals, new Set(['cut']))!
  it('counts the blocks at their goal, the unmeasured one as not at it', () => {
    expect([s.at, s.of, s.gap]).toEqual([1, 4, '3'])
    // Its colour is the worst block's; one at 90% is still short and not green.
    expect([s.tone, s.open.find(r => r.id === 'big')?.tone]).toEqual(['you', 'idle'])
  })
  it('lists the furthest off first and the unmeasured last', () => {
    expect(s.open.map(r => r.id)).toEqual(['small', 'big', 'dark'])
    expect(s.gapNote).toBe('furthest: small, then big')
  })
  it('names what is in no count, and leaves the conclusion out', () => {
    expect([s.noGoal, s.counted]).toEqual([['plain'], ['cut']])
    expect(JSON.stringify(s)).not.toContain('conclusion')
  })
  // sdk-audit m_01M9EDR4SDYCZP65ANHNR085GX: 0 / 3 while six of nine were still reading.
  it('gives no share while one is still reading, and names it', () => {
    const now = summaryGoal('p', cards, preset, goals, new Set(['cut']))!
    expect([now.pct, now.frac, now.gap, now.of, now.moved, now.tone, now.reading]).toEqual(['reading', '', '–', 5, null, undefined, ['slow']])
    expect(summaryGoalText(now)).toContain('now: reading')
  })
  it('says what moved only where an earlier value was kept', () => {
    expect([s.moved?.text, s.moved?.title, s.open.find(r => r.id === 'big')?.moved?.text]).toEqual(['0', '1 nearer their goal, 0 further, 3 with no earlier value', '+50'])
  })
  it('an agent reads the same four', () => {
    const t = summaryGoalText(s)
    for (const x of ['goal: All of it', 'now: 25% · 1 / 4 widgets at 100%', 'gap: 3', 'progress: 0 (1 nearer', '- 25% 1 / 4 | small | Every one | 3 | –', '- not measured | dark | Every read', 'no goal set: plain']) expect(t).toContain(x)
  })
  it('with nothing read it says so, not none at goal', () => {
    const none = summaryGoal('p', [card('big', { state: 'unmeasured' }), card('small', { state: 'unmeasured' })], preset, goals)!
    expect([none.unread, none.gap, none.tone]).toEqual([true, '–', undefined])
    expect(summaryGoalText(none)).toContain('now: not read')
  })
  it('a preset without a goal has no opening', () => {
    expect(summaryGoal('p', cards, { id: 'p' } as RegisteredPreset, goals)).toBeNull()
  })
})

describe('the register', () => {
  it('a preset with a goal has at least one block with a goal of its own to count', () => {
    const withGoal = new Set(UI_BLOCKS.filter(b => b.summary?.goal).map(b => b.id))
    for (const p of UI_PRESETS.filter(x => x.goal)) expect(p.blocks.filter(b => withGoal.has(b)).length, p.id).toBeGreaterThan(0)
  })
})
