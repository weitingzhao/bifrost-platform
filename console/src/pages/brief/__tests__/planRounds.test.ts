import { describe, expect, it } from 'vitest'
import type { PlanStages } from '../deliveryStages'
import { type LedgerRound, fromRoundOf, roundsOf } from '../planRounds'

// LANE-FACE2-ROUNDS, task m_01M93DQ207, 2026-12-05: 10-cockpit's ledger that morning: R1 ended at 3:28 AM CT with 5
// done and 6 carried into R2, the current round; five open items in no round under a goal a round lists. The card
// must say what R1 handed on, R2 must be the round shown by default, and its main number must be items at PROD, not
// the done share (which read 12.5% while most of its work was on PROD).
const L = '10-cockpit'
const rounds: LedgerRound[] = [
  { id: `${L}/R2`, title: 'two', state: 'current', started: '2026-12-05T09:28:00Z', outcomes: { in_round: 9, done: 1 }, carried_to: {}, rollup: { percent_done: 12.5 } },
  { id: `${L}/R1`, title: 'one', state: 'past', started: '2026-12-05T00:58:23Z', ended: '2026-12-05T09:28:00Z', outcomes: { carried: 6, done: 5 }, carried_to: { [`${L}/R2`]: 6 } },
]
const carried = (id: string) => ({ id: `${L}/${id}`, title: id, status: 'pending', round: `${L}/R2`, rounds: [{ round: `${L}/R1`, joined_at: '2026-12-05T01:00:00Z', left_at: '2026-12-05T09:28:00Z', outcome: 'carried', to: `${L}/R2` }, { round: `${L}/R2`, joined_at: '2026-12-05T09:28:00Z', outcome: 'in_round' }] })
const entries = [
  carried('I12'), carried('I13'),
  { id: `${L}/I21`, title: 'I21', status: 'pending', round: `${L}/R2`, rounds: [{ round: `${L}/R2`, joined_at: '2026-12-05T09:28:00Z', outcome: 'in_round' }] },
  { id: `${L}/I9`, title: 'I9', status: 'ok', rounds: [{ round: `${L}/R1`, joined_at: '2026-12-05T01:00:00Z', left_at: '2026-12-05T05:00:00Z', outcome: 'done' }] },
  { id: `${L}/I1`, title: 'I1', status: 'pending' },
]
const stage = (items: number, of: number) => ({ items, of, commits: 0, commitsOf: 0, short: [] })
const stages = (n: number): PlanStages => ({ main: stage(n, n), stg: { ...stage(n - 1, n), lineageRead: true }, prod: stage(n - 1, n), noRelease: [], stepNotRead: [], noCommit: [], notStarted: [], doneCut: null })
const href = (r: string | null) => `#brief?b=line-plan&line=${L}${r ? `&round=${r}` : ''}`
const now = Date.parse('2026-12-05T16:00:00Z')

describe('roundsOf', () => {
  it('lays the rounds out past to next, shows the round going on, and says what each handed on', () => {
    const r = roundsOf(rounds, [{ id: `${L}/I1`, title: 'I1' }], entries, L, null, href, items => stages(items.length), now)!
    expect(r.cards.map(c => [c.id, c.when])).toEqual([['R1', 'past'], ['R2', 'now'], ['next', 'next']])
    expect(r.picked).toBe('R2')
    expect(r.pickedView).toBeNull()
    expect(r.links).toEqual(['6 →', null])
    expect(r.cards[0]).toMatchObject({ main: { value: '5 of 11', label: 'done when it closed' }, lines: ['5 done · 6 carried to R2'] })
    // R2's three items: two at PROD of three; the done share stays a small line with its rule.
    expect(r.cards[1].main).toEqual({ value: '67%', label: 'of its items at PROD (2 of 3)' })
    expect(r.cards[1].lines).toContain('1 new · 2 carried in')
    expect(r.cards[1].lines.some(l => l.startsWith('Done 13%'))).toBe(true)
    expect(r.cards[2]).toMatchObject({ title: 'not scheduled', main: { value: '1', label: 'candidate' } })
  })
  it('round=R1 shows R1 with its items by how they left it, and a way back', () => {
    const r = roundsOf(rounds, [], entries, L, 'R1', href, items => stages(items.length), now)!
    expect(r.picked).toBe('R1')
    expect(r.pickedView?.groups.map(g => [g.key, g.items.map(i => i.id)])).toEqual([['done', ['I9']], ['carried', ['I12', 'I13']]])
    expect(r.pickedView?.groups[1].items[0].note).toBe('→ R2')
    expect(r.pickedView?.back).toBe(href(null))
  })
  // Its control: a line that writes no round reads nothing here, and its page stays as it was.
  it('a line with no round has none', () => {
    expect(roundsOf(undefined, undefined, entries, L, null, href, () => stages(1), now)).toBeNull()
    expect(roundsOf([], [], entries, L, 'R1', href, () => stages(1), now)).toBeNull()
  })
})

describe('fromRoundOf', () => {
  it('marks an item carried into the round it is in, with when the round it left closed', () => {
    const ends = new Map([[`${L}/R1`, '2026-12-05T09:28:00Z']])
    expect(fromRoundOf(carried('I12'), ends)).toEqual({ text: 'from R1', title: 'R1 closed Dec 5, 3:28 AM CT without it done; carried to R2' })
    expect(fromRoundOf(entries[2], ends)).toBeNull()
  })
})
