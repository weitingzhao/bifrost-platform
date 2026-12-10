import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CLASS_IDS } from '../blockRegistry'
import type { Scope } from '../scope'
import { saveReading, watched } from '../spoil'
import { type Kept, type Widgets, numberOf } from '../scopeWidgets'
import { ruled } from '../scopeClasses'
import { trustOf, trusted } from '../trust'
import { trustIn, trustText } from '../trustPage'
import { everyView } from '../scopeBoard'
import type { ScopeData, Widget } from '../widgets/widget'

const w = (id: string, over: Partial<Widget> = {}): Widget => ({ id, kind: 'health', domain: 'ci', name: id, value: '1', unit: '', say: 'x', met: true, share: { good: 2, of: 2 }, draw: { as: 'word' }, ...over })
const B = { id: 'a', summary: { goal: 'g', goal_by: 'ci m_1' } } as Parameters<typeof trustOf>[1]
const all = (ws: Widget[], reading: Kept['reading'] = []): Widgets => Object.fromEntries(CLASS_IDS.map(k => { const own = ws.filter(x => x.kind === k); return [k, { whole: own, parts: own, reading: k === 'now' ? reading : [], dark: [], why: null, refused: [], spare: [] }] })) as unknown as Widgets
const NOW = 100 * 60_000, D = { now: NOW } as ScopeData

describe('trust', () => {
  it('is four questions, a quarter each; what nobody asked is not a yes', () => {
    expect(trustOf(w('a'), { id: 'a' } as never, { now: NOW }, {}).score).toBe(0)
    const t = trustOf(w('a'), B, { now: NOW, readAt: new Map([['a', NOW - 5 * 60_000]]) }, { a: true })
    expect([t.score, t.answers.map(a => a.yes), t.answers[0]!.say]).toEqual([75, [true, true, null, true], '5 min ago'])
    expect(trustOf(w('a'), B, { now: NOW, readAt: new Map([['a', NOW - 31 * 60_000]]), agrees: new Map([['a', { yes: true, at: NOW, say: '' }]]) }, { a: true }).score).toBe(75)
    expect(trustOf(w('a', { dark: true }), B, { now: NOW, readAt: new Map([['a', NOW]]) }, { a: true }).answers[0]).toMatchObject({ yes: false, say: 'Not read' })
    // A goal nobody is said to have agreed to is not one.
    expect(trustOf(w('a'), { ...B, summary: { goal: 'g' } } as never, { now: NOW }, {}).answers[3]!.yes).toBeNull()
  })
  it('one that cannot go bad, or that its source gives otherwise, is wrong: none at all, shown, and out of its class', () => {
    for (const t of [trustOf(w('a'), B, { now: NOW, readAt: new Map([['a', NOW]]) }, { a: false }), trustOf(w('a'), B, { now: NOW, agrees: new Map([['a', { yes: false, at: NOW, say: '1 here, 2 at its source' }]]) }, { a: true })]) expect([t.wrong, t.score]).toEqual([true, 0])
    const bad = trusted(ruled(w('a'), { summary: { goal: 'g' } } as never), trustOf(w('a'), B, { now: NOW }, { a: false }))
    const n = numberOf(all([bad, w('b', { met: false, share: { good: 1, of: 2 } })]), 'health', null)
    expect([n.ws.length, n.total?.text]).toEqual([2, '50'])
  })
  it('of a page is the mean of what is in view, rounded down, and follows what is chosen', () => {
    const at = (score: number) => ({ answers: [], score, wrong: false })
    const ws = all([w('a', { trust: at(50) }), w('b', { trust: at(25), domain: 'map' }), w('c', { trust: at(25), domain: 'map' })])
    const s = (over: Partial<Scope>) => trustIn(ws, { kind: 'health', dom: null, ...over } as Scope)
    expect(s({})).toMatchObject({ score: 33, n: 3, whole: 0, wrong: 0 })
    expect([s({ dom: 'ci' })?.score, s({ dom: 'map' })?.n, s({ only: ['a', 'b'] })?.score, s({ kind: 'debt' })]).toEqual([50, 2, 37, null])
  })
  it('a page whose own sums do not agree has none', () => {
    const ws = all([w('a')]); ws.debt = { ...ws.debt, whole: [w('d', { kind: 'debt', count: { n: 3 } })], parts: [w('d', { kind: 'debt', count: { n: 2 } })] }
    expect(trustText(trustIn(ws, { kind: 'health', dom: null })!)).toBe('Wrong')
  })
  it('is out of the layout\'s flow: nothing moves for it', () => {
    const css = readFileSync(new URL('../trust.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.tr-card \{ position: absolute; top: 1px; right: 12px; \}/)
    expect(css).toMatch(/max-width: 760px\) \{ \.tb \.tr-top \{ position: absolute;/)
    expect(css).toMatch(/\.tr-pop \{ position: fixed;/)
  })
})

describe('a class still being read does not look whole', () => {
  const stop = { kind: 'now', met: undefined, share: undefined, stops: [] } as Partial<Widget>
  it('says how many are to come, and nothing of all of it', () => {
    const ws = all([w('a', stop)], [{ id: 'x', home: 'ci', split: false }])
    expect(numberOf(ws, 'now', null)).toMatchObject({ reading: 1, left: '1 still being read', total: { what: 'stopped, 1 still being read' } })
    const v = everyView(ws, null, { ...D, people: new Map(), rounds: new Map(), titles: new Map(), cards: new Map(), dark: new Map() } as ScopeData)
    expect([v.partial, v.what, v.say]).toEqual([true, 'All domains, all five classes, 1 still being read', 'Nothing that was read is in the red.'])
  })
})

describe('a reading that is saved', () => {
  it('keeps the fields a widget asked for, and nothing of an account nor anybody\'s words', () => {
    const used = new Set<string>(), body = { slots: [{ connected: true, note: 'somebody said this', size: 3 }], account_snapshot: { cash: 1 }, other: 1 }
    const b = watched(body, used); void b.slots[0]!.connected; void b.slots.map(x => x.note); void b.account_snapshot.cash
    expect(saveReading(body, used)).toEqual({ slots: [{ connected: true, note: 'Words' }] })
  })
})
