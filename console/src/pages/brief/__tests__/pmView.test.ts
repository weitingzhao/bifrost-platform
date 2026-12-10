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
// Every item carries the ledger's delivery (I37); by default no commit names it yet.
const notStarted = (id: string) => ({ delivered: false, why: `no commit names [LANE-${id}] in the lineage's window yet` })
const onProd = { delivered: true, delivered_at: '2026-12-05T10:00:00Z', why: 'all 3 commits live' }
const item = (id: string, over: Partial<LedgerEntry> = {}): LedgerEntry =>
  ({ id: `${L}/${id}`, kind: 'item', title: `item ${id}`, parent: `${L}/G2`, since: '2026-12-05T05:00:00Z', work: [`LANE-${id}`], status: 'pending', round: R2, rounds: [stay(R2, 'in_round')], delivery: notStarted(id), ...over })
const OUT = new Set(['carried', 'dropped', 'left'])
/** The fixture plays the ledger: a round with no rollup written gets the one the ledger would serve, from its members'
 *  delivery. A test that writes a rollup (or null) keeps it, so the page's number is shown to come from the rollup. */
const rolled = (l: LedgerLine): LedgerLine => {
  const all = [...(l.items ?? []), ...(l.done?.recent ?? [])]
  for (const r of (l.rounds ?? []) as unknown as Record<string, unknown>[]) {
    if ('rollup' in r) continue
    const members = all.filter(e => (e.rounds?.length ? e.rounds.some(s => s.round === r.id && !OUT.has(s.outcome ?? '')) : e.round === r.id))
    const inc = ((r.included ?? []) as { id: string; delivery?: { delivered: boolean } }[])
    const ids = [...members.map(e => ({ id: e.id, d: !!e.delivery?.delivered })), ...inc.map(i => ({ id: i.id, d: !!i.delivery?.delivered }))]
    const n = ids.filter(x => x.d).length
    r.rollup = { items_delivered: n, items_total: ids.length, percent_delivered: ids.length ? (n / ids.length) * 100 : null, left_ids: ids.filter(x => !x.d).map(x => x.id) }
    if (!('ready_to_close' in r)) r.ready_to_close = ids.length > 0 && n === ids.length
  }
  const roll = (es: LedgerEntry[]) => { const n = es.filter(e => e.delivery?.delivered).length; return { items_delivered: n, items_total: es.length, percent_delivered: es.length ? (n / es.length) * 100 : null, left_ids: es.filter(e => !e.delivery?.delivered).map(e => e.id) } }
  for (const g of l.goals ?? []) if (!('rollup' in g)) g.rollup = roll(all.filter(e => e.parent === g.id)) as never
  // The ledger's flow: on every open item, pushed when its until is within a day and it is not delivered.
  for (const e of l.items ?? []) if (!e.flow) {
    const left = e.until ? Date.parse(e.until) - at : NaN
    e.flow = { kind: 'idle', what: '', ...(!e.delivery?.delivered && left <= 86_400_000 ? { push: left < 0 ? 'past' as const : 'due' as const, push_at: e.until! } : {}) }
  }
  if (!('rollup' in l)) l.rollup = roll(all) as never
  return l
}
const setItem = (l: LedgerLine, id: string, over: Record<string, unknown>) => { for (const e of [...(l.items ?? []), ...(l.done?.recent ?? [])]) if (e.id.endsWith(`/${id}`)) Object.assign(e, over) }
const base = (verifying: unknown) => ({
  id: L,
  goals: [{ id: `${L}/G2`, kind: 'goal', title: 'two' }],
  standards: [{ id: `${L}/S5`, title: 'five', parent: `${L}/G2` }, { id: `${L}/S6`, title: 'six', parent: `${L}/G2` }],
  items: [
    // Due within the day: until 12 h out.
    item('I12', { standards: [`${L}/S5`], until: '2026-12-06T16:00:00Z' }),
    // Shipped, the standard unmet: the ledger's verification reads verifying (5-approvals/I31: no longer the item's stage).
    item('I13', { standards: [`${L}/S5`], status: 'warn', shipped_at: '2026-12-05T10:00:00Z', delivery: onProd,
      verification: { state: 'verifying', verify_due: '2026-12-05T20:00:00Z', short_of: ['S5 has no reading'] } } as Partial<LedgerEntry>),
    item('I21'),
  ],
  done: { recent: [item('I9', { status: 'ok', standards: [`${L}/S6`], round: R1, rounds: [stay(R1, 'done')], delivery: onProd, verification: { state: 'accepted' } } as Partial<LedgerEntry>)], count: 1 },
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
  const b = linePlanBlock(L, { ok: true, data: rolled(ledger) }, at, false, undefined, null, {}, 'G2', { unanswered: { ok: true, data: { letters: [] } }, ...lines } as never, undefined, null, round)
  if (b.plan?.kind !== 'line') throw new Error('no line plan')
  return b.plan
}
const scope = { days: 7, line: L, goal: 'G2', round: null }
const cards = (ledger: LedgerLine, round: string | null = null, structure: unknown = noWaits) =>
  planCards(view(ledger, round, structure), ['plan-conclusion', 'plan-items', 'plan-push-today', 'plan-verifying'], { line: L, now: at, full: (id, group, row) => fullAddress(scope, id, group, row) })
const byId = (cs: ReturnType<typeof cards>, id: string) => cs.find(c => c.id === id)!
// Push today's rows (the board's groups, BOARD_RULES), in order, folded ones included: their item ids.
const pushIds = (c: ReturnType<typeof byId>) => (c.table?.rows ?? []).filter(r => !r.group).map(r => r.id.replace(/^push-/, ''))

// Task m_01M963PTXW (2026-12-06, the plan page's Delivered card): the round's items and how far each got to PROD, one
// row per item however many standards it moves, delivery words only, a ✓ or an empty box. The main number counts items
// with every commit on PROD; whether they hold once live is the owed page's, behind the verify link. Returned
// m_01M967FTGE (PROD 11:50 CT): I23 and I21 sat folded outside the list and the number; every item of the round counts.
describe('pm-view: Delivered, the round\'s items on PROD', () => {
  const c = () => byId(cards(base(served())), 'plan-conclusion')
  it('lists every item of the round once, not on PROD first: I12, I21 (moves no standard), then I13 folded on PROD', () => {
    expect(c().name).toBe('Delivered')
    expect(c().table!.rows.map(r => r.id)).toEqual(['g-todo', 'i-I12', 'i-I21', 'g-on-prod', 'i-I13'])
    expect(c().table!.rows.find(r => r.id === 'i-I13')!.cells.map(x => x.text)).toEqual(['✓', 'I13 item I13', 'on PROD', '–'])
    expect(c().table!.rows.find(r => r.id === 'i-I12')!.cells.slice(0, 3).map(x => x.text)).toEqual(['☐', 'I12 item I12', 'not started'])
  })
  it('counts items on PROD of all, with the share beside', () => {
    expect(c().main).toMatchObject({ value: '1 of 3', unit: 'on PROD', pct: '33%' })
  })
  // CoS m_01M96N1DDY acceptance, control one: every commit live and the reading short reads delivered; whether it holds
  // once live is the audit page's.
  it('counts an item the ledger reads delivered, its reading short, as delivered', () => {
    const l = base(served())
    setItem(l, 'I12', { delivery: onProd, verification: { state: 'short', short_of: ['S5 0.3 of 0.5'] }, status: 'warn', accepted_at: null })
    const k = byId(cards(l), 'plan-conclusion')
    expect(k.main).toMatchObject({ value: '2 of 3', unit: 'on PROD', pct: '67%' })
    expect(k.table!.rows.find(r => r.id === 'i-I12')!.cells[0].text).toBe('✓')
  })
  // Control two: the audit judged it reached, its commits not all live: not delivered.
  it('does not count an item the audit reached while the ledger reads it not delivered', () => {
    const l = base(served())
    setItem(l, 'I12', { delivery: { delivered: false, why: '2 of 3 commits live: 1 on main' }, status: 'ok', accepted_at: '2026-12-05T12:00:00Z', evidence: [{ kind: 'audit', ref: 'sha256:aa', note: '达到' }] })
    const k = byId(cards(l), 'plan-conclusion')
    expect(k.main.value).toBe('1 of 3')
    expect(k.table!.rows.find(r => r.id === 'i-I12')!.cells.slice(0, 3).map(x => x.text)).toEqual(['☐', 'I12 item I12', '2 of 3 commits live · 1 on main'])
  })
  // The number is the rollup's, not a count of the rows: a rollup that reads otherwise wins. I41 (LANE-FE-NO-COUNT):
  // the share is the rollup's percent_delivered too; a rollup that serves none shows no share, never one divided here.
  it('takes the number from the round\'s rollup, not by counting its rows', () => {
    const l = base(served())
    Object.assign(l.rounds![1], { rollup: { items_delivered: 2, items_total: 4, left_ids: [`${L}/I12`, `${L}/I21`] } })
    expect(byId(cards(l), 'plan-conclusion').main).toMatchObject({ value: '2 of 4', unit: 'on PROD' })
    expect(byId(cards(l), 'plan-conclusion').main.pct).toBeUndefined()
    Object.assign(l.rounds![1], { rollup: { items_delivered: 2, items_total: 4, percent_delivered: 50, left_ids: [`${L}/I12`, `${L}/I21`] } })
    expect(byId(cards(l), 'plan-conclusion').main).toMatchObject({ value: '2 of 4', unit: 'on PROD', pct: '50%' })
  })
  // I41, PROD 2026-12-06 19:53 CT: a round read 4 of 6 while the ledger had not read two items' commits yet, then 6 of 6.
  // While the rollup says items_unread > 0 the card says reading, not a number that is about to change.
  it('says reading while the round\'s rollup has items not read yet', () => {
    const l = base(served())
    Object.assign(l.rounds![1], { rollup: { items_delivered: 1, items_total: 3, percent_delivered: 33.3, items_unread: 2, left_ids: [`${L}/I12`, `${L}/I21`] } })
    expect(byId(cards(l), 'plan-conclusion').main).toMatchObject({ value: 'reading', unit: 'on PROD: 2 items not read yet' })
  })
  // Negative control: items_unread 0 reads the number.
  it('reads the number when the rollup has read every item', () => {
    const l = base(served())
    Object.assign(l.rounds![1], { rollup: { items_delivered: 1, items_total: 3, percent_delivered: 33.3, items_unread: 0, left_ids: [`${L}/I12`, `${L}/I21`] } })
    expect(byId(cards(l), 'plan-conclusion').main).toMatchObject({ value: '1 of 3', unit: 'on PROD', pct: '33%' })
  })
  // Control: no rollup served, so no number is made up from the rows.
  it('says not measured when the round serves no rollup', () => {
    const l = base(served())
    Object.assign(l.rounds![1], { rollup: null })
    expect(byId(cards(l), 'plan-conclusion').main.value).toBe('not measured')
  })
  // 2026-12-06 17:10 CT, PROD: G1's rounds became one past and one scheduled; the page opened on the scheduled round and
  // read "delivered: not measured" with a foot counted by the page, though the ledger served that round's rollup.
  // 2026-12-07, task m_01M96ZKZWB (PROD G1 › R5): a scheduled round read "not delivered: I99" with no list of its items;
  // it now reads as the round going on does, its count from its rollup and each item listed.
  it('reads a scheduled round\'s delivery from its rollup', () => {
    const l = base(served())
    Object.assign(l.rounds![1], { state: 'scheduled', started: undefined, planned_start: '2026-12-07T00:00:00Z' })
    const k = byId(cards(l, 'R2'), 'plan-conclusion')
    expect(k.main).toMatchObject({ value: '1 of 3', unit: 'on PROD', pct: '33%' })
    expect(k.foot![0]).toBe('3 items in R2')
  })
  it('lists a scheduled round\'s undelivered items with where each stopped and its until', () => {
    const l = base(served())
    Object.assign(l.rounds![1], { state: 'scheduled', started: undefined, planned_start: '2026-12-07T00:00:00Z' })
    setItem(l, 'I12', { delivery: { delivered: false, why: 'not delivered yet: 5-approvals/I3' } })
    const t = byId(cards(l, 'R2'), 'plan-conclusion').table!
    expect(t.rows.find(r => r.id === 'i-I12')!.cells.slice(1).map(x => x.text)).toEqual(['I12 item I12', 'waits on 5-approvals/I3', 'Dec 6'])
    expect(t.rows.find(r => r.id === 'i-I21')!.cells[1].text).toBe('I21 item I21')
  })
  // Control: the same round with no rollup served is not measured, not counted from its rows.
  // I42 (ui-design m_01M973NHT5): goal= with no round= lands on the round going on; with none going on, the goal whole,
  // never a scheduled round the reader did not pick. 2026-12-06 17:10 CT PROD G1 opened on its scheduled round.
  it('opens the goal whole, not a scheduled round, when no round is going on and none is named', () => {
    const l = base(served())
    Object.assign(l.rounds![1], { state: 'scheduled', started: undefined, planned_start: '2026-12-07T00:00:00Z' })
    expect(view(l).scope).toEqual({ label: 'Showing G2 · whole goal: no round going on · 4 items', where: 'G2' })
    expect(view(l, 'R2').scope!.where).toBe('G2 › R2')
  })
  // Negative control: a round going on is where the page lands.
  it('opens the round going on when none is named', () => {
    expect(view(base(served())).scope!.label).toBe('Showing G2 › R2 · the round going on · 3 items')
  })
  it('says a scheduled round with no rollup is not measured', () => {
    const l = base(served())
    Object.assign(l.rounds![1], { state: 'scheduled', started: undefined, rollup: null })
    expect(byId(cards(l, 'R2'), 'plan-conclusion').main).toEqual({ value: 'not measured', unit: 'on PROD: the round serves no rollup' })
  })
  // Task m_01M96ZKZWB: under "not delivered: I99" the foot row read ALL CLEAR · Push today 0 · Needs you 0.
  it('leads the foot row with what is not delivered, never All clear, while the rollup leaves items', () => {
    const k = byId(cards(base(served())), 'plan-conclusion')
    expect(k.notClear!.text).toBe('Not delivered 2')
    const zero = { id: 'plan-push-today', name: 'Push today', size: 's', main: { value: '0', unit: '' }, say: 'nothing to push', exceptions: [], chart: null, href: '#', zero: true, state: 'clear', scope: '', at: '2026-12-06T00:00:00Z', every: '60 s', source: 'system' } as never
    const html = renderToStaticMarkup(createElement(CardGrid, { cards: [k, zero] }))
    expect(html).toMatch(/data-not-clear=""[^>]*>Not delivered 2</)
    expect(html).not.toContain('>All clear<')
    expect(html).toContain('Push today 0')
  })
  // Negative control: every item delivered, so the foot row reads All clear.
  it('reads All clear when the rollup leaves nothing undelivered', () => {
    const l = base(served())
    Object.assign(l.rounds![1], { rollup: { items_delivered: 3, items_total: 3, percent_delivered: 100, left_ids: [] } })
    const k = byId(cards(l), 'plan-conclusion')
    expect(k.notClear).toBeUndefined()
    const zero = { id: 'plan-push-today', name: 'Push today', size: 's', main: { value: '0', unit: '' }, say: 'nothing to push', exceptions: [], chart: null, href: '#', zero: true, state: 'clear', scope: '', at: '2026-12-06T00:00:00Z', every: '60 s', source: 'system' } as never
    expect(renderToStaticMarkup(createElement(CardGrid, { cards: [k, zero] }))).toContain('>All clear<')
  })
  // I41 (LANE-FE-NO-COUNT): the share the audit reached was divided here from accepted_at; the ledger serves no such
  // number, so the link carries none, whatever acceptance the rows show.
  // Board (LANE-CADENCE-BOARD): Verify is its own block, so Delivered carries no verify link.
  it('carries no verify link and no share counted here', () => {
    const l = base(served())
    setItem(l, 'I13', { accepted_at: '2026-12-05T12:00:00Z' })
    setItem(l, 'I12', { delivery: onProd, accepted_at: null })
    expect(byId(cards(l), 'plan-conclusion').link).toBeUndefined()
  })
  // PROD 5ee865f2f 12:23 CT: once I21 (moving no standard) joined the list, verify lost its number: its acceptance was
  // not carried. An item of the round that moves no standard carries its acceptance too.
  it('counts the acceptance of an item that moves no standard in verify', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I13')) Object.assign(e, { accepted_at: '2026-12-05T12:00:00Z' })
    l.done!.recent!.push(item('I22', { status: 'ok', accepted_at: null, delivery: onProd } as Partial<LedgerEntry>))
    l.rounds![1].items!.push(`${L}/I22`)
    const k = byId(cards(l), 'plan-conclusion')
    expect(k.table!.rows.find(r => r.id === 'i-I22')!.cells[0].text).toBe('✓')
  })
  // Negative control: acceptance not served for an item on PROD, so no share is made up.
  it('writes verify with no number while the ledger serves no acceptance', () => {
    expect(c().link).toBeUndefined()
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
    expect(t.rows.filter(r => r.group).map(r => r.id)).toEqual(['g-todo', 'g-on-prod'])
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
    expect(html).not.toMatch(/audit|accepted|Observations|Owed|◐|○/)
    const ticks = new Set(k.table!.rows.filter(r => !r.group).map(r => r.cells[0].text))
    expect([...ticks].every(t => t === '✓' || t === '☐')).toBe(true)
  })
})

describe('pm-view: Push today', () => {
  // CoS m_01M96N1DDY: Push today lists only what the ledger reads not delivered; I13, delivered with its reading
  // overdue, is the audit page's.
  it('lists each item not delivered once: I12 due within the day, I21 nothing to push, I13 delivered left out', () => {
    const c = byId(cards(base(served())), 'plan-push-today')
    expect(pushIds(c)).toEqual(['I12'])
    expect(c.say).toMatch(/^closes when 3 of 3 on PROD · 2 left · /)
  })
  it('says the round is ready to close when the ledger reads every item delivered', () => {
    const l = base(served())
    setItem(l, 'I12', { delivery: onProd })
    setItem(l, 'I21', { delivery: onProd })
    expect(byId(cards(l), 'plan-push-today').say).toMatch(/^all on PROD · ready to close/)
  })
  // PROD 2026-12-06 03:13 CT, whole line: sixteen rows ran 355 px into a 156 px card. Board rule 3: three rows a
  // group, the rest folded under "+N more", still counted.
  it('keeps three rows a group and folds the rest under +N more', () => {
    const l = base(served())
    for (const n of [50, 51, 52, 53]) l.items!.push(item(`I${n}`, { until: '2026-12-06T12:00:00Z' }))
    const c = byId(cards(l), 'plan-push-today')
    expect(c.main.value).toBe('5')
    expect(pushIds(c)).toHaveLength(5)
    const more = c.table!.rows.find(r => /^\+\d+ more$/.test(r.group?.text ?? ''))!
    expect(more.group!.fold).toBe(true)
    expect(c.table!.rows.filter(r => r.under === more.id)).toHaveLength(Number(more.group!.text.match(/\d+/)![0]))
  })
  // Negative control of the case above: shipped, not yet past its verify date, so nobody is pushed for it.
  it('does not push a shipped item before its verify date', () => {
    const ledger = base(served(false))
    for (const e of ledger.items!) if (e.id.endsWith('/I13')) e.status = 'pending'
    const c = byId(cards(ledger), 'plan-push-today')
    expect(pushIds(c)).toEqual(['I12'])
  })
  it('folds into the strip when nothing is to push', () => {
    const ledger = base([])
    ledger.items = ledger.items!.filter(e => e.id.endsWith('/I21'))
    const empty = byId(cards(ledger), 'plan-push-today')
    expect(pushIds(empty)).toEqual([])
    expect(sizeOf(empty)).toBe('clear')
  })
  // Negative control: a delivered item past its verify date is not pushed, whatever its reading.
  it('does not push a delivered item past its verify date', () => {
    expect(pushIds(byId(cards(base(served())), 'plan-push-today'))).not.toContain('I13')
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
    for (const e of l.items!) if (e.id.endsWith('/I13')) delete (e as Partial<LedgerEntry>).verification!.verify_due
    expect(byId(cards(l), 'plan-verifying').main.value).toBe('0')
  })
  it('counts an open observation once its delivery is in: S5 delivered, past due and unmet', () => {
    const l = base(served())
    for (const e of l.items!) if (e.id.endsWith('/I12')) Object.assign(e, { status: 'warn', shipped_at: '2026-12-05T11:00:00Z', verification: { state: 'overdue', verify_due: '2026-12-05T20:00:00Z' } })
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

// CoS m_01M96N1DDY (I37): a round's included items, other lines' among them, are rows of Delivered with the ledger's
// delivery; R2 listed 11-station/I52 undelivered after it was on PROD.
describe('pm-view: another line\'s item in the round', () => {
  const withIncluded = (delivery: Record<string, unknown>) => {
    const l = base(served())
    Object.assign(l.rounds![1], { included: [{ id: '11-station/I52', line: '11-station', title: 'guard hints', delivery }] })
    return byId(cards(l), 'plan-conclusion')
  }
  it('draws it as a row named with its line, not delivered as the ledger reads it', () => {
    const k = withIncluded({ delivered: false, why: '1 of 2 commits live' })
    const row = k.table!.rows.find(r => r.id === 'i-I52')!
    expect(row.cells[1].title).toContain('11-station/I52')
    expect(row.under).toBeUndefined()
    expect(k.main.value).toBe('1 of 4')
  })
  // Negative control: once the ledger reads it delivered it folds under On PROD.
  it('folds it under On PROD once the ledger reads it delivered', () => {
    const k = withIncluded({ delivered: true })
    expect(k.table!.rows.find(r => r.id === 'i-I52')!.under).toBe('g-on-prod')
    expect(k.main.value).toBe('2 of 4')
  })
})

// PROD 2026-12-06 00:00 CT, 10-cockpit R3: the table and side lines cut the card's last lines at two rows; it takes a
// third. The punch list of the fixture has five rows; the control is the past round R1, which has none.
describe('pm-view: Closes when keeps every line on the card', () => {
  const html = (x: ReturnType<typeof byId>) => renderToStaticMarkup(createElement(CardGrid, { cards: [x] }))
  // Board: the card leads with its key and starts at two rows; it grows to fit by measuring itself in the page (Cards.tsx),
  // so the static markup carries no fixed height.
  it('leads with its key and sizes itself by measure', () => {
    expect(byId(cards(base(served())), 'plan-conclusion').keyFirst).toBe(true)
  })
  // PROD 2026-12-06 02:34 CT, 10-cockpit R3: twelve rows and the legend ran 662 px into a 488 px card. A long list takes
  // more grid rows; the words fold into one line, the rule of closing stays.
  it('takes as many grid rows as a long punch list needs, with the words folded', () => {
    const l = base(served())
    for (const n of [40, 41, 42, 43, 44, 45]) l.items!.push(item(`I${n}`, { standards: [`${L}/S5`] }))
    const h = html(byId(cards(l), 'plan-conclusion'))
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
    const l = base(served())
    setItem(l, 'I21', { flow: { kind: 'waiting', what: '', push: 'cycle' } })
    setItem(l, 'I12', { flow: { kind: 'waiting', what: '', push: 'unowned' } })
    const c = byId(cards(l, null, { wait_cycles: [[`${L}/I21`, '11-station/I52']], seat_wait_pairs: [], waits_unowned: { count: 1, ids: [`${L}/I12`] } }), 'plan-push-today')
    expect(pushIds(c)).toEqual(['I21', 'I12'])
    expect(c.table!.rows[0].group!.text).toBe('Wait cycle or unowned · 2')
    expect(c.say).toContain('wait cycles 1 · unowned waits 1')
  })
  // PROD 12-09, 10-cockpit/I48: done, no commit naming it, so not delivered; the ledger gives a done item no flow.
  it('a done item with no flow is not "not measured"', () => {
    const l = base(served())
    l.done!.recent!.push(item('I48', { status: 'ok', rounds: [stay(R2, 'done')] }))
    expect(byId(cards(l), 'plan-push-today').owed ?? []).toEqual([])
  })
  it('says an item whose flow the ledger has not read is not measured, and does not fold', () => {
    const ledger = base([])
    ledger.items = ledger.items!.filter(e => e.id.endsWith('/I21'))
    const unread = rolled(ledger)
    for (const e of unread.items!) delete e.flow
    const b = linePlanBlock(L, { ok: true, data: unread }, at, false, undefined, null, {}, 'G2', {}, undefined, null, null)
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    const c = planCards(b.plan, ['plan-push-today'], { line: L, now: at, full: (id, group, row) => fullAddress(scope, id, group, row) })[0]
    expect(c.owed).toEqual(['item flow'])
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
    expect(c.main).toMatchObject({ value: '1 of 1', unit: 'on PROD', pct: '100%' })
    expect(c.say).not.toContain('ticked')
  })
})

// CoS m_01M96C3P2G (2026-12-06, additions to m_01M963PTXW): a past round "ended", not "closed"; the number says how many
// left undelivered; each undelivered row says where it went, only as its stay in the ledger reads; the state's first
// word is a role-coloured tag. CoS m_01M96N1DDY (I37): what was carried, dropped or moved out is not the round's, neither
// counted nor listed. Fixture: R1 also held I12 (carried to R2), I30 (dropped), I31 (moved out of rounds), I33 (left
// open) and I34 (a stay with no outcome the page knows: not measured).
describe('pm-view: a past round ended, and where its undelivered items went', () => {
  const ledger = () => {
    const l = base(served())
    const r1 = l.rounds![0] as unknown as Record<string, unknown>
    r1.items = [`${L}/I9`, `${L}/I12`, `${L}/I30`, `${L}/I31`, `${L}/I32`]
    for (const e of l.items!) if (e.id.endsWith('/I12')) e.rounds = [{ round: R1, joined_at: '2026-12-05T01:00:00Z', outcome: 'carried', to: R2 } as never, stay(R2, 'in_round') as never]
    l.items!.push(item('I30', { round: null as never, rounds: [stay(R1, 'dropped')] as never }))
    l.items!.push(item('I31', { round: null as never, rounds: [stay(R1, 'left')] as never }))
    l.items!.push(item('I33', { round: null as never, rounds: [stay(R1, 'open')] as never }))
    l.items!.push(item('I34', { round: null as never, rounds: [stay(R1, 'in_round')] as never }))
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
  it('counts the items the round kept, and says how many left undelivered', () => {
    expect(c().main).toMatchObject({ value: '1 of 3', unit: 'on PROD', pct: '33%', aside: '2 left undelivered' })
  })
  it('writes where each undelivered item went, as its stay reads', () => {
    expect(state('I33').text).toBe('not started · left open')
    expect(state('I34').text).toBe('not started · where it went: not measured')
  })
  // Negative control: carried, dropped and moved out are neither rows nor counted.
  it('lists nothing carried, dropped or moved out', () => {
    expect(c().table!.rows.map(r => r.id).filter(id => /I(12|30|31)$/.test(id))).toEqual([])
  })
  // PROD 12-06 13:53 CT, 1280 px: the destination was cut ("carri…"); 14:23 CT, 390 px: "blocked · 8-3-m…". Every
  // state wraps in its cell.
  it('wraps every state, with a destination or not', () => {
    expect(state('I33').wrap).toBe(true)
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
    expect(state('I33').chip).toEqual({ role: 'neutral', word: 'not started' })
    // The on-PROD rows fold at first; drawn unfolded to see the success tag.
    const k = c()
    const html = renderToStaticMarkup(createElement(CardGrid, { cards: [{ ...k, table: { ...k.table!, rows: k.table!.rows.map(({ under: _u, ...r }) => r) } }] }))
    expect(html).toContain('<span class="card-chip bg-success/15 text-success">on PROD</span>')
    expect(html).toContain('<span class="card-chip bg-muted text-muted-foreground">not started</span><span class="text-muted-foreground"> · left open</span>')
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b/i)
  })
})

// CoS m_01M96C3P2G: the tags, one each; any other state (k of n commits live) is plain text. I37: the state is the
// ledger's delivery; the line's wait sentence stays on hover only.
describe('pm-view: state tags, one case each', () => {
  const cellOf = (over: Record<string, unknown>) => {
    const l = base(served(false))
    setItem(l, 'I12', over)
    return byId(cards(l), 'plan-conclusion').table!.rows.find(r => r.id === 'i-I12')!.cells[2]
  }
  // PROD 12-06 14:58 CT, R2 I18: the line's whole wait sentence wrapped the row to five lines; it is on hover only.
  it('keeps a long wait sentence out of the state, whole in the title', () => {
    const long = 'UI 参谋长（thread:local_716b8924）：交付卡、审计页、Earlier 下拉上 PROD 后重新评一遍，12-08 CT 前'
    const x = cellOf({ status: 'boundary', waiting_on: long })
    // Mockup v4 (8-4-cadence/I1): the wait's head only, cut at its first separator; the whole sentence on hover.
    expect(x.text).toBe('not started · waits on UI 参谋长')
    expect(x.title).toContain('12-08 CT 前')
  })
  // PROD 12-06 15:30 CT, R2 I18 (I7 check): the state never shows a thread id.
  it('never shows a wait sentence\'s thread id in the state', () => {
    const x = cellOf({ status: 'boundary', waiting_on: 'UI 参谋长 (thread:local_716b8924-70f4) re-judges after PROD' })
    expect(x.text).not.toContain('thread:')
  })
  it('waits on in warning', () => expect(cellOf({ delivery: { delivered: false, why: 'not delivered yet: 8-3-metrics/I9' } }).chip).toEqual({ role: 'warning', word: 'waits on' }))
  it('not started in neutral', () => expect(cellOf({}).chip).toEqual({ role: 'neutral', word: 'not started' }))
  // Mockup v4 (8-4-cadence/I1): "not started · waits on ui-design", in neutral, grouped under Waiting on others.
  it('not started names whom it waits on, and sits with the waiting', () => {
    const l = base(served(false))
    setItem(l, 'I12', { status: 'boundary', waiting_on: 'ui-design（12-09 PROD 批次上线并交三宽截图）' })
    const t = byId(cards(l), 'plan-conclusion').table!
    const cell = t.rows.find(r => r.id === 'i-I12')!.cells[2]
    expect(cell.text).toBe('not started · waits on ui-design')
    expect(cell.chip).toEqual({ role: 'neutral', word: 'not started' })
    const heads = t.rows.filter(r => r.group).map(r => r.group!.text)
    const at = t.rows.findIndex(r => r.id === 'i-I12')
    const groupAbove = [...t.rows.slice(0, at)].reverse().find(r => r.group)!
    expect(heads).toContain(groupAbove.group!.text)
    expect(groupAbove.id).toContain('waiting')
  })
  // Negative control: no wait written, no "waits on".
  it('not started with no wait says no one', () => expect(cellOf({}).text).toBe('not started'))
  // Negative control: a state none of the tags names gets none.
  it('no tag for k of n commits live', () => expect(cellOf({ delivery: { delivered: false, why: '1 of 3 commits live' } }).chip).toBeUndefined())
})

// CoS m_01M96DGJV5 (PROD 13:32 CT): an item no commit measures (10-cockpit/I17, measured_by self) read "not started", as if
// no one had touched it. The ledger's measured_by as served says which; the page infers none.
describe('pm-view: an item no commit measures', () => {
  const none = { delivered: false, why: 'no commit measures it: measured_by self' }
  const rowOf = (id: string, over: Record<string, unknown>) => {
    const l = base(served(false))
    setItem(l, id, over)
    const k = byId(cards(l), 'plan-conclusion')
    return { cell: k.table!.rows.find(r => r.id === `i-${id}`)!.cells, main: k.main }
  }
  it('self-reported, on a standard\'s mover (I12) and on an item moving none (I21), still an empty box and counted', () => {
    for (const id of ['I12', 'I21']) {
      const { cell, main } = rowOf(id, { status: 'unknown', measured_by: 'self', delivery: none })
      expect(cell.slice(0, 3).map(x => x.text)).toEqual(['☐', `${id} item ${id}`, 'no commits · self-reported'])
      expect(cell[2].chip).toEqual({ role: 'neutral', word: 'no commits' })
      expect(main.value).toBe('1 of 3')
    }
  })
  it('nothing measures it', () => expect(rowOf('I12', { status: 'unknown', measured_by: 'none', delivery: none }).cell[2].text).toBe('no commits · nothing measures it'))
  // Negative control: measured by commits, with none yet, still reads not started.
  it('commits measure it: not started', () => expect(rowOf('I12', { status: 'unknown', measured_by: 'commits' }).cell[2].text).toBe('not started'))
})

// 2026-12-06, platform 4f098031 (then stage verify_overdue, verification overdue since 5-approvals/I31); CoS m_01M96N1DDY (I37): an item delivered and past its
// verify_due is the audit page's, not Push today's; Delivered ticks it.
describe('pm-view: a reading past verify_due', () => {
  const ledger = () => {
    const l = base(served(false))
    setItem(l, 'I13', { status: 'pending' })
    l.items!.push(item('I40', { standards: [`${L}/S5`], status: 'warn', shipped_at: '2026-12-04T10:00:00Z', status_reason: 'past its date',
      delivery: onProd, verification: { state: 'overdue', verify_due: '2026-12-05T06:00:00Z', short_of: ['S5 has no reading'] } } as Partial<LedgerEntry>))
    return l
  }
  it('does not push it today', () => {
    expect(byId(cards(ledger()), 'plan-push-today').exceptions.some(e => e.text.startsWith('I40'))).toBe(false)
  })
  it('ticks it on PROD in Delivered', () => {
    const row = byId(cards(ledger()), 'plan-conclusion').table!.rows.find(r => r.id === 'i-I40')!
    expect(row.cells[0].text).toBe('✓')
  })
  it('says who wrote a wait and when on the ✎ hover, from wait_said', () => {
    const l = base(served())
    setItem(l, 'I12', { wait_said: { by: 'thread:local_x', at: '2026-12-05T21:03:00Z' } })
    const cell = byId(cards(l), 'plan-conclusion').table!.rows.find(r => r.id === 'i-I12')!.cells[3]
    expect(cell.title).toContain('✎ written by thread:local_x Dec 5, 3:03 PM CT')
  })
})

// Task m_01M963PTXW, 2026-12-06: Delivered says delivery alone, a ✓ or an empty box and one word set
// (closeWords.ts DELIVERY_WORDS); one case per word. CoS m_01M96N1DDY (I37): each word read from delivery.why as the
// ledger serves it, the tick from delivery.delivered alone.
describe('pm-view: delivery words, one case each', () => {
  const rowOf = (over: Record<string, unknown>, id = 'I12') => { const l = base(served(false)); setItem(l, id, over); return byId(cards(l), 'plan-conclusion').table!.rows.find(r => r.id === `i-${id}`)!.cells }
  const why = (w: string) => ({ delivery: { delivered: false, why: w } })
  it('✓ on PROD: the ledger reads it delivered', () => {
    const c = rowOf({ delivery: onProd })
    expect([c[0].text, c[2].text]).toEqual(['✓', 'on PROD'])
  })
  // Negative control: the audit's reading or acceptance makes no tick.
  it('☐ while the ledger reads it not delivered, whatever the audit and its reading say', () => {
    const c = rowOf({ ...why('2 of 3 commits live'), status: 'ok', accepted_at: '2026-12-05T12:00:00Z', progress: { done: 3, total: 3 } })
    expect(c[0].text).toBe('☐')
  })
  it('☐ k of n commits live: where the rest wait follows', () => {
    const c = rowOf(why('1 of 3 commits live: 2 on main'))
    expect([c[0].text, c[2].text]).toEqual(['☐', '1 of 3 commits live · 2 on main'])
  })
  it('☐ more to come: its commits so far live, the line says more', () => {
    const c = rowOf({ ...why('all 18 commits live; more to come (more)'), text: 'the Owed page' })
    expect([c[0].text, c[2].text]).toEqual(['☐', 'more to come'])
    expect(c[2].title).toContain('more to come')
  })
  // CoS m_01M95CW8VZ 2026-12-06: I24 and I13 waited on another line's item with their own commits in.
  it('☐ waits on <item>: another line delivers the rest', () => {
    const c = rowOf(why('not delivered yet: 8-3-metrics/I9'))
    expect([c[0].text, c[2].text]).toEqual(['☐', 'waits on 8-3-metrics/I9'])
  })
  it('☐ not started: no commit names it', () => {
    const c = rowOf({})
    expect([c[0].text, c[2].text]).toEqual(['☐', 'not started'])
  })
  it('☐ no commits · self-reported', () => {
    expect(rowOf({ measured_by: 'self', ...why('no commit measures it') })[2].text).toBe('no commits · self-reported')
  })
  it('☐ no commits · nothing measures it', () => {
    expect(rowOf({ measured_by: 'none', ...why('no commit measures it') })[2].text).toBe('no commits · nothing measures it')
  })
  // A delivery the ledger does not serve is said, never inferred from the item's commits.
  it('says delivery not measured when the ledger serves none, its commits all in or not', () => {
    const c = rowOf({ delivery: undefined, progress: { done: 3, total: 3 } })
    expect([c[0].text, c[2].text]).toEqual(['☐', 'delivery not measured'])
  })
  // Every empty-box row of the fixture: none starts with on PROD.
  it('never starts an empty box\'s state with on PROD', () => {
    const k = byId(cards(base(served(false))), 'plan-conclusion')
    for (const r of k.table!.rows.filter(x => x.cells[0]?.text === '☐')) expect(r.cells[2].text).not.toMatch(/^on PROD/)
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
  // Board (BOARD_RULES 2): urgency groups by state too, never one flat list.
  // I12 is not started but its line wrote a wait: it sits with the waiting (mockup v4, 8-4-cadence/I1).
  it('groups by state under urgency', () => {
    expect(groupsOf('urgency')).toEqual(['Waiting on others · 1', 'Not started · 3'])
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
    // Board: rounds are picked without a goal (goals have their own block), so the pill names no goal.
    expect(html).toContain('href="#brief?preset=plan&amp;line=10-cockpit&amp;round=R1"')
    expect(html).toMatch(/aria-label="Round">.*<\/summary>.*R2 now/)
  })
  // Mockup v4 (8-4-cadence/I1): the picked round's id and title in words beside the pills, not on hover only.
  it('writes the picked round\'s title beside the pills', () => {
    const l = base(served())
    const html = scopeHtml(l, '#brief?preset=plan&line=10-cockpit')
    const r2 = l.rounds!.find(r => r.id.endsWith('/R2'))!
    expect(html).toContain(`data-testid="plan-round-title"`)
    expect(html).toContain(`R2 · ${r2.title}`)
    // Picking the past round names that one instead.
    const r1 = l.rounds!.find(r => r.id.endsWith('/R1'))!
    expect(scopeHtml(l, '#brief?preset=plan&line=10-cockpit&round=R1')).toContain(`R1 · ${r1.title}`)
  })
  it('marks Earlier when the picked round is inside it', () => {
    expect(scopeHtml(base(served()), '#brief?preset=plan&line=10-cockpit&goal=G2&round=R1')).toContain('aria-current="page">R1 · Earlier (1) ▾</summary>')
  })
  // Negative control: no goal is closed, so the goals draw no Earlier pill.
  it('draws no Earlier for goals when none is closed', () => {
    const html = scopeHtml(base(served()), '#brief?preset=plan&line=10-cockpit&goal=G2')
    expect(html).not.toMatch(/aria-label="Earlier goals/)
  })
  // Board: goals left the scope bar for their own block, closed ones folded there; the bar draws no goal pill at all.
  it('draws no goal pill, closed or open, on the scope bar', () => {
    const l = base(served())
    l.goals!.push({ id: `${L}/G1`, title: 'one', closed: true } as never)
    const html = scopeHtml(l, '#brief?preset=plan&line=10-cockpit&goal=G2')
    expect(html).not.toContain('Earlier goals')
    expect(html).not.toMatch(/>G1<\/a>/)
  })
  const whole = (l: LedgerLine) => {
    const b = linePlanBlock(L, { ok: true, data: rolled(l) }, at, false, undefined, null, {}, undefined, { unanswered: { ok: true, data: { letters: [] } }, lines: { ok: true, data: { structure: noWaits } } } as never)
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    return byId(planCards(b.plan, ['plan-conclusion'], { line: L, now: at, full: (id, group, row) => fullAddress({ ...scope, goal: null }, id, group, row) }), 'plan-conclusion')
  }
  // Board: the whole line's Delivered reads the round going on (its rows, no goal rows); goals have their own block.
  it('draws no goal rows in the whole line\'s Delivered', () => {
    const l = base(served())
    l.goals!.push({ id: `${L}/G1`, title: 'one', closed: true } as never)
    expect(whole(l).table!.rows.some(r => r.id.startsWith('goal-') || r.id === 'g-goals-closed')).toBe(false)
  })
  // Task m_01M96ZKZWB: the whole line said "not delivered: I12, I21" with no titles; they fold under the goals, each
  // with its title and where it stopped, as the ledger serves them.
  // Board: with a round going on the whole line reads that round; the line's own rollup and its undelivered rows are
  // drawn when no round is going on (the fixture's rounds taken away).
  it('folds the whole line\'s undelivered items with titles and where each stopped', () => {
    const l = base(served())
    l.rounds = []
    setItem(l, 'I12', { delivery: { delivered: false, why: '1 of 2 commits live: 1 on main' } })
    const t = whole(l).table!
    expect(t.rows.find(r => r.id === 'g-left')!.group!.text).toBe('Not delivered · 2')
    const row = t.rows.find(r => r.id === `left-${L}/I12`)!
    expect(row.under).toBe('g-left')
    expect(row.cells.map(x => x.text)).toEqual(['I12 item I12', '', '1 of 2 commits live · 1 on main', 'Dec 6'])
    expect(whole(l).say).toBe('2 of 4 delivered · 2 not delivered')
  })
  // Negative control: nothing left undelivered, no such row.
  it('draws no undelivered row when the rollup leaves none', () => {
    const l = base(served())
    l.rounds = []
    l.rollup = { items_delivered: 3, items_total: 3, percent_delivered: 100, left_ids: [] } as never
    expect(whole(l).table?.rows.some(r => r.id === 'g-left') ?? false).toBe(false)
  })
  it('folds the items on PROD without changing the number or the share', () => {
    const r = byId(cards(base(served())), 'plan-conclusion')
    expect(r.main).toMatchObject({ value: '1 of 3', unit: 'on PROD', pct: '33%' })
    expect(r.table!.rows.filter(x => x.under === 'g-on-prod').map(x => x.id)).toEqual(['i-I13'])
  })
})
