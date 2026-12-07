import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type LedgerEntry, type LedgerLine, linePlanBlock } from '../lineBlocks'
import { roundScopeOf } from '../planRounds'
import { PlanDrawing } from '../PlanDrawing'

// LANE-FACE2-ROUNDS, LANE-PLAN-STRUCTURE, task m_01M93P3JJE and letter m_01M93PKRK4, 2026-12-05 PROD 12:05 CT: switching
// R1 / R2 on 10-cockpit's plan page changed only the R1 list; the goal switch, main numbers and every section still
// counted the whole line (23 items, G1 in no round). Goal, then round: a round belongs to one goal; under a goal run in
// rounds the page counts the picked round's items; All is the whole line, each goal with the round it is in now.
const L = '10-cockpit'
const at = Date.parse('2026-12-05T18:00:00Z')
const R1 = `${L}/R1`, R2 = `${L}/R2`
const item = (id: string, parent: string, over: Partial<LedgerEntry> = {}): LedgerEntry =>
  ({ id: `${L}/${id}`, kind: 'item', title: `item ${id}`, parent: `${L}/${parent}`, since: '2026-12-05T05:00:00Z', work: [`LANE-${id}`], status: 'pending', ...over })
const stay = (round: string, outcome: string, to?: string) => ({ round, joined_at: '2026-12-05T01:00:00Z', outcome, ...(to ? { to } : {}) })
const ledger: LedgerLine = {
  id: L,
  goals: [{ id: `${L}/G1`, kind: 'goal', title: 'one' }, { id: `${L}/G2`, kind: 'goal', title: 'two' }],
  items: [
    item('I1', 'G1'), item('I2', 'G1'),
    item('I12', 'G2', { round: R2, rounds: [stay(R1, 'carried', R2), stay(R2, 'in_round')] }),
    item('I21', 'G2', { round: R2, rounds: [stay(R2, 'in_round')] }),
  ],
  done: { all: [], recent: [item('I8', 'G2', { status: 'ok', rounds: [stay(R1, 'done')] }), item('I9', 'G2', { status: 'ok', rounds: [stay(R1, 'done')] })], count: 2 },
  rounds: [
    { id: R1, title: 'one', state: 'past', goals: [`${L}/G2`], started: '2026-12-05T00:58:00Z', ended: '2026-12-05T09:28:00Z', items: [`${L}/I8`, `${L}/I9`, `${L}/I12`], outcomes: { done: 2, carried: 1 }, carried_to: { [R2]: 1 } },
    { id: R2, title: 'two', state: 'current', goals: [`${L}/G2`], started: '2026-12-05T09:28:00Z', items: [`${L}/I12`, `${L}/I21`], outcomes: { in_round: 2 } },
  ],
  candidates: [],
} as unknown as LedgerLine
const plan = (round: string | null, goal: string | null = null) => {
  const b = linePlanBlock(L, { ok: true, data: ledger }, at, false, undefined, null, {}, goal, {}, undefined, null, round)
  if (b.plan?.kind !== 'line') throw new Error('no line plan')
  return b.plan
}

describe('goal, then round', () => {
  it('picks the round going on by default, the named one, and nothing with no rounds', () => {
    expect(roundScopeOf(ledger.rounds, [], null)).toMatchObject({ kind: 'round', id: 'R2' })
    expect(roundScopeOf(ledger.rounds, [], 'R1')).toMatchObject({ kind: 'round', id: 'R1', state: 'past' })
    expect(roundScopeOf(undefined, [], 'R1')).toBeNull()
  })
  // Owner 12-06: rounds are the line's sprints, kept apart from goals, so the whole line shows its round going on.
  it('the whole line shows the line\'s round going on, each goal with the round it is in now', () => {
    const p = plan(null)
    expect(p.tiles.scope).toBe(2)
    expect(p.rounds?.picked).toBe('R2')
    expect(p.goals.map(g => [g.id, g.items, g.round])).toEqual([['G1', 2, 'not run in rounds'], ['G2', 4, 'R2 now']])
    expect(p.goalRows.map(g => [g.id, g.round])).toEqual([['G1', 'not run in rounds'], ['G2', 'R2 now']])
  })
  it('a goal run in rounds counts its round going on by default; G1 is not in it', () => {
    const p = plan(null, 'G2')
    expect(p.tiles.scope).toBe(2)
    expect(p.rounds?.picked).toBe('R2')
    expect(p.inProgress.map(i => i.id).sort()).toEqual(['I12', 'I21'])
    expect(p.scope?.label).toBe('Showing G2 › R2 · the round going on · 2 items')
  })
  it('a past round counts its own items, carried ones included, as of now; round= alone names its goal', () => {
    const p = plan('R1')
    expect(p.goalShown?.id).toBe('G2')
    expect(p.tiles.scope).toBe(3)
    expect(p.done.items.map(i => i.id)).toEqual(['I8', 'I9'])
    expect(p.scope?.label).toBe('Showing G2 › R1 · past: counted as of now, not as it closed · 3 items')
    expect(p.rounds?.cards[0].href).toContain('&goal=G2&round=R1')
  })
  // I41 (LANE-FE-NO-COUNT), CoS 2026-12-06: the page counts no share of its own; a past round reads its ledger rollup
  // as every round does. (PROD 2026-12-05 12:36 CT had R1 read 100% beside "5 of 11 done when it closed"; that mismatch
  // is the ledger's to settle, not the page's to recount.)
  it('a past round reads its done share from the ledger\'s rollup', () => {
    const past = { ...ledger, rounds: ledger.rounds!.map(r => r.id === R1 ? { ...r, rollup: { percent_done: 100 } } : r) } as LedgerLine
    const b = linePlanBlock(L, { ok: true, data: past }, at, false, undefined, null, {}, null, {}, undefined, null, 'R1')
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    expect(b.plan.bar.percent).toBe(100)
  })
  // Negative control: a past round with no rollup served shows no share.
  it('a past round with no rollup served shows no share', () => {
    const past = { ...ledger, rounds: ledger.rounds!.map(r => r.id === R1 ? { ...r, rollup: undefined } : r) } as LedgerLine
    const b = linePlanBlock(L, { ok: true, data: past }, at, false, undefined, null, {}, null, {}, undefined, null, 'R1')
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    expect(b.plan.bar.percent).toBeNull()
  })
  // Task m_01M943QJ53, 2026-12-05: G2 had round cards and G1 one sentence; a goal with no round written is one round,
  // the whole goal, drawn with the same card, scope line and two lists, its numbers the sections' below.
  // The ledger serves it (6f17fab4): <goal>/R0 with implicit, the goal's loose items.
  it('a goal not run in rounds is one round, the whole goal, counted as the sections are', () => {
    const r0 = { id: `${L}/G1/R0`, title: 'one', state: 'current', parent: `${L}/G1`, implicit: true, items: [`${L}/I1`, `${L}/I2`], outcomes: {}, rollup: {} }
    const b = linePlanBlock(L, { ok: true, data: { ...ledger, rounds: [...(ledger.rounds ?? []), r0] } as unknown as LedgerLine }, at, false, undefined, null, {}, 'G1')
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    const p = b.plan
    expect(p.goals.map(g => g.round)).toEqual(['whole goal', 'R2 now'])
    expect(p.rounds?.cards.map(c => [c.tag, c.main?.value])).toEqual([['One round · whole goal', `0 of ${p.tiles.scope}`]])
    expect(p.rounds?.pickedView?.groups.reduce((n, g) => n + g.items.length, 0)).toBe(p.tiles.scope)
    expect(p.tiles.scope).toBe(2)
    expect(p.scope?.label).toBe('Showing G1 › Whole goal · one round: no round written in the ledger · 2 items')
  })
  // Its control: a line that writes no round counts the whole line as before; the frame says so in the same words.
  it('a line with no rounds is as before', () => {
    const b = linePlanBlock(L, { ok: true, data: { ...ledger, rounds: undefined } }, at)
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    expect(b.plan.tiles.scope).toBe(6)
    expect(b.plan.scope?.label).toBe('Showing Whole line · 6 items')
    expect(b.plan.goals.map(g => [g.id, g.round])).toEqual([['G1', undefined], ['G2', undefined]])
  })
})

// LANE-FACE3-NOW, task m_01M93MS1SF, 2026-12-05: the four round-3 sections appear only where their reads were asked
// (the page's live reads), so the text face and the other blocks stay as they were; with the reads they are drawn.
describe('round 3 sections', () => {
  it('appear with the team and letter reads, and not without them', () => {
    const teamIdle = { ok: true as const, data: { teams: [{ opener: 'thread:me', sides: [{ thread: 'thread:s', reason: 'working' }] }], sides_read: true } }
    const unanswered = { ok: true as const, data: { letters: [] } }
    const withReads = linePlanBlock(L, { ok: true, data: ledger }, at, false, undefined, 'me', {}, 'G2', { teamIdle, unanswered })
    if (withReads.plan?.kind !== 'line') throw new Error('no line plan')
    expect(withReads.plan.idle?.rows.map(r => r.thread)).toEqual(['s'])
    expect(withReads.plan.now?.closing.round).toBe('R2')
    expect(withReads.sections?.find(s => s.id === 'idle')?.rows.length).toBeGreaterThan(0)
    const without = linePlanBlock(L, { ok: true, data: ledger }, at, false, undefined, 'me', {}, 'G2')
    if (without.plan?.kind !== 'line') throw new Error('no line plan')
    expect(without.plan.idle).toBeUndefined()
    expect(without.sections?.find(s => s.id === 'idle')?.rows).toEqual([])
  })

  // Letter m_01M93SD7EP, 2026-12-05 PROD 13:02 CT: with goal=G2 in the address the goal switch offered All / G2 only
  // (the ledger was read cut to G2) and the head said the ledger was last written 12:16 CT where All said 12:50.
  it('offers every goal and the whole ledger\'s last write under one goal, and cuts through nested parents', () => {
    const late = { ...ledger, items: [...(ledger.items ?? []), item('I27', 'G1', { since: '2026-12-05T17:50:00Z' }), item('I30', 'I21', { since: '2026-12-05T06:00:00Z', round: R2 })] } as unknown as LedgerLine
    const b = linePlanBlock(L, { ok: true, data: late }, at, false, undefined, null, {}, 'G2')
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    expect(b.plan.goals.map(g => g.id)).toEqual(['G1', 'G2'])
    expect(b.plan.lastWrite).toBe('2026-12-05T17:50:00Z')
    expect(b.plan.inProgress.map(i => i.id)).toContain('I30')
  })

  // Letter m_01M93ZQ507, 2026-12-05 PROD 14:55 CT: Now said R2 had no close conditions while the ledger's R2 names
  // S5, S6, S7, S9, S10 and the line read carries each one's state (rounds[].standard_states).
  it('lists the round\'s close conditions with their states in Now', () => {
    const teamIdle = { ok: true as const, data: { teams: [], sides_read: true } }
    const withStd = { ...ledger, rounds: (ledger.rounds ?? []).map(r => r.id === R2 ? { ...r, standards: [`${L}/S5`], standard_states: [{ id: `${L}/S5`, title: 'five', status: 'unknown', reason: 'unmeasured: the standard names no reading' }, { id: `${L}/S6`, title: 'six', status: 'ok', reason: 'met', value: 3, target: 3 }] } : r) } as unknown as LedgerLine
    const b = linePlanBlock(L, { ok: true, data: withStd }, at, false, undefined, 'me', {}, 'G2', { teamIdle })
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    expect(b.plan.now?.closing.conditions).toEqual([
      { id: 'S5', title: 'five', status: 'unknown', reason: 'unmeasured: the standard names no reading', value: null, target: null, movedBy: [], facts: [], closedBy: [], expectedBy: null, deferredTo: null },
      { id: 'S6', title: 'six', status: 'ok', reason: 'met', value: 3, target: 3, movedBy: [], facts: [], closedBy: [], expectedBy: null, deferredTo: null },
    ])
    const html = renderToStaticMarkup(createElement(PlanDrawing, { plan: b.plan }))
    expect(html).toContain('R2 closes when')
    expect(html).not.toContain('names no standard')
  })

  // Task m_01M943ZF6F, 2026-12-05 PROD ~16:50 CT: Now could not be read: who made it, when, what each part answers, in
  // what order (still lacks mixed waiting, not moving and doing), S5 and I12 looked like one thing twice, and the line's
  // note gave no age. The column says it is the system's and when; each part its question and order; what is lacking
  // is grouped by state; a condition names the items that move it.
  it('says what Now is, groups what the round lacks by state, and ties conditions to their items', () => {
    const teamIdle = { ok: true as const, data: { teams: [], sides_read: true } }
    const withStd = { ...ledger,
      items: (ledger.items ?? []).map((e, n) => n === 0 ? { ...e, standards: [`${L}/S5`] } : e),
      rounds: (ledger.rounds ?? []).map(r => r.id === R2 ? { ...r, standard_states: [{ id: `${L}/S5`, title: 'five', status: 'unknown', reason: 'no reading' }] } : r) } as unknown as LedgerLine
    const b = linePlanBlock(L, { ok: true, data: withStd }, at, false, undefined, 'me', {}, 'G2', { teamIdle })
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    const c = b.plan.now!.closing
    const firstId = (withStd.items ?? [])[0].id.split('/').pop()!
    if (c.items.some(i => i.id === firstId)) expect(c.conditions[0].movedBy).toContain(firstId)
    const order = ['Waiting on you', 'Nobody moving', 'Waiting on someone else', 'Being done', 'Not started']
    expect(c.groups.map(g => order.indexOf(g.name))).toEqual([...c.groups.map(g => order.indexOf(g.name))].sort((x, y) => x - y))
    expect(c.groups.reduce((n, g) => n + g.items.length, 0)).toBe(c.items.length)
    const html = renderToStaticMarkup(createElement(PlanDrawing, { plan: b.plan }))
    expect(html).toContain('Worked out by the system')
    // 12-06 design review A3: Now no longer groups the round's items; plan-items alone says the groups.
    expect(html).not.toContain('still lacks')
    expect(html).toContain('Did anything the line sent')
  })
})

// PROD 2026-12-06 00:20 CT (task m_01M94T07Q9): 10-cockpit R3's list still named I13 and I14 after both left it; the
// page counted them in the round. An item whose stay in the round reads left is out of it; control: I12 still in.
describe('an item taken out of the round', () => {
  it('is not counted in it though the round still lists it', () => {
    const left = { ...ledger, items: [...ledger.items!, item('I13', 'G2', { rounds: [stay(R2, 'left')] })],
      rounds: ledger.rounds!.map(r => r.id === R2 ? { ...r, items: [...(r.items ?? []), `${L}/I13`] } : r) } as LedgerLine
    const b = linePlanBlock(L, { ok: true, data: left }, at, false, undefined, null, {}, 'G2', {}, undefined, null, null)
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    expect(b.plan.inProgress.map(i => i.id).sort()).toEqual(['I12', 'I21'])
  })
})
