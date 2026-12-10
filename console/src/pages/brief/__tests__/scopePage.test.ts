import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLASS_IDS, UI_BLOCKS, type RegisteredBlock } from '../blockRegistry'
import { parseBriefHash } from '../briefSpec'
import { findIn } from '../../../sdk/findWidget'
import { scopeAddress, scopeOf, stepOf } from '../../../sdk/scope'
import { boardOf, everyView, ownView, scopeText } from '../../../sdk/scopeBoard'
import { laidOut, pageKey, putOn, takenOff } from '../../../sdk/scopeArrange'
import { inRed, pct } from '../../../sdk/widget'
import { refusal, ruleOf, stood, totalOf } from '../../../sdk/scopeClasses'
import { historyAside } from '../asides'
import { cardReads } from '../scopeReads'
import { DOMAINS, domainOfSeat } from '../scopeDomains'
import { SPARE_BLOCKS, WIDGET_BLOCKS, homeOf, plugOf } from '../plugged'
import { chosen, numberOf, pageOf, pick, widgetsOf as madeOf, within } from '../../../sdk/scopeWidgets'
import type { CardSummary } from '../cards/cardTypes'
import { earlierOf, reportOf } from '../check/checks'
import verdictsWidget from '../widgets/verdicts.widget'
import agentsWidget from '../widgets/agents.widget'
import { cardWidget } from '../widgets/card'
import onprodWidget from '../widgets/onprod.widget'
import type { ScopeData, Widget, WidgetModule } from '../widgets/widget'

/*
 * m_01M9ER1SX6 (2026-12-09): one page for every scope, a widget a plugin, a number the same wherever it is counted.
 */
const BRIEF = join(__dirname, '..')
const data = (cards: CardSummary[] = []): ScopeData => ({ now: 0, cards: new Map(cards.map(c => [c.id, c])), dark: new Map(), people: new Map(), rounds: new Map(), titles: new Map() })
const card = (id: string, good: number, of: number): CardSummary => ({ id, name: id, scope: '', at: null, every: '', main: { value: String(good), unit: '' }, say: `${id} says.`, state: good === of ? 'clear' : 'watch', exceptions: [], chart: null, href: '', source: 'system', size: 's', gauge: { good, of, what: 'x', was: null } }) as CardSummary
const block = (id: string, kind: string, home: string | null): RegisteredBlock => ({ ...UI_BLOCKS.find(b => b.kind === 'block')!, id, name: id, class: kind as never, home, product: 'brief', no_widget: undefined, no_summary: undefined, sum_of: undefined, summary: kind === 'health' ? { goal: 'All of it' } : undefined }) as unknown as RegisteredBlock
const none: ReadonlyMap<string, WidgetModule> = new Map()
const widgetsOf = (d: ScopeData, blocks?: readonly RegisteredBlock[], modules: ReadonlyMap<string, WidgetModule> = none) => madeOf(d, blocks?.map(b => plugOf(b, modules)))

describe('the registry', () => {
  it('gives every block a class, and one that counts a home or the reason it has none', () => {
    const blocks = UI_BLOCKS.filter(b => b.kind === 'block' && b.product === 'brief')
    // The drawing of the whole system opens as a page of its own.
    expect(blocks.filter(b => !b.class && !b.no_widget).map(b => b.id)).toEqual(['map-whole'])
    expect(blocks.filter(b => b.class && !CLASS_IDS.includes(b.class)).map(b => b.id)).toEqual([])
    expect(WIDGET_BLOCKS.filter(b => homeOf(b) != null && !DOMAINS.some(d => d.id === homeOf(b))).map(b => b.id)).toEqual([])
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

describe('a widget plugged in', () => {
  const blocks = DOMAINS.slice(0, 3).flatMap((d, i) => [block(`a${i}`, 'health', d.id), block(`b${i}`, 'health', d.id)])
  const cards = blocks.map((b, i) => card(b.id, i % 2 ? 4 : 3, 4))
  const all = widgetsOf(data(cards), blocks, none)
  const count = (ws: readonly Widget[]) => totalOf('health', ws)?.count ?? { n: 0, of: 0 }

  it('counts once on its domain and once in the lobby: the domains add up to it', () => {
    const top = count(pick(all, { kind: 'health', dom: null }))
    const own = DOMAINS.map(d => count(pick(all, { kind: 'health', dom: d.id })))
    expect(top).toEqual({ n: 3, of: 6 })
    expect(own.reduce((a, c) => ({ n: a.n + c.n, of: a.of + (c.of ?? 0) }), { n: 0, of: 0 })).toEqual(top)
  })
  it('is the same widget in its summary and the lobby, and picked out of either', () => {
    const at = DOMAINS[0]!.id
    const [lobby, own, alone] = [{ dom: null }, { dom: at }, { dom: at, only: ['a0'] }].map(s => pageOf(all, { kind: 'health', ...s }, data(cards)))
    expect(own!.widgets.find(w => w.id === 'a0')).toEqual(lobby!.widgets.find(w => w.id === 'a0'))
    // The number is of those picked, and what it is a part of stands beside it.
    expect(alone!.widgets.map(w => w.id)).toEqual(['a0'])
    expect(numberOf(all, 'health', at, ['a0']).total!.count.of).toBe(1)
    expect(alone!.wide).toContain(`all ${lobby!.big}${lobby!.unit ?? ''}`)
    expect(lobby!.wide).toBeUndefined()
    expect(chosen(own!.widgets, ['a0']).map(w => w.id)).toEqual(['a0'])
    expect(chosen(own!.widgets, ['gone'])).toEqual(own!.widgets)
    const a = scopeAddress({ kind: 'health', dom: at, only: ['a0', 'b0'] })
    expect(a).toContain('w=a0,b0')
    expect(scopeOf(a)).toEqual({ kind: 'health', dom: at, only: ['a0', 'b0'] })
  })
  it('one that does not say what its class adds up is refused', () => {
    const m: WidgetModule = { block: 'bad', make: () => ({ id: 'bad', kind: 'now', domain: null, name: 'Bad', value: '1', unit: '', say: 'x', draw: { as: 'word' } }) }
    expect(widgetsOf(data(), [block('bad', 'now', DOMAINS[0]!.id)], new Map([['bad', m]])).now.refused[0]!.why).toBe('it does not say what is stopped')
  })
  it('one not read is out of the sum, and said', () => {
    const lab = [block('x', 'health', DOMAINS[0]!.id), block('y', 'health', DOMAINS[0]!.id)]
    const got = widgetsOf(data([card('x', 4, 4), { ...card('y', 4, 4), state: 'unmeasured' } as CardSummary]), lab, none)
    expect(count(got.health.whole)).toEqual({ n: 1, of: 1 })
    expect(numberOf(got, 'health', null).total!.what).toContain('1 not read')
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
  it('a summary of one’s own stands at its own address, of every class, and says what is on it alone', () => {
    const mine = scopeOf('#brief?own=my-morning')!
    expect([mine, scopeAddress(mine), pageKey(mine)]).toEqual([{ kind: CLASS_IDS[0], dom: null, every: true, own: 'my-morning' }, '#brief?own=my-morning', 'my-morning'])
    expect(scopeOf('#brief?own=not mine')?.own).toBeUndefined()
    expect(ownView(all, d, 'Morning', [])).toMatchObject({ what: 'Morning', big: '', widgets: [] })
    const on = [pick(all, { kind: 'health', dom: null })[0]!, pick(all, { kind: 'debt', dom: null })[0]!]
    const text = scopeText(all, mine, ownView(within(all, on.map(w => w.id)), d, 'Morning', on))
    expect(text).toContain('Morning (#brief?own=my-morning)')
    expect(text.split('\n').filter(l => l.startsWith('- '))).toHaveLength(2)
    // A widget that is not on it says nothing there.
    expect(ownView(within(all, ['map-inventory']), d, 'Morning', on).say).not.toContain('stopped')
  })
  it('the classes step round, all of them among them', () => {
    expect(stepOf(every('ci'), 1)).toMatchObject({ kind: CLASS_IDS[0], dom: 'ci' })
    expect(stepOf({ kind: CLASS_IDS[0]!, dom: 'ci' }, -1)).toMatchObject({ every: true, dom: 'ci' })
  })
  it('the table is a row a domain, each number the one its own page shows', () => {
    const rows = boardOf(all)
    expect(rows.filter(r => r.dom).map(r => r.dom)).toEqual(DOMAINS.map(x => x.id))
    for (const r of rows.filter(x => x.dom)) for (const c of r.cells) expect(c.total).toEqual(numberOf(all, c.kind, r.dom).total)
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
  it('every widget of a page is at its goal, short of it, without one, or not read: none is said twice', () => {
    const cs = health.map((b, i) => (i % 3 === 0 ? card(b.id, i % 2, 1) : i % 3 === 1 ? { ...card(b.id, 1, 1), gauge: undefined } : { ...card(b.id, 1, 1), state: 'unmeasured' as const }) as CardSummary)
    const all = widgetsOf(data(cs), health, none), n = numberOf(all, 'health', null), say = n.total!.what
    const said = [/of (\d+) at/, /, (\d+) ha/, /(\d+) not read/].map(re => Number(re.exec(say)?.[1] ?? 0))
    expect(said.reduce((a, x) => a + x, 0)).toBe(all.health.whole.length)
  })
  it('the agent reads how old the oldest number is, what was not read, and which do not count', () => {
    const b = health.find(x => x.summary?.goal && !x.sum_of)!, bare = health.find(x => !x.summary?.goal)!, gone = health.find(x => x.id !== b.id && x.id !== bare.id)!
    const all = widgetsOf(data([card(b.id, 1, 4), { ...card(bare.id, 1, 1), gauge: undefined } as CardSummary, { ...card(gone.id, 1, 1), state: 'unmeasured' }]), [b, bare, gone], none), s = { kind: 'health' as const, dom: null }
    const text = scopeText(all, s, pageOf(all, s, data()), 0, 120_000).split('\n')
    expect(text[0]).toMatch(/the oldest read 2 min old, 1 not read: ./)
    expect(text.filter(l => l.startsWith('- ')).map(l => /not counted/.test(l))).toHaveLength(3)
    expect(text.filter(l => /, not counted\./.test(l))).toHaveLength(1)
    expect(text.some(l => /: 25% 1 of 4\./.test(l))).toBe(true)
  })
  it('one rounding: the card, the chip and the verdict say the same of any share, and 100 is all of it', () => {
    const b = health.find(x => x.summary?.goal && !x.sum_of)!
    for (let of = 1; of <= 60; of++) for (let g = 0; g <= of; g++) {
      const w = alone(b, card(b.id, g, of)), t = totalOf('health', [w])!, v = pageOf(widgetsOf(data([card(b.id, g, of)]), [b], none), { kind: 'health', dom: null }, data())
      if (new Set([w.value, `${t.text}%`, `${v.big}%`, pct(g, of)]).size > 1 || (t.text === '100') !== (g === of)) throw new Error(`${g} of ${of}: ${w.value} ${t.text} ${v.big} ${pct(g, of)}`)
    }
  })
  it('one that adds others up is shown and not counted', () => {
    const b = { ...block('sum', 'health', DOMAINS[0]!.id), sum_of: ['a', 'b'] }, w = alone(b, card('sum', 1, 2))
    expect([refusal(w), totalOf('health', [w])]).toEqual([null, null])
    expect(UI_BLOCKS.flatMap(x => x.sum_of ?? []).filter(id => !UI_BLOCKS.some(x => x.id === id))).toEqual([])
  })
})

// m_01M9EZTQ4J (2026-12-09): red is for what somebody is to act on today.
describe('red', () => {
  const w = (x: Partial<Widget>): Widget => stood({ id: 'x', kind: 'health', domain: 'ci', name: 'X', value: '', unit: '', say: 'x', draw: { as: 'word' }, ...x })
  it('is for stopped, late or broken; short of a goal is amber, however far', () => {
    expect(w({ met: false, share: { good: 0, of: 9 }, tone: 'bad' }).tone).toBe('warn')
    expect(w({ met: false, fault: 'degraded' }).tone).toBe('bad')
    expect([w({ late: true }), w({ fault: 'failing' }), w({ stops: [{ text: 'a', say: 'a', seconds: 1, who: '', note: '' }] }), w({ tone: 'bad' })].map(inRed)).toEqual([true, true, true, false])
  })
  it('the table’s sentence says what', () => {
    const b = block('gate', 'health', DOMAINS[0]!.id), all = widgetsOf(data([{ ...card('gate', 1, 2), fault: 'degraded' } as CardSummary]), [b], none)
    expect(everyView(all, null, data()).say).toBe(`${DOMAINS[0]!.name}'s gate degraded.`)
  })
})

describe('the reader’s order', () => {
  const none = () => null
  it('a widget that comes later stands last; one taken off stays off until it is put back', () => {
    const kept = putOn(laidOut(undefined, ['a', 'b'], none), undefined, 'a')
    const off = takenOff(laidOut(kept, ['a', 'b'], none), kept, 'a')
    const l = laidOut(off, ['a', 'b', 'c'], none)
    expect(l.a.order).toEqual(['b', 'c'])
    expect(l.off).toEqual(['a'])
    const back = putOn(l, off, 'a')
    expect(laidOut(back, ['a', 'b', 'c'], none).a.order).toEqual(['b', 'c', 'a'])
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
    const own = onprodWidget.rows(d) as never[]
    const w = onprodWidget.of(own, d, null as never) as Widget
    return [w.say, ruleOf('history').says([w])]
  }
  it('says the number is the least it can be, and how many are not read', () => {
    expect(say(300, 142)).toEqual(Array(2).fill('At least 300 things reached PROD and nobody ever checked them; 142 more things not read yet.'))
    expect(say(0, 5)[0]).toBe('5 things not read yet.')
  })
  it('says the number alone once everything is read', () => {
    expect(say(442, 0)).toEqual(Array(2).fill('442 things reached PROD and nobody ever checked them.'))
  })
})

// Local, 2026-12-10: Health read "Worse" for one card that went from 97.07% to 97.07% of a larger whole.
describe('Health beside what it was', () => {
  const at = (good: number, of: number, wasGood?: number, wasOf?: number) => cardWidget({ id: 'coverage', name: 'Coverage', say: 'x', main: { value: '', unit: '' }, state: 'watch', exceptions: [], chart: null,
    gauge: { good, of, what: 'places', was: wasGood == null ? null : { good: wasGood, of: wasOf!, since: '12-09' } } } as unknown as CardSummary, 'health')
  const said = (...ws: Widget[]) => ruleOf('health').slots(ws, null, data()).find(s => s.head === 'Better or worse')!
  it('a share that shows the same percent of another whole is the same', () => {
    expect(said(at(11476, 11823, 11459, 11805))).toMatchObject({ value: 'The same', note: 'Coverage, 11459 of 11805 → 11476 of 11823 since 12-09' })
    expect(said(at(90, 100, 95, 99)).value).toBe('Worse')
  })
  it('of the same whole, one more is better and none more is the same', () => {
    expect([said(at(14, 16, 13, 16)).value, said(at(13, 16, 14, 16)).value, said(at(14, 16, 14, 16)).value]).toEqual(['Better', 'Worse', 'The same'])
  })
  it('counts every widget that keeps an earlier value', () => {
    expect(said(at(14, 16, 13, 16), at(13, 16, 14, 16), at(12, 16, 14, 16), at(1, 2))).toMatchObject({ value: 'Worse', note: '2 worse, 1 better; Coverage, 14 → 13 since 12-09' })
    expect(said(at(14, 16, 13, 16), at(13, 16, 14, 16)).value).toBe('Mixed')
    expect(said(at(1, 2))).toMatchObject({ unmeasured: true })
  })
  it('takes the last day before today the hourly check kept, where the card keeps none', () => {
    const now = Date.parse('2026-12-11T18:00:00Z')
    const earlier = earlierOf(reportOf({ checked_at: '', widgets: [], days: [{ date: '2026-12-09', shares: { coverage: [10, 16] } }, { date: '2026-12-10', shares: { coverage: [13, 16] } }, { date: '2026-12-11', shares: { coverage: [15, 16] } }] }), now)
    expect(ruleOf('health').slots([at(14, 16)], null, { ...data(), earlier })[1]).toMatchObject({ value: 'Better', note: 'Coverage, 13 → 14 since 12-10' })
    expect(earlierOf(reportOf({ widgets: [] }), now).size).toBe(0)
  })
  it('is not measured when fewer than half keep one', () => {
    expect(said(at(14, 16, 13, 16), at(1, 2), at(1, 2))).toMatchObject({ unmeasured: true, note: 'only 1 of 3 keeps an earlier value; Coverage, 13 → 14 since 12-09' })
  })
})
