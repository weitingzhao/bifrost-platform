import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLASS_IDS, UI_BLOCKS, type RegisteredBlock } from '../blockRegistry'
import { parseBriefHash } from '../briefSpec'
import { everyView, findIn, pick, scopeAddress, scopeOf, scopeText, totalOf, widgetsOf as madeOf } from 'bifrost-sdk/agents'
import { historyAside } from '../asides'
import { cardReads } from '../scopeReads'
import { DOMAINS, domainOfSeat } from '../scopeDomains'
import { SPARE_BLOCKS, WIDGET_BLOCKS, homeOf, plugOf } from '../plugged'
import type { CardSummary } from '../cards/cardTypes'
import { earlierOf, reportOf } from '../check/checks'
import verdictsWidget from '../widgets/verdicts.widget'
import agentsWidget from '../widgets/agents.widget'
import onprodWidget from '../widgets/onprod.widget'
import type { ScopeData, WidgetModule } from '../widgets/widget'

/*
 * m_01M9ER1SX6 (2026-12-09): one page for every scope, a widget a plugin, a number the same wherever it is counted.
 */
const BRIEF = join(__dirname, '..')
const data = (cards: CardSummary[] = []): ScopeData => ({ now: 0, cards: new Map(cards.map(c => [c.id, c])), dark: new Map(), people: new Map(), rounds: new Map(), titles: new Map() })
const card = (id: string, good: number, of: number): CardSummary => ({ id, name: id, scope: '', at: null, every: '', main: { value: String(good), unit: '' }, say: `${id} says.`, state: good === of ? 'clear' : 'watch', exceptions: [], chart: null, href: '', source: 'system', size: 's', gauge: { good, of, what: 'x', was: null } }) as CardSummary
const none: ReadonlyMap<string, WidgetModule> = new Map()
const widgetsOf = (d: ScopeData, blocks?: readonly RegisteredBlock[], modules: ReadonlyMap<string, WidgetModule> = none) => madeOf(d, blocks?.map(b => plugOf(b, modules)))

describe('the registry', () => {
  // sdk-audit 12-11: every widget lands in one of the map's domains; none is a row of its own (No domain).
  it('gives every block a class, and every one that counts a domain of the map', () => {
    const blocks = UI_BLOCKS.filter(b => b.kind === 'block' && b.product === 'brief')
    // The drawing of the whole system opens as a page of its own.
    expect(blocks.filter(b => !b.class && !b.no_widget).map(b => b.id)).toEqual(['map-whole'])
    expect(blocks.filter(b => b.class && !CLASS_IDS.includes(b.class)).map(b => b.id)).toEqual([])
    expect(WIDGET_BLOCKS.filter(b => !DOMAINS.some(d => d.id === homeOf(b))).map(b => b.id)).toEqual([])
  })
  it('a block off the pages is found and never counted', () => {
    const on = new Set(WIDGET_BLOCKS.map(b => b.id))
    expect(SPARE_BLOCKS.filter(b => on.has(b.id)).map(b => b.id)).toEqual([])
    const b = SPARE_BLOCKS.find(x => !x.plan)!
    const all = widgetsOf(data([card(b.id, 1, 2)]))
    expect(all[b.class].spare.map(w => w.id)).toContain(b.id)
    expect(all[b.class].whole.map(w => w.id)).not.toContain(b.id)
    expect(findIn(SPARE_BLOCKS, b.name, CLASS_IDS).map(x => x.id)).toContain(b.id)
  })
})

describe('the page', () => {
  it('a block has one module at most', () => {
    const of = readdirSync(join(BRIEF, 'widgets')).filter(f => f.endsWith('.widget.ts')).map(f => /block: ['"]([^'"]+)['"]|\('([a-z-]+)'/.exec(readFileSync(join(BRIEF, 'widgets', f), 'utf8'))?.slice(1).find(Boolean))
    expect(of.filter((x, i) => !x || of.indexOf(x) !== i)).toEqual([])
    expect(of.filter(x => !UI_BLOCKS.some(b => b.id === x))).toEqual([])
  })
})

// owner_said be17a8c1, 40ce39aa and the ones after (2026-12-09): one lobby, two rows, whose and what.
describe('the two rows', () => {
  const d = data(WIDGET_BLOCKS.map(b => card(b.id, 1, 2))), all = widgetsOf(d)
  const every = (dom: string | null) => ({ kind: 'now' as const, dom, every: true as const })
  it('two choices make an address, one left out is all, and it opens what it says', () => {
    expect(scopeAddress(every(null))).toBe('#brief')
    expect(scopeAddress({ kind: 'debt', dom: null })).toBe('#brief?lead=debt')
    for (const dom of [null, ...DOMAINS.map(x => x.id)]) {
      expect(scopeOf(scopeAddress(every(dom)))).toEqual(every(dom))
      for (const kind of CLASS_IDS) expect(scopeOf(scopeAddress({ kind, dom }))).toEqual({ kind, dom })
    }
  })
  it('an old address opens the lobby at that domain', () => {
    for (const x of DOMAINS.filter(y => y.preset)) expect(scopeOf(`#brief?preset=${x.preset}`)).toMatchObject({ dom: x.id, every: true })
    expect(scopeOf('#brief?preset=ci&lead=all')).toMatchObject({ dom: 'ci', every: true })
    // What an agent calls it (m_01M9F7A070).
    expect(scopeOf('#brief?preset=lobby')).toEqual({ kind: 'now', dom: null, every: true })
    expect(scopeOf('#brief?preset=lobby&lead=now')).toEqual({ kind: 'now', dom: null })
    expect(scopeOf('#brief?preset=plan&line=10-cockpit')).toBeNull()
    // Every address with no page or block named opens it: a proposal for no page is no page of its own.
    for (const q of ['', '?line=10-cockpit&as=text', '?at=nowhere', '?proposal=x', '?line=10-cockpit&proposal=x', '?preset=lobby&proposal=x']) {
      expect(parseBriefHash(`#brief${q}`).lobby, q).toBe(true)
      expect(scopeOf(`#brief${q}`), q).toEqual({ kind: 'now', dom: null, every: true })
    }
    expect(scopeOf('#brief?lead=health&at=nowhere')).toEqual({ kind: 'health', dom: null })
  })
  it('an agent reads the same choice: every domain by name, a domain’s widgets class by class', () => {
    const text = (dom: string | null) => scopeText(all, every(dom), everyView(all, dom, d))
    for (const x of DOMAINS) expect(text(null)).toContain(`${x.name}: `)
    for (const w of pick(all, { kind: 'health', dom: 'ci' })) expect(text('ci')).toContain(w.name)
  })
})

// m_01M9F090HP (2026-12-09): the numbers that are there are right. Over every registered widget, so a new one cannot break it.
describe('the numbers agree', () => {
  const health = WIDGET_BLOCKS.filter(b => b.class === 'health')
  const alone = (b: RegisteredBlock, c: CardSummary) => widgetsOf(data([c]), [b], none).health.whole[0]!
  it('a widget reads everyone’s: no card is asked for by a line', () => {
    expect(cardReads().filter(r => /[?&]line=/.test(r.address)).map(r => r.address)).toEqual([])
    expect(new Set(cardReads().flatMap(r => r.ids)).size).toBeGreaterThan(40)
  })
  it.each(health.map(b => [b.id, b] as const))('%s: no row to complain of is not a goal met', (id, b) => {
    const { gauge: _, ...clear } = card(id, 1, 1), w = alone(b, clear as CardSummary)
    expect([totalOf('health', [w]), w.tone ?? null]).toEqual([null, null])
  })
  it.each(health.map(b => [b.id, b] as const))('%s: counts with a goal and not without, and its number moves with what it reads', (id, b) => {
    const at = [[0, 4], [1, 4], [3, 4], [4, 4]].map(([g, of]) => totalOf('health', [alone(b, card(id, g!, of!))]))
    const counted = !!b.summary?.goal && !b.sum_of
    expect(at.map(t => t?.text ?? null)).toEqual(counted ? ['0', '25', '75', '100'] : [null, null, null, null])
  })
  it('a card whose number is another one counts by what it says it met', () => {
    const b = health.find(x => x.summary?.goal && !x.sum_of)!, { gauge: _, ...c } = card(b.id, 1, 1)
    const w = alone(b, { ...c, main: { value: '23.0 h', unit: 'old' }, met: { good: 1, of: 4 } } as CardSummary)
    expect([w.value, w.unit, totalOf('health', [w])?.text]).toEqual(['25%', '1 of 4', '25'])
  })
})

describe('finding a widget', () => {
  it('by its name, or by a question it is asked in', () => {
    for (const b of WIDGET_BLOCKS) {
      expect(findIn(WIDGET_BLOCKS, b.name, CLASS_IDS).map(x => x.id), b.name).toContain(b.id)
      for (const q of b.ask.filter(x => x.length > 3)) expect(findIn(WIDGET_BLOCKS, q, CLASS_IDS).map(x => x.id), q).toContain(b.id)
    }
    expect(findIn(WIDGET_BLOCKS, 'zzqq', CLASS_IDS)).toEqual([])
  })
})

// m_01M9F7A070 (2026-12-09): signed out, Now said Reading the system for ever: its sessions' names come from the map,
// and a map that would not answer read as one that had not answered yet.
describe('a read that failed', () => {
  const agents = UI_BLOCKS.filter((b): b is RegisteredBlock => b.id === 'lines-now'), modules = new Map([['lines-now', agentsWidget as WidgetModule]])
  const now = (map?: ScopeData['map']) => widgetsOf({ ...data([card('lines-now', 1, 1)]), map }, agents, modules).now
  it('is not read, where one on its way is being read', () => {
    expect(now()).toMatchObject({ reading: [{ id: 'lines-now' }], dark: [] })
    expect(now({ ok: false, reason: 'catalog workforce (engine): sign in to read (HTTP 401)' })).toMatchObject({ reading: [], dark: [{ id: 'lines-now' }] })
  })
})

// 2026-12-10: History said its weeks were not set side by side while the read already gave the week before.
describe('History beside the week before', () => {
  const rows = (line: string, xs: [string, number, number | null][]) => xs.map(([verdict, value, prev]) => ({ name: 'audit_conclusions', value, prev, labels: { line, verdict } }))
  const said = (readings: ReturnType<typeof rows>, dom: string | null = null) => historyAside([], dom, { ...data(), verdicts: { ok: true, data: { readings } } }).find(s => s.head === 'Better or worse')!
  const plan = (xs: [string, number, number | null][]) => rows('1-plan', xs)
  it('says which way the share that came true went, with both counts', () => {
    expect(said(plan([['达到', 9, 3], ['没达到', 1, 3]]))).toMatchObject({ value: 'Better', note: '9 of 10 came true, 3 of 6 the week before' })
    expect(said(plan([['达到', 3, 6], ['部分', 3, null]]))).toMatchObject({ value: 'Worse' })
    expect(said(plan([['达到', 5, 5]]))).toMatchObject({ value: 'The same' })
  })
  it('counts a verdict of not checked in neither week', () => expect(said(plan([['达到', 5, 5], ['没核', 4, 9]]))).toMatchObject({ note: '5 of 5 came true, 5 of 5 the week before' }))
  it('does not compare a handful', () => {
    expect(said(plan([['达到', 20, 2], ['没达到', 1, 1]]))).toMatchObject({ unmeasured: true, note: 'only 3 judged the week before' })
    expect(said(plan([['达到', 2, 9]]))).toMatchObject({ unmeasured: true, note: 'only 2 judged this week' })
  })
  it('says so when the week before had none', () => expect(said(plan([['达到', 9, null]]))).toMatchObject({ unmeasured: true, note: 'nothing was judged the week before' }))
  it('says the verdicts were not read when they were not, never that none was judged', () => {
    const none = [{ name: 'audit_conclusions', value: null, note: 'not read yet' }] as never
    expect(said(none)).toMatchObject({ unmeasured: true, note: 'the verdicts were not read' })
    expect(said([])).toMatchObject({ unmeasured: true, note: 'nothing was judged the week before' })
    expect(verdictsWidget.rows({ ...data(), verdicts: { ok: true, data: { readings: none } } } as never)).toBe('not read yet')
  })
  it("leaves another domain's out of a domain's page", () => expect(said([...plan([['达到', 5, 5]]), ...rows('3-4-verify-release-ci', [['没达到', 5, 5]])], domainOfSeat('1-plan'))).toMatchObject({ note: '5 of 5 came true, 5 of 5 the week before' }))
})

// PROD 2026-12-10, in the minutes after a release: the ledger had not read every item, and "never checked" went 300, 352, 379, 442.
describe('what reached PROD, while the ledger is not read whole', () => {
  const say = (unchecked: number, left: number) => {
    const d = { ...data(), lines: { ok: true, data: { lines: [{ id: '11-station', acceptance: { shipped_unrequested: unchecked }, rollup: { items_unread: 0, items_counts_unread: left } }] } } } as never
    const w = onprodWidget.of(onprodWidget.rows(d) as never[], d, null as never)
    return w.say
  }
  it('says the number is the least it can be, and how many are not read', () => {
    expect(say(300, 142)).toBe('At least 300 things reached PROD and nobody ever checked them; 142 more things not read yet.')
    expect(say(0, 5)).toBe('5 things not read yet.')
  })
  it('says the number alone once everything is read', () => {
    expect(say(442, 0)).toBe('442 things reached PROD and nobody ever checked them.')
  })
})

it('the day before today the hourly check kept is what a share is set beside', () => {
  const now = Date.parse('2026-12-11T18:00:00Z'), days = [{ date: '2026-12-09', shares: { coverage: [10, 16] } }, { date: '2026-12-10', shares: { coverage: [13, 16] } }, { date: '2026-12-11', shares: { coverage: [15, 16] } }]
  expect(earlierOf(reportOf({ checked_at: '', widgets: [], days }), now).get('coverage')).toEqual({ good: 13, of: 16, since: '12-10' })
  expect(earlierOf(reportOf({ widgets: [] }), now).size).toBe(0)
})
it('a block that adds others up names blocks there are', () => expect(UI_BLOCKS.flatMap(x => x.sum_of ?? []).filter(id => !UI_BLOCKS.some(x => x.id === id))).toEqual([]))
