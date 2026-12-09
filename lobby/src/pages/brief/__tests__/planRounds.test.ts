import { describe, expect, it } from 'vitest'
import type { PlanStages } from '../deliveryStages'
import { type LedgerRound, fromRoundOf, roundsOf } from '../planRounds'
import { aheadText } from '../lineBlocks'

// LANE-FACE2-ROUNDS, task m_01M93DQ207, 2026-12-05: 10-cockpit's ledger that morning: R1 ended at 3:28 AM CT with 5
// done and 6 carried into R2, the current round; five open items in no round under a goal a round lists. The card
// must say what R1 handed on, R2 must be the round shown by default, and its main number must be items at PROD, not
// the done share (which read 12.5% while most of its work was on PROD).
const L = '10-cockpit'
const rounds: LedgerRound[] = [
  { id: `${L}/R2`, title: 'two', state: 'current', started: '2026-12-05T09:28:00Z', outcomes: { in_round: 9, done: 1 }, carried_to: {}, items: [`${L}/I12`, `${L}/I13`, `${L}/I21`], rollup: { percent_done: 12.5, items_total: 3, items_delivered: 2 } },
  { id: `${L}/R1`, title: 'one', state: 'past', started: '2026-12-05T00:58:23Z', ended: '2026-12-05T09:28:00Z', outcomes: { carried: 6, done: 5 }, carried_to: { [`${L}/R2`]: 6 }, items: [`${L}/I9`, `${L}/I12`, `${L}/I13`] },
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
    const r = roundsOf(rounds, [{ id: `${L}/I1`, title: 'I1' }], entries, L, null, `${L}/R2`, href, items => stages(items.length), now)!
    expect(r.cards.map(c => [c.id, c.when])).toEqual([['R1', 'past'], ['R2', 'now'], ['next', 'next']])
    expect(r.picked).toBe('R2')
    // Task m_01M93SWBZF, 2026-12-05 PROD 13:10 CT: R1 showed Done in R1 / Left open lists and R2 showed none; every
    // round now has the same two lists in the same order.
    expect(r.pickedView?.groups.map(g => [g.name, g.items.map(i => i.id)])).toEqual([['Finished in this round', []], ['Open in this round', ['I12', 'I13', 'I21']]])
    expect(r.pickedView?.groups[1].items[0].note).toBe('from R1')
    expect(r.links).toEqual(['6 →', null])
    expect(r.cards[0]).toMatchObject({ main: { value: '5 of 11', label: 'done when it closed' }, lines: ['5 done · 6 carried to R2'] })
    // R2's number is its rollup's, delivered of all its items.
    expect(r.cards[1].main).toEqual({ value: '2 of 3', label: 'items on PROD' })
    expect(r.cards[1].lines).toContain('1 new · 2 carried in')
    expect(r.cards[2]).toMatchObject({ title: 'not scheduled', main: { value: '1', label: 'candidate' } })
  })
  it('round=R1 shows R1 with the same two lists, where each open item went on its row', () => {
    const r = roundsOf(rounds, [], entries, L, 'R1', `${L}/R2`, href, items => stages(items.length), now)!
    expect(r.picked).toBe('R1')
    expect(r.pickedView?.groups.map(g => [g.name, g.items.map(i => i.id)])).toEqual([['Finished in this round', ['I9']], ['Open in this round', ['I12', 'I13']]])
    expect(r.pickedView?.groups[1].items[0].note).toBe('→ R2')
  })
  // LANE-FACE2-ROUNDS, 2026-12-05 PROD check of 1702ec87: R1's card said 5 done, its list showed 1, because the line's
  // read serves only its 5 newest done items. The rest are named by id with their outcome counts so the list adds up.
  it('names the round items the read does not hold, so the list adds up to the card', () => {
    const r1 = { ...rounds[1], items: [`${L}/I9`, `${L}/I12`, `${L}/I13`, `${L}/I4`, `${L}/I5`] }
    const r = roundsOf([rounds[0], r1], [], entries, L, 'R1', `${L}/R2`, href, items => stages(items.length), now)!
    const last = r.pickedView!.groups.at(-1)!
    expect(last.key).toBe('unread')
    expect(last.items.map(i => i.id)).toEqual(['I4', 'I5'])
    expect(last.name).toContain('4 done, 4 carried in R1')
  })
  // Its control: R1 with every item in the read has no such group.
  it('a round whose items are all in the read has no unread group', () => {
    const r1 = { ...rounds[1], items: [`${L}/I9`, `${L}/I12`, `${L}/I13`] }
    const r = roundsOf([rounds[0], r1], [], entries, L, 'R1', `${L}/R2`, href, items => stages(items.length), now)!
    expect(r.pickedView!.groups.map(g => g.key)).toEqual(['done', 'open'])
  })
  // LANE-FACE2-ROUNDS review, 2026-12-05: R2 on PROD read "100% of its items at PROD (3 of 3)" while it held 10 items:
  // the ones releasing nothing or with no commit were out of the share, so the round read as finished.
  // sdk-widget-shell/I43, 2026-12-09 PROD: 10-cockpit's R6 read 22 items here and 23 in the ledger, which counts the
  // other line's item it includes; the card now reads the rollup, and says so when none is served.
  it('reads the round\'s number from the ledger\'s rollup, never from the entries it lists', () => {
    const r2 = { ...rounds[0], rollup: { items_total: 10, items_delivered: 3 } }
    const card = roundsOf([r2, rounds[1]], [], entries, L, null, `${L}/R2`, href, items => stages(items.length), now)!.cards[1]
    expect(card.main).toEqual({ value: '3 of 10', label: 'items on PROD' })
    expect(card.bar.map(b => b.n)).toEqual([3, 7])
    expect(card.step.sub).toBe('3/10 PROD')
    const none = roundsOf([{ ...rounds[0], rollup: undefined }, rounds[1]], [], entries, L, null, `${L}/R2`, href, items => stages(items.length), now)!.cards[1]
    expect(none.main).toEqual({ value: 'not measured', label: 'the round serves no rollup' })
    expect(none.bar).toEqual([])
  })
  // Its control: a line that writes no round reads nothing here, and its page stays as it was.
  it('a line with no round has none', () => {
    expect(roundsOf(undefined, undefined, entries, L, null, `${L}/R2`, href, () => stages(1), now)).toBeNull()
    expect(roundsOf([], [], entries, L, 'R1', `${L}/R2`, href, () => stages(1), now)).toBeNull()
  })
})

// 2026-12-06, task m_01M94M25Z4 (round review, second part): R2 was not closed and the candidate I30 (the station's
// page) was already on PROD with five commits; the page did not show it was done ahead of its round.
describe('candidates worked ahead of the round going on', () => {
  it('marks a candidate with work and names the round it is ahead of', () => {
    const r = roundsOf(rounds, [{ id: `${L}/I1`, title: 'I1' }, { id: `${L}/I30`, title: 'I30' }], entries, L, null, `${L}/R2`, href, items => stages(items.length), now, id => (id.endsWith('/I30') ? '5 commits' : null))!
    expect(r.aheadOf).toBe('R2')
    expect(r.candidates.map(c => [c.id, c.ahead])).toEqual([['I1', null], ['I30', '5 commits']])
  })

  it('counts its own commits, the commits of the items that deliver it and its tasks delivered back, none of the superseded', () => {
    const e = { id: `${L}/I30`, title: 'I30', work: ['LANE-X'], superseded: ['p@old'], evidence: [
      { kind: 'commit', ref: 'p@a', note: 'on PROD' }, { kind: 'commit', ref: 'p@old', note: 'on main' },
      { kind: 'item', ref: '11-station/I56', note: 'pending: all 2 commits on PROD, applied' },
      { kind: 'item', ref: '8-2-comm-desk/I9', note: 'unknown: no commit yet' },
    ] }
    const task = (state: string) => ({ task_id: `m_${state}`, from: 'thread:a', to: 'thread:b', summary: '', spec: { task: 't', context: ['work: LANE-X'] }, at: '2026-12-05T10:00:00Z', state, need_by: null, overdue: false })
    expect(aheadText(e as never, [task('delivered'), task('queued')] as never, true)).toBe('1 commit · commits by 11-station/I56 · 1 task delivered')
    // Tasks not read: their part is left out, never guessed.
    expect(aheadText(e as never, [], false)).toBe('1 commit · commits by 11-station/I56')
    expect(aheadText({ id: `${L}/I1`, title: 'I1' } as never, [], true)).toBeNull()
  })
})

describe('fromRoundOf', () => {
  it('marks an item carried into the round it is in, with when the round it left closed', () => {
    const ends = new Map([[`${L}/R1`, '2026-12-05T09:28:00Z']])
    expect(fromRoundOf(carried('I12'), ends)).toEqual({ text: 'from R1', title: 'R1 closed Dec 5, 3:28 AM CT without it done; carried to R2' })
    expect(fromRoundOf(entries[2], ends)).toBeNull()
  })
  // Letter m_01M93TT9X9, 2026-12-05 13:27 CT: 10-cockpit/R2 includes 8-2-comm-desk/I39 and 11-station/I52; the round's
  // lists name them with their line and what holds them, apart from the round's own numbers.
  it('lists the other lines\' items a round includes, by their own state', () => {
    const r2 = { ...rounds[0], included: [{ id: '8-2-comm-desk/I39', line: '8-2-comm-desk', title: 'wake stalled work', status: 'boundary', reason: 'waits on roster:11-station' }, { id: '11-station/I52', line: '11-station', title: 'hints', status: 'ok' }] }
    const r = roundsOf([r2, rounds[1]], [], entries, L, null, `${L}/R2`, href, items => stages(items.length), now)!
    const [done, open] = r.pickedView!.groups
    expect(done.items.map(i => i.id)).toEqual(['11-station/I52'])
    expect(open.items.at(-1)).toMatchObject({ id: '8-2-comm-desk/I39', note: "8-2-comm-desk's item", why: 'waits on roster:11-station' })
    expect(r.cards[1].main).toEqual({ value: '2 of 3', label: 'items on PROD' })
    expect(r.cards[1].lines).toContain('1 new · 2 carried in · 2 from other lines')
  })

  // a6541214, 2026-12-05: for about a minute after each platform release the lineage is not built; the ledger marks
  // such items unread (items-v3) and a past round's outcomes carry an unread key. R1 read "0 of 11 done when it
  // closed" and the round going on 0%; while any is unread the cards say they are being read, never a share.
  it('says a round is being read, not 0 done, while the ledger has items unread', () => {
    const unread: LedgerRound[] = [
      { ...rounds[0], rollup: { items_unread: 3, items_total: 3, items_delivered: 0 } },
      { ...rounds[1], outcomes: { unread: 11 } },
    ]
    const r = roundsOf(unread, [], entries, L, null, `${L}/R2`, href, items => stages(items.length), now)!
    expect(r.cards[0].main).toEqual({ value: 'reading', label: '11 items not read yet' })
    expect(r.cards[0].lines[0]).not.toMatch(/0 done|open/)
    // I41 (12-08): the round's own count and bar come from stages the page counts, which read low while the lineage is
    // not built; the card says reading and draws neither until the ledger has read every item.
    expect(r.cards[1].main).toEqual({ value: 'reading', label: '3 items not read yet' })
    expect(r.cards[1].bar).toEqual([])
    expect(r.cards[1].step.sub).toBe('reading')
    expect(r.cards[1].lines[0]).not.toMatch(/fully on PROD/)
  })
})
