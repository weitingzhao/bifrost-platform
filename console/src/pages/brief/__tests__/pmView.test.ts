import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CardGrid } from '../cards/Cards'
import { type LedgerEntry, type LedgerLine, linePlanBlock } from '../lineBlocks'
import { fullAddress } from '../briefCards'
import { planCards } from '../planCards'
import { cardText, sizeOf } from '../cards/cardTypes'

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
const view = (ledger: LedgerLine, round: string | null = null) => {
  const b = linePlanBlock(L, { ok: true, data: ledger }, at, false, undefined, null, {}, 'G2', { unanswered: { ok: true, data: { letters: [] } } } as never, undefined, null, round)
  if (b.plan?.kind !== 'line') throw new Error('no line plan')
  return b.plan
}
const scope = { days: 7, line: L, goal: 'G2', round: null }
const cards = (ledger: LedgerLine, round: string | null = null) =>
  planCards(view(ledger, round), ['plan-conclusion', 'plan-items', 'plan-push-today', 'plan-verifying'], { line: L, now: at, full: (id, group, row) => fullAddress(scope, id, group, row) })
const byId = (cs: ReturnType<typeof cards>, id: string) => cs.find(c => c.id === id)!

describe('pm-view: Closes when', () => {
  it('counts a standard shipped when it is met or every item moving it is shipped; S5 still has I12 open', () => {
    const c = byId(cards(base(served())), 'plan-conclusion')
    expect(c.name).toBe('Closes when')
    expect(c.main).toEqual({ value: '1 of 2', unit: 'shipped' })
    expect(c.table!.rows.map(r => r.id)).toEqual(['S5', 'S6'])
  })
  it('draws shipped as not measured while the ledger serves no stage, never as 0 of 2', () => {
    const c = byId(cards(base(undefined)), 'plan-conclusion')
    expect(c.main.value).toBe('–')
    expect(c.owed).toContain('stage (shipped)')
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

describe('pm-view: Verifying', () => {
  it('lists the shipped items by due date, the same whichever round is picked', () => {
    const now = byId(cards(base(served())), 'plan-verifying')
    const past = byId(cards(base(served()), 'R1'), 'plan-verifying')
    expect(now.main).toEqual({ value: '1', unit: 'verifying' })
    expect(cardText(past)).toBe(cardText(now))
  })
  it('draws not measured when the ledger does not serve the list, never 0', () => {
    const c = byId(cards(base(undefined)), 'plan-verifying')
    expect(c.main.value).toBe('–')
    expect(c.state).toBe('unmeasured')
    expect(c.owed).toEqual(['verifying list'])
  })
  it('keeps a verifying item out of Items: the round there holds I12 and I21 only', () => {
    const c = byId(cards(base(served())), 'plan-items')
    const chips = c.groups!.flatMap(g => g.chips.map(x => x.id))
    expect(chips).not.toContain('I13')
    expect(chips.sort()).toEqual(['I12', 'I21'])
  })
})

// get_ledger 2026-12-06 (task m_01M94T07Q9, delivered fields): a round's standard_states carry expected_by, deferred_to
// and every item naming the standard, other lines' included; the card reads them there, the line's own movers after.
describe('pm-view: the round condition fields', () => {
  it('reads the expected date and the other line\'s open item from the condition', () => {
    const ledger = base(served())
    const r2 = ledger.rounds!.find(r => r.id === R2) as unknown as { standard_states: Record<string, unknown>[] }
    Object.assign(r2.standard_states[0], { expected_by: '2026-12-08T06:00:00Z', items: [{ id: '11-station/I52', line: '11-station', open: true }, { id: `${L}/I12`, open: true }] })
    const c = byId(cards(ledger), 'plan-conclusion')
    const s5 = c.table!.rows.find(r => r.id === 'S5')!
    expect(s5.cells[3].text.startsWith('I52 +')).toBe(true)
    expect(c.side!.join(' ')).toContain('standards expected Dec 8')
    expect(c.owed).not.toContain('standard.expected_by')
  })
})

// PROD 2026-12-06 00:00 CT, 10-cockpit R3: three standards, four side lines and two lines cut the card's last lines at
// two rows; it takes a third. Control: the fixture's two standards fit two rows.
describe('pm-view: Closes when keeps every line on the card', () => {
  it('takes a third row only when the table and its lines do not fit two', () => {
    const c = byId(cards(base(served())), 'plan-conclusion')
    const html = (x: typeof c) => renderToStaticMarkup(createElement(CardGrid, { cards: [x] }))
    expect(html(c)).not.toContain('data-tall')
    const more = { ...c, side: [...c.side!, 'a', 'b', 'c', 'd'] }
    expect(html(more)).toContain('data-tall')
  })
})
