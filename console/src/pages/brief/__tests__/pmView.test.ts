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
describe('pm-view: provenance marks', () => {
  const withUntil = (until: string) => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I12')) e.until = until
    return l
  }
  const untilCell = (l: LedgerLine) => byId(cards(l), 'plan-conclusion').table!.rows.find(r => r.id === 'S5')!.cells[4].text
  it('marks an until that has passed with △ and ✎', () => {
    expect(untilCell(withUntil('2026-12-05T16:00:00Z'))).toBe('△ ✎ past Dec 5')
  })
  // Negative control: an until still ahead is the line's word (✎) and not stale (no △).
  it('marks an until still ahead with ✎ only', () => {
    const t = untilCell(withUntil('2026-12-06T16:00:00Z'))
    expect(t).toBe('✎ to Dec 6')
    expect(t).not.toContain('△')
  })
  it('draws no △ for commits after the wait: the page reads no commit times', () => {
    const texts = byId(cards(withUntil('2026-12-09T16:00:00Z')), 'plan-items').groups!.flatMap(g => g.chips.map(c => c.aside))
    expect(texts.some(t => t.includes('△'))).toBe(false)
  })
})

describe('pm-view: Closes when for a past round', () => {
  it('reads the picked past round: its standards and when it closed', () => {
    const l = base(served())
    const r1 = l.rounds![0] as unknown as Record<string, unknown>
    r1.standards = [`${L}/S6`]
    r1.standard_states = [{ id: `${L}/S6`, title: 'six', status: 'ok' }]
    const c = byId(cards(l, 'R1'), 'plan-conclusion')
    expect(c.name).toBe('Closes when')
    expect(c.table!.rows.map(r => r.id)).toEqual(['S6'])
    expect(c.side!.join(' ')).toContain('R1 closed')
  })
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
  it('keeps it in Verifying, first and warn', () => {
    const c = byId(cards(ledger()), 'plan-verifying')
    expect(c.exceptions[0]!.text.startsWith('I40')).toBe(true)
    expect(c.exceptions[0]!.key).toBe('idle')
  })
  it('says who wrote a wait and when on the ✎ hover, from wait_said', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I12')) Object.assign(e, { wait_said: { by: 'thread:local_x', at: '2026-12-05T21:03:00Z' } })
    const cell = byId(cards(l), 'plan-conclusion').table!.rows.find(r => r.id === 'S5')!.cells[4]
    expect(cell.title).toContain('✎ written by thread:local_x Dec 5, 3:03 PM CT')
  })
})

// Task m_01M94T07Q9, 2026-12-06 PROD check by the UI CoS: on PROD, R3's S13 read met while I31 was still open and
// was counted shipped (1 of 3; R2 4 of 5). The round closes on delivery only: met early with an item open is not
// shipped. The negative control is the first Closes when case (S6 met, moved by done I9: shipped).
describe('pm-view: met early is not shipped', () => {
  it('does not count S6 met while I21, which moves it, is open; the row says met early', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I21')) e.standards = [`${L}/S6`]
    const c = byId(cards(l), 'plan-conclusion')
    expect(c.main).toEqual({ value: '0 of 2', unit: 'shipped' })
    const s6 = c.table!.rows.find(r => r.id === 'S6')!
    expect(s6.cells[2].text).toBe('met early')
    expect(s6.cells[4].text).not.toBe('met')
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

// 2026-12-06 PROD check by the UI CoS: the Who is idle dots wrote "working 3" and "free 4 · ring = letters waiting"
// on one line of a 168-wide box and they drew over each other. Captions that do not fit share no line.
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
