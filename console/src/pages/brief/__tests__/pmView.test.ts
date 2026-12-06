import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CardGrid } from '../cards/Cards'
import { PlanScope } from '../PlanCardsView'
import { parseBriefHash } from '../briefSpec'
import { type LedgerEntry, type LedgerLine, linePlanBlock } from '../lineBlocks'
import { fullAddress } from '../briefCards'
import { planCards, rowsOf } from '../planCards'
import { cardText, sizeOf } from '../cards/cardTypes'
import { DELIVERY_RULE, DELIVERY_WORDS, EFFECT_WORDS, effectOf } from '../closeWords'
import type { MovingFacts, PlanCondition } from '../planView'

// Task m_01M94T07Q9 (pm-view, impl-brief §7/§8), 2026-12-06: the plan's cards answer when the round closes, what holds
// it, what to push today and what is shipped and waiting on its reading. Fields the ledger does not serve yet are drawn
// as not measured, never as 0.
const L = '10-cockpit'
const at = Date.parse('2026-12-06T04:00:00Z')
const R1 = `${L}/R1`, R2 = `${L}/R2`
const stay = (round: string, outcome: string) => ({ round, joined_at: '2026-12-05T01:00:00Z', outcome })
const item = (id: string, over: Partial<LedgerEntry> = {}): LedgerEntry =>
  ({ id: `${L}/${id}`, kind: 'item', title: `item ${id}`, parent: `${L}/G2`, since: '2026-12-05T05:00:00Z', work: [`LANE-${id}`], status: 'pending', round: R2, rounds: [stay(R2, 'in_round')], ...over })
const base = (verifying: unknown) => ({
  id: L,
  goals: [{ id: `${L}/G2`, kind: 'goal', title: 'two' }],
  standards: [{ id: `${L}/S5`, title: 'five', parent: `${L}/G2` }, { id: `${L}/S6`, title: 'six', parent: `${L}/G2` }],
  items: [
    // Due within the day: until 12 h out.
    item('I12', { standards: [`${L}/S5`], until: '2026-12-06T16:00:00Z' }),
    // Shipped, its verify date past and the standard unmet: the ledger reads it warn.
    item('I13', { standards: [`${L}/S5`], status: 'warn', stage: 'shipped_verifying', shipped_at: '2026-12-05T10:00:00Z', verify_due: '2026-12-05T20:00:00Z' }),
    item('I21'),
  ],
  done: { recent: [item('I9', { status: 'ok', standards: [`${L}/S6`], round: R1, rounds: [stay(R1, 'done')] })], count: 1 },
  rounds: [
    { id: R1, title: 'one', state: 'past', goals: [`${L}/G2`], started: '2026-12-05T00:58:00Z', ended: '2026-12-05T09:28:00Z', items: [`${L}/I9`], outcomes: { done: 1 } },
    { id: R2, title: 'two', state: 'current', goals: [`${L}/G2`], started: '2026-12-05T09:28:00Z', items: [`${L}/I12`, `${L}/I13`, `${L}/I21`], outcomes: { in_round: 3 },
      standards: [`${L}/S5`, `${L}/S6`], standard_states: [{ id: `${L}/S5`, title: 'five', status: 'unknown', reason: 'no reading' }, { id: `${L}/S6`, title: 'six', status: 'ok' }] },
  ],
  candidates: [],
  ...(verifying === undefined ? {} : { verifying }),
}) as unknown as LedgerLine
const served = (warn = true) => [{ id: `${L}/I13`, title: 'item I13', round: R2, shipped_at: '2026-12-05T10:00:00Z', verify_due: warn ? '2026-12-05T20:00:00Z' : '2026-12-08T20:00:00Z', reason: 'reading bound, no number yet' }]
const noWaits = { wait_cycles: [], seat_wait_pairs: [], waits_unowned: { count: 0, ids: [] } }
const view = (ledger: LedgerLine, round: string | null = null, structure: unknown = noWaits) => {
  const lines = structure === null ? {} : { lines: { ok: true, data: { structure } } }
  const b = linePlanBlock(L, { ok: true, data: ledger }, at, false, undefined, null, {}, 'G2', { unanswered: { ok: true, data: { letters: [] } }, ...lines } as never, undefined, null, round)
  if (b.plan?.kind !== 'line') throw new Error('no line plan')
  return b.plan
}
const scope = { days: 7, line: L, goal: 'G2', round: null }
const cards = (ledger: LedgerLine, round: string | null = null, structure: unknown = noWaits) =>
  planCards(view(ledger, round, structure), ['plan-conclusion', 'plan-items', 'plan-push-today', 'plan-verifying'], { line: L, now: at, full: (id, group, row) => fullAddress(scope, id, group, row) })
const byId = (cs: ReturnType<typeof cards>, id: string) => cs.find(c => c.id === id)!

// Task m_01M963PTXW (2026-12-06, the plan page's Delivered card): the round's items and how far each got to PROD, one
// row per item however many standards it moves, delivery words only, a ✓ or an empty box. The main number counts items
// with every commit on PROD; whether they hold once live is the owed page's, behind the verify link. Returned
// m_01M967FTGE (PROD 11:50 CT): I23 and I21 sat folded outside the list and the number; every item of the round counts.
describe('pm-view: Delivered, the round\'s items on PROD', () => {
  const c = () => byId(cards(base(served())), 'plan-conclusion')
  it('lists every item of the round once, not on PROD first: I12, I21 (moves no standard), then I13 folded on PROD', () => {
    expect(c().name).toBe('Delivered')
    expect(c().table!.rows.map(r => r.id)).toEqual(['i-I12', 'i-I21', 'g-on-prod', 'i-I13'])
    expect(c().table!.rows.find(r => r.id === 'i-I13')!.cells.map(x => x.text)).toEqual(['✓', 'I13 item I13', 'on PROD', '–'])
    expect(c().table!.rows.find(r => r.id === 'i-I12')!.cells.slice(0, 3).map(x => x.text)).toEqual(['☐', 'I12 item I12', 'not started'])
  })
  it('counts items on PROD of all, with the share beside', () => {
    expect(c().main).toEqual({ value: '1 of 3', unit: 'on PROD', pct: '33%' })
  })
  // The acceptance: an item with every commit on PROD that the audit has not judged counts as delivered.
  it('counts an item on PROD the audit has not judged as delivered', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I12')) Object.assign(e, { progress: { done: 3, total: 3 }, accepted_at: null })
    expect(byId(cards(l), 'plan-conclusion').main).toEqual({ value: '2 of 3', unit: 'on PROD', pct: '67%' })
  })
  // Negative control: some of its commits on PROD is not delivered.
  it('does not count an item with some of its commits on PROD', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I12')) Object.assign(e, { progress: { done: 2, total: 3 } })
    const k = byId(cards(l), 'plan-conclusion')
    expect(k.main.value).toBe('1 of 3')
    expect(k.table!.rows.find(r => r.id === 'i-I12')!.cells.slice(0, 3).map(x => x.text)).toEqual(['☐', 'I12 item I12', '2 of 3 commits on PROD'])
  })
  it('links to the verify page with the share the audit reached of the items on PROD', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I13')) Object.assign(e, { accepted_at: '2026-12-05T12:00:00Z' })
    for (const e of l.items!) if (e.id.endsWith('/I12')) Object.assign(e, { progress: { done: 3, total: 3 }, accepted_at: null })
    expect(byId(cards(l), 'plan-conclusion').link).toMatchObject({ text: 'verify 50% ›', href: '#brief?preset=verify&line=10-cockpit' })
  })
  // PROD 5ee865f2f 12:23 CT: once I21 (moving no standard) joined the list, verify lost its number: its acceptance was
  // not carried. An item of the round that moves no standard carries its acceptance too.
  it('counts the acceptance of an item that moves no standard in verify', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I13')) Object.assign(e, { accepted_at: '2026-12-05T12:00:00Z' })
    l.done!.recent!.push(item('I22', { status: 'ok', accepted_at: null } as Partial<LedgerEntry>))
    l.rounds![1].items!.push(`${L}/I22`)
    const k = byId(cards(l), 'plan-conclusion')
    expect(k.table!.rows.find(r => r.id === 'i-I22')!.cells[0].text).toBe('✓')
    expect(k.link!.text).toBe('verify 50% ›')
  })
  // Negative control: acceptance not served for an item on PROD, so no share is made up.
  it('writes verify with no number while the ledger serves no acceptance', () => {
    expect(c().link!.text).toBe('verify ›')
  })
  it('counts an item moving two standards once', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I12')) e.standards = [`${L}/S5`, `${L}/S6`]
    const k = byId(cards(l), 'plan-conclusion')
    expect(k.table!.rows.filter(r => r.id.endsWith('-I12')).map(r => r.id)).toEqual(['i-I12'])
    expect(k.main.value).toBe('1 of 3')
  })
  it('carries no rounds line and no old totals line', () => {
    expect(c().side!.join(' ')).not.toMatch(/→|measured \d+ of/)
    expect(c().foot).toEqual(['3 items in R2'])
  })
  // An item of the round that moves no standard is a row like any other; only what is on PROD folds (LANE-PLAN-ARCHIVE-FOLD).
  it('folds only the items on PROD: the item moving no standard is a row, counted', () => {
    const t = c().table!
    expect(t.rows.filter(r => r.group).map(r => r.id)).toEqual(['g-on-prod'])
    expect(t.rows.find(r => r.id === 'i-I21')!.cells.slice(0, 3).map(x => x.text)).toEqual(['☐', 'I21 item I21', 'not started'])
    const html = renderToStaticMarkup(createElement(CardGrid, { cards: [c()] }))
    expect(html).toContain('aria-expanded="false">▸ On PROD · 1</button>')
    expect(html).toContain('I21 item I21')
  })
  // Negative control: a past round lists only what it closed on.
  it('adds no such group to a past round', () => {
    expect(byId(cards(base(served()), 'R1'), 'plan-conclusion').table!.rows.some(r => r.id === 'i-I21')).toBe(false)
  })
  // Only ✓ and ☐; no audit, acceptance or observation word anywhere on the card.
  it('draws only the two ticks and no verify word but the link', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I13')) Object.assign(e, { accepted_at: null, status: 'warn', status_reason: 'the audit concluded 部分', evidence: [{ kind: 'audit', ref: 'sha256:aa' }] })
    const k = byId(cards(l), 'plan-conclusion')
    const html = renderToStaticMarkup(createElement(CardGrid, { cards: [k] }))
    expect(html).not.toMatch(/audit|accepted|Observations|Owed|◐|○|card-dot/)
    const ticks = new Set(k.table!.rows.filter(r => !r.group).map(r => r.cells[0].text))
    expect([...ticks].every(t => t === '✓' || t === '☐')).toBe(true)
  })
})

describe('pm-view: Push today', () => {
  it('lists each item once: I12 due within the day, I13 verify late, I21 nothing to push', () => {
    const c = byId(cards(base(served())), 'plan-push-today')
    const ids = c.exceptions.map(e => e.text.split(' ')[0])
    expect(ids).toEqual(['I12', 'I13'])
    expect(new Set(ids).size).toBe(ids.length)
    expect(c.exceptions.find(e => e.text.startsWith('I13'))!.text).toContain('verify past')
  })
  // PROD 2026-12-06 03:13 CT, whole line: sixteen rows ran 355 px into a 156 px card. Three rows and a count of the rest.
  it('keeps three rows and counts the rest on a fourth that opens the full list', () => {
    const l = base(served())
    for (const n of [50, 51, 52, 53]) l.items!.push(item(`I${n}`, { until: '2026-12-06T12:00:00Z' }))
    const c = byId(cards(l), 'plan-push-today')
    expect(c.main.value).toBe('6')
    expect(c.exceptions).toHaveLength(4)
    expect(c.exceptions[3]).toMatchObject({ text: '3 more to push', aside: 'all ›' })
    expect(c.exceptions[3].href).toContain('b=plan-push-today')
  })
  // Negative control of the case above: shipped, not yet past its verify date, so nobody is pushed for it.
  it('does not push a shipped item before its verify date', () => {
    const ledger = base(served(false))
    for (const e of ledger.items!) if (e.id.endsWith('/I13')) e.status = 'pending'
    const c = byId(cards(ledger), 'plan-push-today')
    expect(c.exceptions.map(e => e.text.split(' ')[0])).toEqual(['I12'])
  })
  it('folds into the strip when nothing is to push, and says verify late is not measured without the list', () => {
    const ledger = base([])
    ledger.items = ledger.items!.filter(e => e.id.endsWith('/I21'))
    const empty = byId(cards(ledger), 'plan-push-today')
    expect(empty.exceptions).toEqual([])
    expect(sizeOf(empty)).toBe('clear')
    const unserved = byId(cards(base(undefined)), 'plan-push-today')
    expect(unserved.owed?.join(' ')).toContain('verify_due')
    expect(sizeOf(unserved)).not.toBe('clear')
  })
})

// Task m_01M9557W4D, 2026-12-06: observations and debt fold into one small Owed card; it reads the goal's rounds, not
// the picked one, so it is the same under every round.
describe('pm-view: Owed', () => {
  it('reads the same whichever round is picked', () => {
    const now = byId(cards(base(served())), 'plan-verifying')
    const past = byId(cards(base(served()), 'R1'), 'plan-verifying')
    expect(now.name).toBe('Owed')
    expect(now.main.unit).toBe('owed')
    expect(cardText(past)).toBe(cardText(now))
  })
  // CoS m_01M959BSP1: the card read "1 observations open" while four items were verifying. It counts the standards with
  // an observation date (expected_by or an item's verify_due) that are not met, delivered or not, and says so.
  it('counts dated standards not met, whether or not their delivery is in, and says the rule', () => {
    const c = byId(cards(base(served())), 'plan-verifying')
    expect(c.main.value).toBe('1')
    expect(c.say).toContain('1 dated standards not met')
  })
  // Negative control: a standard with no date (S6, met; and no verify_due) is not counted.
  it('leaves out a standard with no observation date', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I13')) delete (e as Partial<LedgerEntry>).verify_due
    expect(byId(cards(l), 'plan-verifying').main.value).toBe('0')
  })
  it('counts an open observation once its delivery is in: S5 delivered, past due and unmet', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I12')) Object.assign(e, { stage: 'verify_overdue', status: 'warn', shipped_at: '2026-12-05T11:00:00Z', verify_due: '2026-12-05T20:00:00Z' })
    const c = byId(cards(l), 'plan-verifying')
    expect(c.main.value).toBe('1')
    expect(c.say).toContain('overdue 1')
  })
  it('keeps a verifying item out of Items: the round there holds I12 and I21 only', () => {
    const c = byId(cards(base(served())), 'plan-items')
    const chips = c.groups!.flatMap(g => g.chips.map(x => x.id))
    expect(chips).not.toContain('I13')
    expect(chips.sort()).toEqual(['I12', 'I21'])
  })
})

// get_ledger 2026-12-06 (task m_01M94T07Q9, delivered fields): a round's standard_states carry every item naming the
// standard, other lines' included; Delivered draws each as a row, named with its line.
describe('pm-view: the round condition fields', () => {
  it('draws the other line\'s open item as a row of its standard', () => {
    const ledger = base(served())
    const r2 = ledger.rounds!.find(r => r.id === R2) as unknown as { standard_states: Record<string, unknown>[] }
    Object.assign(r2.standard_states[0], { expected_by: '2026-12-08T06:00:00Z', items: [{ id: '11-station/I52', line: '11-station', open: true }, { id: `${L}/I12`, open: true }] })
    const row = byId(cards(ledger), 'plan-conclusion').table!.rows.find(r => r.id === 'i-I52')!
    expect(row.cells[1].title).toContain('11-station/I52')
  })
})

// PROD 2026-12-06 00:00 CT, 10-cockpit R3: the table and side lines cut the card's last lines at two rows; it takes a
// third. The punch list of the fixture has five rows; the control is the past round R1, which has none.
describe('pm-view: Closes when keeps every line on the card', () => {
  const html = (x: ReturnType<typeof byId>) => renderToStaticMarkup(createElement(CardGrid, { cards: [x] }))
  it('takes a third row when the punch list has more than three rows', () => {
    expect(html(byId(cards(base(served())), 'plan-conclusion'))).toContain('data-tall')
  })
  // PROD 2026-12-06 02:34 CT, 10-cockpit R3: twelve rows and the legend ran 662 px into a 488 px card. A long list takes
  // more grid rows; the words fold into one line, the rule of closing stays.
  it('takes as many grid rows as a long punch list needs, with the words folded', () => {
    const l = base(served())
    for (const n of [40, 41, 42, 43, 44, 45]) l.items!.push(item(`I${n}`, { standards: [`${L}/S5`] }))
    const h = html(byId(cards(l), 'plan-conclusion'))
    expect(h).toContain('data-rows')
    expect(h).toContain('--hero-rows:span 4')
    expect(h).toContain('data-fold')
    expect(h).toContain('class="card-tlegend-note card-tlegend-fold"')
  })
  it('keeps two rows for a short table (control)', () => {
    expect(html(byId(cards(base(served()), 'R1'), 'plan-conclusion'))).not.toContain('data-tall')
  })
})

// Task m_01M94T07Q9 add-on m_01M94WH2XX, 2026-12-06: the all-lines ledger's wait graph puts a wait that closes a cycle
// and one nobody owns first in Push today, and the pairs of lines waiting on each other in Depends on.
describe('pm-view: the wait graph', () => {
  it('pushes an item in a wait cycle and one waiting on nobody first, each once', () => {
    const c = byId(cards(base(served()), null, { wait_cycles: [[`${L}/I21`, '11-station/I52']], seat_wait_pairs: [], waits_unowned: { count: 1, ids: [`${L}/I12`] } }), 'plan-push-today')
    expect(c.exceptions.map(e => e.text.split(' ')[0])).toEqual(['I21', 'I12', 'I13'])
    expect(c.exceptions[0].text).toContain('wait cycle I21 → I52')
    expect(c.say).toContain('wait cycles 1 · unowned waits 1')
  })
  it('says the wait graph is not measured when the all-lines ledger was not read, and does not fold', () => {
    const ledger = base([])
    ledger.items = ledger.items!.filter(e => e.id.endsWith('/I21'))
    const c = byId(cards(ledger, null, null), 'plan-push-today')
    expect(c.owed).toEqual(['wait graph'])
    expect(sizeOf(c)).not.toBe('clear')
  })
  it('names this line\'s pairs in Depends on and leaves other lines\' pairs out', () => {
    const v = view(base(served()), null, { wait_cycles: [], seat_wait_pairs: [{ lines: ['1-plan', L], items: [['1-plan/I2'], [`${L}/I12`]] }, { lines: ['1-plan', '5-approvals'], items: [['1-plan/I2'], ['5-approvals/I3']] }], waits_unowned: { count: 0, ids: [] } })
    expect(v.waits?.pairs).toEqual([{ other: '1-plan', mine: ['I12'], theirs: ['1-plan/I2'] }])
  })
})

// Task m_01M94T07Q9 (pm-view impl-brief §3, §7), 2026-12-06: one order for the whole page. Every order puts the same
// items on the page and only moves them; the blocks the order means nothing to do not move.
describe('pm-view: the page order', () => {
  const ledger = () => {
    const l = base(served())
    l.items!.push(item('I30', { until: '2026-12-09T16:00:00Z', waiting_on: '8-3-metrics' } as Partial<LedgerEntry>))
    l.done!.recent!.push(item('I31', { status: 'ok', rounds: [stay(R2, 'done')] }))
    l.done!.count = 2
    l.rounds![1].items!.push(`${L}/I31`)
    return l
  }
  const ordered = (order: 'urgency' | 'flow' | 'due' | 'who') =>
    planCards(view(ledger()), ['plan-conclusion', 'plan-items', 'plan-push-today', 'plan-verifying', 'plan-depends'], { line: L, now: at, order, full: (id, group, row) => fullAddress({ ...scope, order }, id, group, row) })
  const chipIds = (cs: ReturnType<typeof ordered>) => byId(cs, 'plan-items').groups!.flatMap(g => g.chips.map(ch => ch.id))
  it('puts the same items on the page under every order, only in another order', () => {
    const want = [...chipIds(ordered('urgency'))].sort()
    expect(want.length).toBeGreaterThan(2)
    for (const o of ['flow', 'due', 'who'] as const) expect([...chipIds(ordered(o))].sort()).toEqual(want)
  })
  it('groups by until under due, nearest first, no date after the dated ones and done last', () => {
    const labels = byId(ordered('due'), 'plan-items').groups!.map(g => g.label)
    expect(labels.indexOf('Within a day')).toBeLessThan(labels.indexOf('No date'))
    expect(labels.at(-1)).toBe('Done')
  })
  it('names the party under who, and the say line says the order', () => {
    const c = byId(ordered('who'), 'plan-items')
    expect(c.groups!.map(g => g.label)).toContain('8-3-metrics')
    expect(c.say).toContain('by who')
  })
  it('draws the bar in stages under flow, done first', () => {
    const parts = (byId(ordered('flow'), 'plan-items').chart as { parts: { stage?: string }[] }).parts
    expect(parts[0].stage).toBe('done')
  })
  // Fixed blocks: the same rows under every order; a fixed card says its own order in the head once another is picked.
  it('keeps Push today and Verifying as they are under every order', () => {
    const rowsOf = (o: 'urgency' | 'due') => ['plan-push-today', 'plan-verifying'].map(id => byId(ordered(o), id).exceptions.map(e => e.text))
    expect(rowsOf('due')).toEqual(rowsOf('urgency'))
    expect(byId(ordered('due'), 'plan-depends').scope).toContain('by dependency')
    expect(byId(ordered('urgency'), 'plan-depends').scope).not.toContain('by dependency')
  })
})

// Task m_01M94T07Q9 (pm-view impl-brief §5, §8), 2026-12-06: a date the line wrote carries ✎; once its until has passed
// it also carries △. Commit times are not in the page's reads, so △ for commits after the wait is never drawn.
// Task m_01M963PTXW: Delivered's Until draws the date alone, "past" once it has gone by; ✎ and who wrote it on hover.
describe('pm-view: provenance marks', () => {
  const withUntil = (until: string) => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I12')) e.until = until
    return l
  }
  const untilCell = (l: LedgerLine) => byId(cards(l), 'plan-conclusion').table!.rows.find(r => r.id === 'i-I12')!.cells[3].text
  it('writes an until that has passed as past <date>', () => {
    expect(untilCell(withUntil('2026-12-05T16:00:00Z'))).toBe('past Dec 5')
  })
  // Negative control: an until still ahead is its date alone.
  it('writes an until still ahead as its date', () => {
    expect(untilCell(withUntil('2026-12-06T16:00:00Z'))).toBe('Dec 6')
  })
  it('draws no △ for commits after the wait: the page reads no commit times', () => {
    const texts = byId(cards(withUntil('2026-12-09T16:00:00Z')), 'plan-items').groups!.flatMap(g => g.chips.map(c => c.aside))
    expect(texts.some(t => t.includes('△'))).toBe(false)
  })
})

// Task m_01M963PTXW: a past round reads its own items and when it closed, counted as they stand now.
describe('pm-view: Delivered for a past round', () => {
  const past = () => {
    const l = base(served())
    const r1 = l.rounds![0] as unknown as Record<string, unknown>
    r1.standards = [`${L}/S6`]
    r1.standard_states = [{ id: `${L}/S6`, title: 'six', status: 'ok' }]
    return byId(cards(l, 'R1'), 'plan-conclusion')
  }
  it('reads the picked past round: its rows, when it closed and the number now', () => {
    const c = past()
    expect(c.name).toBe('Delivered')
    expect(c.table!.rows.map(r => r.id)).toEqual(['g-on-prod', 'i-I9'])
    expect(c.side!.join(' ')).toContain('R1 ended')
    expect(c.main).toEqual({ value: '1 of 1', unit: 'on PROD', pct: '100%' })
    expect(c.say).not.toContain('ticked')
  })
})

// CoS m_01M96C3P2G (2026-12-06, additions to m_01M963PTXW): a past round "ended", not "closed"; the number says how many
// left undelivered; each undelivered row says where it went, only as its stay in the ledger reads; the state's first
// word is a role-coloured tag. Fixture: R1 also held I12 (carried to R2), I30 (dropped), I31 (moved out of rounds) and
// I32 (no stay for R1: not measured).
describe('pm-view: a past round ended, and where its undelivered items went', () => {
  const ledger = () => {
    const l = base(served())
    const r1 = l.rounds![0] as unknown as Record<string, unknown>
    r1.items = [`${L}/I9`, `${L}/I12`, `${L}/I30`, `${L}/I31`, `${L}/I32`]
    for (const e of l.items!) if (e.id.endsWith('/I12')) e.rounds = [{ round: R1, joined_at: '2026-12-05T01:00:00Z', outcome: 'carried', to: R2 } as never, stay(R2, 'in_round') as never]
    l.items!.push(item('I30', { round: null as never, rounds: [stay(R1, 'dropped')] as never }))
    l.items!.push(item('I31', { round: null as never, rounds: [stay(R1, 'left')] as never }))
    l.items!.push(item('I32', { round: null as never, rounds: [] as never }))
    return l
  }
  const c = () => byId(cards(ledger(), 'R1'), 'plan-conclusion')
  const state = (id: string) => c().table!.rows.find(r => r.id === `i-${id}`)!.cells[2]
  it('says ended and its date, never closed', () => {
    const k = c()
    expect(k.scope).toBe('G2 › R1 · ended Dec 5')
    expect(cardText(k)).not.toMatch(/closed/)
    expect(k.side!.join(' ')).toContain('R1 ended Dec 5, 3:28 AM CT')
  })
  it('counts every item the round held, and says how many left undelivered', () => {
    expect(c().main).toEqual({ value: '1 of 5', unit: 'on PROD', pct: '20%', aside: '4 left undelivered' })
  })
  it('writes where each undelivered item went, as its stay reads', () => {
    expect(state('I12').text).toBe('not started · carried to R2')
    expect(state('I30').text).toBe('not started · dropped')
    expect(state('I31').text).toBe('not started · moved out of rounds')
    expect(state('I32').text).toBe('not started · where it went: not measured')
  })
  // PROD 12-06 13:53 CT, 1280 px: the destination was cut ("carri…"); 14:23 CT, 390 px: "blocked · 8-3-m…". Every
  // state wraps in its cell.
  it('wraps every state, with a destination or not', () => {
    expect(state('I12').wrap).toBe(true)
    expect(state('I9').wrap).toBe(true)
  })
  // Negative control: a delivered item of the past round carries no destination.
  it('adds no destination to an item on PROD', () => {
    expect(state('I9').text).toBe('on PROD')
  })
  // Negative control: the current round has no aside and no destinations.
  it('keeps the current round as it was', () => {
    const k = byId(cards(ledger()), 'plan-conclusion')
    expect(k.main.aside).toBeUndefined()
    expect(k.table!.rows.some(r => / · (carried|dropped|moved out)/.test(r.cells[2]?.text ?? ''))).toBe(false)
  })
  it('draws the first word as a tag in its role and the rest in the secondary colour', () => {
    expect(state('I9').chip).toEqual({ role: 'success', word: 'on PROD' })
    expect(state('I30').chip).toEqual({ role: 'neutral', word: 'not started' })
    // The on-PROD rows fold at first; drawn unfolded to see the success tag.
    const k = c()
    const html = renderToStaticMarkup(createElement(CardGrid, { cards: [{ ...k, table: { ...k.table!, rows: k.table!.rows.map(({ under: _u, ...r }) => r) } }] }))
    expect(html).toContain('<span class="card-chip bg-success/15 text-success">on PROD</span>')
    expect(html).toContain('<span class="card-chip bg-muted text-muted-foreground">not started</span><span class="text-muted-foreground"> · dropped</span>')
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b/i)
  })
})

// CoS m_01M96C3P2G: the four tags, one each; any other state (1 of 3 commits on PROD) is plain text.
describe('pm-view: state tags, one case each', () => {
  const cellOf = (over: Record<string, unknown>) => {
    const l = base(served(false))
    for (const e of l.items!) if (e.id.endsWith('/I12')) Object.assign(e, over)
    return byId(cards(l), 'plan-conclusion').table!.rows.find(r => r.id === 'i-I12')!.cells[2]
  }
  it('blocked in danger', () => expect(cellOf({ status: 'boundary', waiting_on: '8-3-metrics' }).chip).toEqual({ role: 'danger', word: 'blocked' }))
  // PROD 12-06 14:58 CT, R2 I18: the line's whole wait sentence wrapped the row to five lines; cut to 30, whole on hover.
  it('cuts a long wait to 30 characters, whole in the title', () => {
    const long = 'UI 参谋长（thread:local_716b8924）：交付卡、审计页、Earlier 下拉上 PROD 后重新评一遍，12-08 CT 前'
    const x = cellOf({ status: 'boundary', waiting_on: long })
    expect(x.text.length).toBeLessThanOrEqual('blocked · '.length + 30)
    expect(x.title).toContain('12-08 CT 前')
  })
  // PROD 12-06 15:30 CT, R2 I18 (I7 check): the cut still showed "(thread:local_716b8924)"; the wait is named by its head.
  it('names a wait sentence by its head, never its thread id', () => {
    const x = cellOf({ status: 'boundary', waiting_on: 'UI 参谋长 (thread:local_716b8924-70f4) re-judges after PROD' })
    expect(x.text).toBe('blocked · UI 参谋长')
    expect(x.title).toContain('thread:local_716b8924')
  })
  it('waits on in warning', () => expect(cellOf({ status: 'pending', progress: { done: 18, total: 18 }, delivered_by: ['8-3-metrics/I9'], status_reason: 'delivered by 1 items: 1 pending' }).chip).toEqual({ role: 'warning', word: 'waits on' }))
  it('not started in neutral', () => expect(cellOf({ status: 'unknown' }).chip).toEqual({ role: 'neutral', word: 'not started' }))
  // Negative control: a state none of the four names gets no tag.
  it('no tag for k of n commits on PROD', () => expect(cellOf({ progress: { done: 1, total: 3 } }).chip).toBeUndefined())
})

// CoS m_01M96DGJV5 (PROD 13:32 CT): an item no commit measures (10-cockpit/I17, measured_by self) read "not started", as if
// no one had touched it. The ledger's measured_by as served says which; the page infers none.
describe('pm-view: an item no commit measures', () => {
  const rowOf = (id: string, over: Record<string, unknown>) => {
    const l = base(served(false))
    for (const e of l.items!) if (e.id.endsWith(`/${id}`)) Object.assign(e, over)
    const k = byId(cards(l), 'plan-conclusion')
    return { cell: k.table!.rows.find(r => r.id === `i-${id}`)!.cells, main: k.main }
  }
  it('self-reported, on a standard\'s mover (I12) and on an item moving none (I21), still an empty box and counted', () => {
    for (const id of ['I12', 'I21']) {
      const { cell, main } = rowOf(id, { status: 'unknown', measured_by: 'self' })
      expect(cell.slice(0, 3).map(x => x.text)).toEqual(['☐', `${id} item ${id}`, 'no commits · self-reported'])
      expect(cell[2].chip).toEqual({ role: 'neutral', word: 'no commits' })
      expect(main.value).toBe('1 of 3')
    }
  })
  it('nothing measures it', () => expect(rowOf('I12', { status: 'unknown', measured_by: 'none' }).cell[2].text).toBe('no commits · nothing measures it'))
  // Negative control: measured by commits, with none yet, still reads not started.
  it('commits measure it: not started', () => expect(rowOf('I12', { status: 'unknown', measured_by: 'commits' }).cell[2].text).toBe('not started'))
})

// 2026-12-06, platform 4f098031 (stage verify_overdue): the ledger leaves an item past verify_due out of its verifying
// list and reads it warn with stage verify_overdue. Positive case: it is pushed today and kept, warn, in Verifying;
// the negative control is the shipped-before-its-date case in Push today above.
describe('pm-view: a reading past verify_due', () => {
  const ledger = () => {
    const l = base(served(false))
    for (const e of l.items!) if (e.id.endsWith('/I13')) Object.assign(e, { status: 'pending' })
    l.items!.push(item('I40', { standards: [`${L}/S5`], status: 'warn', stage: 'verify_overdue', shipped_at: '2026-12-04T10:00:00Z', verify_due: '2026-12-05T06:00:00Z', status_reason: 'past its date' } as Partial<LedgerEntry>))
    return l
  }
  it('pushes it today, asking the reading of its standard', () => {
    const c = byId(cards(ledger()), 'plan-push-today')
    const row = c.exceptions.find(e => e.text.startsWith('I40'))!
    expect(row.text).toContain('△ verify past Dec 5')
    expect(row.aside).toBe('ask the reading of S5 ›')
  })
  // Its commits are on PROD: Delivered ticks it; its reading is the owed page's.
  it('ticks it on PROD in Delivered', () => {
    const row = byId(cards(ledger()), 'plan-conclusion').table!.rows.find(r => r.id === 'i-I40')!
    expect(row.cells[0].text).toBe('✓')
  })
  it('says who wrote a wait and when on the ✎ hover, from wait_said', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I12')) Object.assign(e, { wait_said: { by: 'thread:local_x', at: '2026-12-05T21:03:00Z' } })
    const cell = byId(cards(l), 'plan-conclusion').table!.rows.find(r => r.id === 'i-I12')!.cells[3]
    expect(cell.title).toContain('✎ written by thread:local_x Dec 5, 3:03 PM CT')
  })
})

// Task m_01M963PTXW, 2026-12-06: Delivered says delivery alone, a ✓ or an empty box and one word set
// (closeWords.ts DELIVERY_WORDS); one case per word.
describe('pm-view: delivery words, one case each', () => {
  const rowOf = (mut: (l: LedgerLine) => void, id = 'i-I12') => { const l = base(served(false)); mut(l); return byId(cards(l), 'plan-conclusion').table!.rows.find(r => r.id === id)!.cells }
  const setItem = (l: LedgerLine, id: string, over: Record<string, unknown>) => { for (const e of l.items!) if (e.id.endsWith(`/${id}`)) Object.assign(e, over) }
  it('✓ on PROD: its commits are on PROD and the audit reached it', () => {
    const c = rowOf(l => setItem(l, 'I13', { accepted_at: '2026-12-05T12:00:00Z' }), 'i-I13')
    expect([c[0].text, c[2].text]).toEqual(['✓', 'on PROD'])
  })
  // PROD 2026-12-06 03:46 CT, round=R2: I14 carried accepted_at and read "0 of 7 commits on PROD".
  it('✓ on PROD: the audit reached it, whatever its commits read', () => {
    const c = rowOf(l => setItem(l, 'I12', { accepted_at: '2026-12-05T12:00:00Z', progress: { done: 0, total: 7 } }))
    expect([c[0].text, c[2].text]).toEqual(['✓', 'on PROD'])
  })
  it('✓ on PROD: on PROD and the audit has not judged it', () => {
    const c = rowOf(l => setItem(l, 'I13', { accepted_at: null }), 'i-I13')
    expect([c[0].text, c[2].text]).toEqual(['✓', 'on PROD'])
  })
  it('☐ k of n commits on PROD: some of its commits reached PROD', () => {
    const c = rowOf(l => setItem(l, 'I12', { progress: { done: 1, total: 3 } }))
    expect([c[0].text, c[2].text]).toEqual(['☐', '1 of 3 commits on PROD'])
  })
  it('☐ not started: no commit on PROD and nothing waiting', () => {
    const c = rowOf(l => setItem(l, 'I12', { status: 'unknown' }))
    expect([c[0].text, c[2].text]).toEqual(['☐', 'not started'])
  })
  it('☐ blocked · <seat>: waits on a seat, until in its own column', () => {
    const c = rowOf(l => setItem(l, 'I12', { status: 'boundary', waiting_on: '8-3-metrics' }))
    expect([c[0].text, c[2].text, c[3].text]).toEqual(['☐', 'blocked · 8-3-metrics', 'Dec 6'])
  })
  it('☐ blocked · <seat>: names the seat its wait.on gives', () => {
    const c = rowOf(l => setItem(l, 'I12', { status: 'boundary', waiting_on: 'the reading of S5 (owed)', wait: { what: 'the reading', on: ['8-3-metrics/I9'] } }))
    expect(c[2].text).toBe('blocked · 8-3-metrics')
  })
  // CoS m_01M95CW8VZ 2026-12-06: I24 and I13 waited on another line's item with their own commits in.
  // Returned m_01M967FTGE: I24 drew an empty box with "on PROD · waits on 8-2-comm-desk/I40", cut at 390 to "on
  // PROD · waits o…". A row with an empty box never starts with on PROD; its own commits are said on hover.
  it('☐ waits on <item>: own commits all on PROD, another line delivers the rest', () => {
    const c = rowOf(l => setItem(l, 'I12', { status: 'pending', progress: { done: 18, total: 18 }, delivered_by: ['8-3-metrics/I9'], status_reason: 'delivered by 1 items: 1 pending' }))
    expect([c[0].text, c[2].text]).toEqual(['☐', 'waits on 8-3-metrics/I9'])
    expect(c[2].title).toBe('own commits on PROD; waits on 8-3-metrics/I9')
  })
  // Negative control for the case above: commits not all in yet, it still reads k of n.
  it('☐ k of n: delivered_by set but its own commits not all on PROD', () => {
    const c = rowOf(l => setItem(l, 'I12', { status: 'pending', progress: { done: 5, total: 18 }, delivered_by: ['8-3-metrics/I9'] }))
    expect([c[0].text, c[2].text]).toEqual(['☐', '5 of 18 commits on PROD'])
  })
  // CoS m_01M959BSP1 (PROD 12-06 03:05 CT, I24 18 of 18 under ○ while the line said more was to come).
  it('☐ more to come: every commit so far on PROD and the ledger says more', () => {
    const c = rowOf(l => setItem(l, 'I12', { progress: { done: 18, total: 18 }, status_reason: 'all 18 commits on PROD or applied; more to come (more)', text: 'the Owed page' }))
    expect([c[0].text, c[2].text]).toEqual(['☐', 'more to come'])
    expect(c[2].title).toBe('own commits on PROD; still owed: the Owed page')
  })
  // Every empty-box row of the fixture with each word: none starts with on PROD.
  it('never starts an empty box\'s state with on PROD', () => {
    const k = byId(cards(base(served(false))), 'plan-conclusion')
    for (const r of k.table!.rows.filter(x => x.cells[0]?.text === '☐')) expect(r.cells[2].text).not.toMatch(/^on PROD/)
  })
  // CoS task m_01M95J0PNG: I20, read 部分 by the audit with every commit on PROD. Delivered says delivery only.
  it('✓ on PROD: the audit read it partly, its commits all on PROD', () => {
    const c = rowOf(l => setItem(l, 'I12', { status: 'warn', status_reason: 'the audit concluded 部分', progress: { done: 32, total: 32 }, evidence: [{ kind: 'audit', ref: 'sha256:abc', note: '部分' }] }))
    expect([c[0].text, c[2].text]).toEqual(['✓', 'on PROD'])
    expect(c[2].title).not.toContain('audit')
  })
  // Negative control for the case above: its commits not all on PROD, it reads k of n.
  it('☐ k of n: the audit read it not met with commits still to come', () => {
    const c = rowOf(l => setItem(l, 'I12', { status: 'fail', status_reason: 'the audit concluded 没达到', progress: { done: 3, total: 5 } }))
    expect([c[0].text, c[2].text]).toEqual(['☐', '3 of 5 commits on PROD'])
  })
  it('draws the legend with the rule and every delivery word', () => {
    const html = renderToStaticMarkup(createElement(CardGrid, { cards: [byId(cards(base(served())), 'plan-conclusion')] }))
    expect(html).toContain(DELIVERY_RULE)
    for (const w of DELIVERY_WORDS) expect(html).toContain(w.word.replace(/</g, '&lt;').replace(/>/g, '&gt;'))
  })
})

describe('closeWords: effect words, one case each', () => {
  const f = (over: Partial<MovingFacts> = {}): MovingFacts => ({ id: 'I1', line: null, title: 't', status: 'ok', shipped: true, verifyDue: null, overdue: false, until: null, waitingOn: null, progress: null, ...over })
  const cond = (over: Partial<PlanCondition> = {}, facts = [f()]): PlanCondition => ({ id: 'S1', title: 's', status: 'unknown', reason: '', value: null, target: null, facts, ...over })
  it('not shipped yet: an item moving it is not on PROD', () => {
    expect(effectOf(cond({ status: 'ok' }, [f({ shipped: false })]), at).text).toBe('not shipped yet')
  })
  // Negative control of the case above: acceptance not served does not hold delivery.
  it('counts delivery in while accepted_at is not served', () => {
    expect(effectOf(cond({ status: 'ok' }), at).text).toBe('met')
  })
  it('met: its reading meets the target', () => {
    expect(effectOf(cond({ status: 'ok' }), at)).toMatchObject({ kind: 'met', mark: 'done' })
  })
  it('verifying · due <date>: delivered and its day has not come', () => {
    expect(effectOf(cond({}, [f({ verifyDue: '2026-12-08T20:00:00Z' })]), at).text).toBe('verifying · due Dec 8')
  })
  it('overdue: past its verify date and still not met', () => {
    expect(effectOf(cond({ status: 'warn' }, [f({ verifyDue: '2026-12-05T20:00:00Z', overdue: true })]), at).text).toBe('overdue')
  })
  it('not met: a number short of the target, nothing waiting for a date', () => {
    expect(effectOf(cond({ status: 'warn', value: 0.3, target: 0.5 }), at)).toMatchObject({ text: 'not met', detail: '0.3 of 0.5' })
  })
  it('no number yet: a reading bound without a value', () => {
    expect(effectOf(cond({ target: 0.5 }), at).text).toBe('no number yet')
  })
  it('no reading, hatched: nothing bound', () => {
    expect(effectOf(cond(), at)).toMatchObject({ text: 'no reading', hatch: true })
  })
  it('names every effect word in the list the legend reads', () => {
    expect(EFFECT_WORDS.map(w => w.kind)).toEqual(['met', 'not met', 'verifying', 'overdue', 'no number yet', 'no reading', 'not shipped yet'])
  })
})

// Task m_01M94T07Q9, 2026-12-06 PROD check by the UI CoS: under order=who a wait written as a sentence named its
// group, and at 768 the head ran over the chips. The head is the sentence up to its first separator; the whole goes
// in the title. The negative control is "names the party under who" above (a bare seat id stays as it is).
describe('pm-view: who groups named by the head of the wait', () => {
  it('cuts a long wait at its first separator and keeps the whole in the title', () => {
    const l = base(served())
    l.items!.push(item('I32', { waiting_on: 'Console（页面，task m_01M94T07Q 的第二段）' } as Partial<LedgerEntry>))
    const c = planCards(view(l), ['plan-items'], { line: L, now: at, order: 'who', full: (id, group, row) => fullAddress({ ...scope, order: 'who' }, id, group, row) })
    const g = byId(c, 'plan-items').groups!.find(x => x.label === 'Console')!
    expect(g.title).toContain('task m_01M94T07Q')
    const html = renderToStaticMarkup(createElement(CardGrid, { cards: c }))
    expect(html).toContain('class="card-group-l"')
  })
})

// CoS m_01M95CW8VZ, 2026-12-06: the ledger now writes whom a wait names as ids (wait.on). Under order=who the group is
// that id, so two waits on one seat written in different words share a group. The negative control is the test above:
// with no wait.on the head of the sentence still names the group.
describe('pm-view: who groups named by wait.on', () => {
  const who = (extra: Partial<LedgerEntry>[]) => {
    const l = base(served())
    extra.forEach((e, i) => l.items!.push(item(`I${40 + i}`, e)))
    return byId(planCards(view(l), ['plan-items'], { line: L, now: at, order: 'who', full: (id, group, row) => fullAddress({ ...scope, order: 'who' }, id, group, row) }), 'plan-items').groups!
  }
  it('puts waits on one seat in one group named by its id, the sentences in the title', () => {
    const gs = who([
      { waiting_on: '指标线回每条标准绑哪个读数', wait: { on: ['8-3-metrics'] } },
      { waiting_on: 'law_scan 第一次有值', wait: { on: ['8-3-metrics'] } },
    ] as Partial<LedgerEntry>[])
    const g = gs.find(x => x.label === '8-3-metrics')!
    expect(g.chips.map(c => c.id)).toEqual(expect.arrayContaining(['I40', 'I41']))
    expect(g.title).toContain('law_scan 第一次有值')
    expect(gs.map(x => x.label)).not.toContain('指标线回每条标准绑哪个读数')
  })
  it('groups a wait on another line\'s item under that line, and lists every id when it names more than one', () => {
    const g = who([{ waiting_on: 'x', wait: { on: ['8-2-comm-desk/I40', '11-station'] } }] as Partial<LedgerEntry>[]).find(x => x.label === '8-2-comm-desk')!
    expect(g.title).toContain('on 8-2-comm-desk/I40, 11-station')
  })
})

// 2026-12-06 PROD check by the UI CoS: the Who is idle dots wrote "working 3" and "free 4 · ring = letters waiting"
// on one line of a 168-wide box and they drew over each other. Captions that do not fit share no line.
// PROD 2026-12-06 03:13 CT at 390: the tick column drew a dot and its tick in 22 px and showed "..", and "today" sat on
// the round's start date under the timeline.
describe('pm-view: the punch list at a phone width', () => {
  // Task m_01M963PTXW: ✓ in green, the empty box in the text's colour, neither with a dot.
  it('draws the tick in its colour without a dot, the empty box uncoloured', () => {
    // The on-PROD rows fold at first; drawn here unfolded to see the tick.
    const k = byId(cards(base(served())), 'plan-conclusion')
    const open = { ...k, table: { ...k.table!, rows: k.table!.rows.map(({ under: _u, ...r }) => r) } }
    const html = renderToStaticMarkup(createElement(CardGrid, { cards: [open] }))
    expect(html).toMatch(/<td title="on PROD" data-s="done" data-tick="">✓<\/td>/)
    // Returned m_01M967FTGE: the ☐ glyph read smaller than ✓; the box is drawn by the stylesheet at the tick's size.
    expect(html).toMatch(/<td title="not on PROD yet" data-tick="" data-box=""><span class="card-box" role="img" aria-label="not on PROD yet"><\/span><\/td>/)
  })
  it('leaves out the start date when today sits on it, and keeps it otherwise (control)', () => {
    const span = (now: string) => renderToStaticMarkup(createElement(CardGrid, { cards: [{ id: 'x', name: 'x', size: 'hero', main: { value: '1', unit: '' }, say: '', exceptions: [], chart: null, beside: { kind: 'span', start: '2026-12-05T09:00:00Z', end: '2026-12-10T06:00:00Z', now: Date.parse(now), marks: [] } } as never] }))
    expect(span('2026-12-05T12:00:00Z')).not.toContain('>Dec 5<')
    expect(span('2026-12-08T12:00:00Z')).toContain('>Dec 5<')
  })
})

describe('cards: dot captions never overlap', () => {
  const dots = (right: string) => renderToStaticMarkup(createElement(CardGrid, { cards: [{ id: 'plan-idle', name: 'Who is idle', scope: 'whole line', size: 'm', main: { value: '4', unit: 'free of 7' }, say: '', exceptions: [], chart: { kind: 'dots', parts: Array.from({ length: 7 }, () => ({ key: 'todo', ring: false, title: '' })), left: 'working 3', right } } as never] }))
  it('puts a long right caption on its own line', () => {
    const html = dots('free 4 · ring = letters waiting')
    expect(html).toContain('viewBox="0 0 168 58"')
    expect(html).not.toContain('text-anchor="end"')
  })
  // Negative control: short captions share the line as before.
  it('keeps short captions on one line', () => {
    expect(dots('free 4')).toContain('text-anchor="end"')
  })
})

// CoS task m_01M95J0PNG (PROD e3a0e7b3, 05:31 CT, goal=G2): order=due and order=who left Closes when's rows as under
// urgency, each group being one standard of a row or two. Under due its items group by their until; under who by whom
// each waits on (wait.on, else the lines delivering it), the line's own work that waits on no one last.
describe('pm-view: Delivered under due and who', () => {
  const ledger = () => {
    const l = base(served(false))
    for (const e of l.items!) if (e.id.endsWith('/I12')) Object.assign(e, { wait: { what: 'the reading', on: ['8-3-metrics'] } })
    l.items!.push(item('I22', { standards: [`${L}/S5`], until: '2026-12-09T16:00:00Z' }), item('I23', { standards: [`${L}/S5`] }))
    l.rounds![1].items!.push(`${L}/I22`, `${L}/I23`)
    return l
  }
  const conclusion = (order: 'urgency' | 'due' | 'who') => byId(planCards(view(ledger()), ['plan-conclusion'], { line: L, now: at, order, full: (id, group, row) => fullAddress({ ...scope, order }, id, group, row) }), 'plan-conclusion')
  const groupsOf = (order: 'urgency' | 'due' | 'who') => conclusion(order).table!.rows.filter(r => r.group && r.id !== 'g-on-prod').map(r => r.group!.text)
  it('groups by until under due, nearest first and no date last', () => {
    expect(groupsOf('due')).toEqual(['Within a day', 'This week', 'No date'])
  })
  it('groups by whom each waits on under who, the line\'s own last', () => {
    expect(groupsOf('who')).toEqual(['8-3-metrics', `${L} · not waiting`])
  })
  // Control (task m_01M963PTXW): urgency lists the items with no heads.
  it('draws no group heads under urgency', () => {
    expect(groupsOf('urgency')).toEqual([])
  })
})

// CoS task m_01M95J0PNG (PROD e3a0e7b3, 05:31 CT, whole line): Push today read "I34 · nobody moving past due" and the
// same for I24, neither with a date: the ledger read them warn for the audit's 部分 and for an item delivering them.
describe('pm-view: past due only by a date', () => {
  const asideOf = (over: Partial<LedgerEntry>) => {
    const l = base(served(false))
    l.items!.push(item('I40', over))
    l.rounds![1].items!.push(`${L}/I40`)
    return rowsOf(view(l)).rows.find(r => r.id === 'I40')!
  }
  it('does not read a warn with no date as past due', () => {
    expect(asideOf({ status: 'warn', status_reason: 'the audit concluded 部分' }).overdue).toBe(false)
    expect(asideOf({ status: 'warn', status_reason: 'delivered by 1 items: 1 pending' }).aside).not.toBe('past due')
  })
  // Control: a wait the ledger read past its until is past due.
  it('reads a wait past its until as past due', () => {
    expect(asideOf({ status: 'warn', status_reason: 'waited on x past 2026-12-05T00:00:00Z; call thread:y', wait: { what: 'x', since: '2026-12-04T00:00:00Z', max_minutes: 1440 } }).aside).toBe('past due')
  })
  // CoS m_01M95KDD4R (after task m_01M95J0PNG): the In progress table wrote I20, which the audit read 部分, as overdue.
  it('says the audit\'s word as the item\'s state, and overdue only past a date', () => {
    expect(asideOf({ status: 'warn', status_reason: 'the audit concluded 部分' }).item!.state).toBe('audit: partly')
    expect(asideOf({ status: 'warn', status_reason: 'delivered by 1 items: 1 pending' }).item!.state).toBe('in progress')
    // Control: a wait past its until stays overdue.
    expect(asideOf({ status: 'warn', status_reason: 'waited on x past 2026-12-05T00:00:00Z; call thread:y' }).item!.state).toBe('overdue')
  })
})

// Task m_01M96BGM3P (10-cockpit/I36, LANE-PLAN-ARCHIVE-FOLD), 2026-12-06: what is done sits apart from what is going on.
// Closed goals and past rounds go under Earlier (n), as the ledger reads them; Delivered folds its items on PROD into one
// row and counts them all the same; the whole line folds its closed goals. Negative controls: no Earlier when n is 0.
describe('pm-view: done apart from going on', () => {
  const scopeHtml = (l: LedgerLine, hash: string) => {
    const spec = parseBriefHash(hash)
    return renderToStaticMarkup(createElement(PlanScope, { spec, view: view(l, spec.round ?? null) }))
  }
  it('puts the past round under Earlier (1) and keeps the round going on and Next as pills', () => {
    const html = scopeHtml(base(served()), '#brief?preset=plan&line=10-cockpit&goal=G2')
    expect(html).toContain('Earlier (1) ▾</summary>')
    expect(html).toContain('href="#brief?preset=plan&amp;line=10-cockpit&amp;goal=G2&amp;round=R1"')
    expect(html).toMatch(/aria-label="Round">.*<\/summary>.*R2 now/)
  })
  it('marks Earlier when the picked round is inside it', () => {
    expect(scopeHtml(base(served()), '#brief?preset=plan&line=10-cockpit&goal=G2&round=R1')).toContain('aria-current="page">R1 · Earlier (1) ▾</summary>')
  })
  // Negative control: no goal is closed, so the goals draw no Earlier pill.
  it('draws no Earlier for goals when none is closed', () => {
    const html = scopeHtml(base(served()), '#brief?preset=plan&line=10-cockpit&goal=G2')
    expect(html).not.toMatch(/aria-label="Earlier goals/)
  })
  it('puts a goal the ledger reads closed under Earlier, not as a pill', () => {
    const l = base(served())
    l.goals!.push({ id: `${L}/G1`, title: 'one', closed: true } as never)
    const html = scopeHtml(l, '#brief?preset=plan&line=10-cockpit&goal=G2')
    expect(html).toContain('aria-label="Earlier goals: 1"')
    expect(html).not.toMatch(/<a href="[^"]*goal=G1[^"]*" title="one">G1<\/a>/)
  })
  const whole = (l: LedgerLine) => {
    const b = linePlanBlock(L, { ok: true, data: l }, at, false, undefined, null, {}, undefined, { unanswered: { ok: true, data: { letters: [] } }, lines: { ok: true, data: { structure: noWaits } } } as never)
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    return byId(planCards(b.plan, ['plan-conclusion'], { line: L, now: at, full: (id, group, row) => fullAddress({ ...scope, goal: null }, id, group, row) }), 'plan-conclusion')
  }
  it('folds the whole line\'s closed goals into one row and keeps the open ones', () => {
    const l = base(served())
    l.goals!.push({ id: `${L}/G1`, title: 'one', closed: true } as never)
    const t = whole(l).table!
    expect(t.rows.filter(r => !r.under).map(r => r.id)).toEqual(['goal-G2', 'g-goals-closed'])
    expect(t.rows.find(r => r.id === 'g-goals-closed')!.group!.text).toBe('1 goal closed')
    expect(t.rows.find(r => r.id === 'goal-G1')!.under).toBe('g-goals-closed')
  })
  // PROD 12-06 13:55 CT: the goal table took the tick list's widths (Goal 22 px, its name cut to "G…").
  it('draws the goal table in its own widths', () => expect(whole(base(served())).table!.layout).toBe('goals'))
  // PROD 12-06 15:00 CT, 390 px: the goal's name was cut; it wraps.
  it('wraps the goal\'s name', () => expect(whole(base(served())).table!.rows[0].cells[0].wrap).toBe(true))
  // PROD 12-06 15:20 CT, 1280 px: "9 items being read after a release" was cut in the Items column; it wraps.
  it('wraps what the goal\'s items are doing', () => expect(whole(base(served())).table!.rows[0].cells[2].wrap).toBe(true))
  // Negative control: with no goal closed, the whole line draws no closed row.
  it('draws no closed row when no goal is closed', () => {
    expect(whole(base(served())).table!.rows.map(r => r.id)).toEqual(['goal-G2'])
  })
  it('folds the items on PROD without changing the number or the share', () => {
    const r = byId(cards(base(served())), 'plan-conclusion')
    expect(r.main).toEqual({ value: '1 of 3', unit: 'on PROD', pct: '33%' })
    expect(r.table!.rows.filter(x => x.under === 'g-on-prod').map(x => x.id)).toEqual(['i-I13'])
  })
})
