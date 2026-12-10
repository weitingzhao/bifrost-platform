import { describe, expect, it } from 'vitest'
import { CLASS_IDS } from '../classes'
import { DOMAINS, type Plug, start } from '../host'
import { laidOut, pageKey, putOn, takenOff } from '../scopeArrange'
import { boardOf, everyView, ownView, scopeText } from '../scopeBoard'
import { refusal, ruleOf, stood, totalOf } from '../scopeClasses'
import { scopeAddress, scopeOf, stepOf } from '../scope'
import { chosen, numberOf, pageOf, pick, widgetsOf, within } from '../scopeWidgets'
import { type Data, type Widget, inRed, pct, trendOf } from '../widget'

/*
 * m_01M9ER1SX6 (2026-12-09): one page for every scope, a widget a plugin, a number the same wherever it is counted. On a
 * system that is not there.
 */
const D: Data = { now: 0 }
const GOAL = 'All of it'
/** A Health widget at so many of so many; null: it has no share; undefined: it is not read. */
const share = (id: string, home: string | null, good: number | null | undefined, of = 4, over: Partial<Widget> = {}, form: Partial<Plug> = {}): Plug => ({
  id, name: id, class: 'health', home, ask: ['How is it'], answers: 'How it is', goal: GOAL, ...form,
  make: () => ({ id, kind: 'health', domain: home, name: id, value: good == null ? '7' : pct(good, of), unit: '', say: `${id} says.`, ...(good === undefined ? { met: null, dark: true, value: '–' } : good === null ? {} : { met: good === of, share: { good, of } }), draw: { as: 'word' }, ...over }),
})
start({ root: '#lobby', id: 'harbour', domains: [{ id: 'docks', name: 'Docks' }, { id: 'ferries', name: 'Ferries' }, { id: 'pier', name: 'Pier' }], plugs: [] })
const doms = ['docks', 'ferries', 'pier'], plugs = doms.flatMap((d, i) => [share(`a${i}`, d, 3), share(`b${i}`, d, 4)])
const of = (...ps: Plug[]) => widgetsOf(D, ps, [])
const alone = (good: number, total: number, form: Partial<Plug> = {}) => of(share('x', 'docks', good, total, {}, form)).health.whole[0]!
const all = of(...plugs)

describe('a widget plugged in', () => {
  const count = (ws: readonly Widget[]) => totalOf('health', ws)?.count ?? { n: 0, of: 0 }
  it('counts once on its domain and once in the lobby: the domains add up to it', () => {
    const top = count(pick(all, { kind: 'health', dom: null })), own = doms.map(dom => count(pick(all, { kind: 'health', dom })))
    expect(top).toEqual({ n: 3, of: 6 })
    expect(own.reduce((a, c) => ({ n: a.n + c.n, of: a.of + (c.of ?? 0) }), { n: 0, of: 0 })).toEqual(top)
  })
  it('is the same widget in its summary and the lobby, and picked out of either', () => {
    const [lobby, own, one] = [{ dom: null }, { dom: 'docks' }, { dom: 'docks', only: ['a0'] }].map(s => pageOf(all, { kind: 'health', ...s }, D))
    expect(own!.widgets.find(w => w.id === 'a0')).toEqual(lobby!.widgets.find(w => w.id === 'a0'))
    // The number is of those picked, and what it is a part of stands beside it.
    expect(one!.widgets.map(w => w.id)).toEqual(['a0'])
    expect(numberOf(all, 'health', 'docks', ['a0']).total!.count.of).toBe(1)
    expect(one!.wide).toContain(`all ${lobby!.big}${lobby!.unit ?? ''}`)
    expect(lobby!.wide).toBeUndefined()
    expect([chosen(own!.widgets, ['a0']).map(w => w.id), chosen(own!.widgets, ['gone'])]).toEqual([['a0'], own!.widgets])
    const a = scopeAddress({ kind: 'health', dom: 'docks', only: ['a0', 'b0'] })
    expect([a, scopeOf(a)]).toEqual([expect.stringContaining('w=a0,b0'), { kind: 'health', dom: 'docks', only: ['a0', 'b0'] }])
  })
  it('one that does not say what its class adds up is refused', () => {
    const bad: Plug = { ...share('bad', 'docks', null), class: 'now', make: () => ({ id: 'bad', kind: 'now', domain: null, name: 'Bad', value: '1', unit: '', say: 'x', draw: { as: 'word' } }) }
    expect(of(bad).now.refused).toEqual([{ id: 'bad', name: 'Bad', why: 'it does not say what is stopped' }])
  })
  it('one not read is out of the sum, and said', () => {
    const got = of(share('x', 'docks', 4), share('y', 'docks', undefined))
    expect(count(got.health.whole)).toEqual({ n: 1, of: 1 })
    expect(numberOf(got, 'health', null).total!.what).toContain('1 not read')
  })
  it('one that adds others up is shown and not counted', () => {
    const w = alone(1, 2, { sum_of: ['a', 'b'] })
    expect([refusal(w), totalOf('health', [w])]).toEqual([null, null])
  })
})

describe('the page', () => {
  it('a summary of one’s own stands at its own address, of every class, and says what is on it alone', () => {
    const mine = scopeOf('#lobby?own=my-morning')!, on = [pick(all, { kind: 'health', dom: null })[0]!, pick(all, { kind: 'health', dom: 'pier' })[0]!]
    expect([mine, scopeAddress(mine), pageKey(mine)]).toEqual([{ kind: CLASS_IDS[0], dom: null, every: true, own: 'my-morning' }, '#lobby?own=my-morning', 'my-morning'])
    expect(scopeOf('#lobby?own=not mine')?.own).toBeUndefined()
    expect(ownView(all, D, 'Morning', [])).toMatchObject({ what: 'Morning', big: '', widgets: [] })
    const text = scopeText(all, mine, ownView(within(all, on.map(w => w.id)), D, 'Morning', on))
    expect(text).toContain('Morning (#lobby?own=my-morning)')
    expect(text.split('\n').filter(l => l.startsWith('- '))).toHaveLength(2)
    // A widget that is not on it says nothing there.
    const late = of(...plugs, share('gate', 'docks', 1, 2, { fault: 'failing' }))
    expect([everyView(late, null, D).say, ownView(within(late, ['b0']), D, 'Morning', on).say]).toEqual(['Docks\'s gate failing.', expect.not.stringContaining('gate')])
  })
  it('the classes step round, all of them among them', () => {
    expect(stepOf({ kind: 'now', dom: 'docks', every: true }, 1)).toMatchObject({ kind: CLASS_IDS[0], dom: 'docks' })
    expect(stepOf({ kind: CLASS_IDS[0], dom: 'docks' }, -1)).toMatchObject({ every: true, dom: 'docks' })
  })
  it('the table is a row a domain, each number the one its own page shows', () => {
    const rows = boardOf(all)
    expect(rows.filter(r => r.dom).map(r => r.dom)).toEqual(DOMAINS.map(x => x.id))
    for (const r of rows.filter(x => x.dom)) for (const c of r.cells) expect(c.total).toEqual(numberOf(all, c.kind, r.dom).total)
  })
})

// m_01M9F090HP (2026-12-09): the numbers that are there are right.
describe('the numbers agree', () => {
  it('every widget of a page is at its goal, short of it, without one, or not read: none is said twice', () => {
    const ws = of(...Array.from({ length: 30 }, (_, i) => share(`w${i}`, doms[i % 3]!, i % 3 === 0 ? (i % 2) * 4 : i % 3 === 1 ? null : undefined)))
    const say = numberOf(ws, 'health', null).total!.what
    expect([/of (\d+) at/, /, (\d+) ha/, /(\d+) not read/].reduce((n, re) => n + Number(re.exec(say)?.[1] ?? 0), 0)).toBe(ws.health.whole.length)
  })
  it('the agent reads how old the oldest number is, what was not read, and which do not count', () => {
    const ws = of(share('x', 'docks', 1), share('y', 'docks', null), share('z', 'docks', undefined)), s = { kind: 'health' as const, dom: null }
    const text = scopeText(ws, s, pageOf(ws, s, D), 0, 120_000).split('\n')
    expect(text[0]).toMatch(/the oldest read 2 min old, 1 not read: ./)
    expect(text.filter(l => l.startsWith('- ')).map(l => /not counted/.test(l))).toHaveLength(3)
    expect(text.filter(l => /, not counted\./.test(l))).toHaveLength(1)
    expect(text.some(l => /: 25%/.test(l))).toBe(true)
  })
  it('one rounding: the widget, the chip and the verdict say the same of any share, and 100 is all of it', () => {
    for (let total = 1; total <= 60; total++) for (let g = 0; g <= total; g++) {
      const ws = of(share('x', 'docks', g, total)), w = ws.health.whole[0]!, t = totalOf('health', [w])!, v = pageOf(ws, { kind: 'health', dom: null }, D)
      if (new Set([w.value, `${t.text}%`, `${v.big}%`, pct(g, total)]).size > 1 || (t.text === '100') !== (g === total)) throw new Error(`${g} of ${total}: ${w.value} ${t.text} ${v.big} ${pct(g, total)}`)
    }
  })
})

// m_01M9EZTQ4J (2026-12-09): red is for what somebody is to act on today.
describe('red', () => {
  const w = (x: Partial<Widget>): Widget => stood({ id: 'x', kind: 'health', domain: 'docks', name: 'X', value: '', unit: '', say: 'x', draw: { as: 'word' }, ...x })
  it('is for stopped, late or broken; short of a goal is amber, however far', () => {
    expect(w({ met: false, share: { good: 0, of: 9 }, tone: 'bad' }).tone).toBe('warn')
    expect(w({ met: false, fault: 'degraded' }).tone).toBe('bad')
    expect([w({ late: true }), w({ fault: 'failing' }), w({ stops: [{ text: 'a', say: 'a', seconds: 1, who: '', note: '' }] }), w({ tone: 'bad' })].map(inRed)).toEqual([true, true, true, false])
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

// Local, 2026-12-10: Health read "Worse" for one card that went from 97.07% to 97.07% of a larger whole.
describe('Health beside what it was', () => {
  const at = (good: number, of: number, wasGood?: number, wasOf?: number): Widget => ({ id: 'coverage', kind: 'health', domain: null, name: 'Coverage', value: pct(good, of), unit: '', say: 'x', met: good === of, share: { good, of }, draw: { as: 'word' }, ...(wasGood == null ? {} : { trend: trendOf('Coverage', { good, of }, { good: wasGood, of: wasOf!, since: '12-09' }) }) })
  const said = (...ws: Widget[]) => ruleOf('health').slots(ws, null, D).find(s => s.head === 'Better or worse')!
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
  it('is not measured when fewer than half keep one', () => {
    expect(said(at(14, 16, 13, 16), at(1, 2), at(1, 2))).toMatchObject({ unmeasured: true, note: 'only 1 of 3 keeps an earlier value; Coverage, 13 → 14 since 12-09' })
  })
  it('is beside the day the system kept, where the widget keeps none', () => {
    expect(ruleOf('health').slots([at(14, 16)], null, { ...D, earlier: new Map([['coverage', { good: 13, of: 16, since: '12-10' }]]) })[1]).toMatchObject({ value: 'Better', note: 'Coverage, 13 → 14 since 12-10' })
  })
})
