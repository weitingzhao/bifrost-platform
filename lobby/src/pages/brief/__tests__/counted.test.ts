import { describe, expect, it } from 'vitest'
import type { CardSummary } from '../cards/cardTypes'
import { openOf } from '../busProblemsBlock'
import { UI_BLOCKS } from '../blockRegistry'
import { type HandedTask, stuckTask, taskStop } from '../handedOut'
import { WIDGET_BLOCKS } from '../plugged'
import { type Reach, owedOf } from '../reachBlock'
import { cardWidget } from '../widgets/card'
import desk from '../widgets/audit-desk.widget'
import homes from '../widgets/compute-homes.widget'
import type { OneModule, ScopeData, Widget } from '../widgets/widget'

/*
 * sdk-audit m_01M9JB623K, its row9.md (2026-12-11): 35 of PROD's 71 widgets were not counted, and most said only that
 * they have no goal. Each now says what it adds up to its class, or in a sentence why nothing of it does.
 */
const NOW = Date.parse('2026-12-11T12:00:00Z')
const card = (rest: Partial<CardSummary>): CardSummary => ({ id: 'mail-asks', name: 'A card', scope: '', at: '2026-12-11T12:00:00Z', href: '', source: 'system', size: 'm', exceptions: [], chart: null, main: { value: '7', unit: 'of something' }, say: 'what it says.', state: 'watch', ...rest }) as unknown as CardSummary
const data = (cards: CardSummary[], more: object = {}) => ({ now: NOW, cards: new Map(cards.map(c => [c.id, c])), dark: new Map(), people: new Map(), rounds: new Map(), titles: new Map(), ...more }) as unknown as ScopeData
const make = (m: unknown, d: ScopeData, c: CardSummary) => (m as OneModule).make(d, c) as Widget
const stop = (text: string, seconds: number) => ({ text, seconds, who: 'Ann', say: `${text} has waited`, note: '' })

describe('what a card adds up to its class', () => {
  it('Now: what has stopped leads, the longest first; none stopped is counted as none, and the card keeps its number', () => {
    const w = cardWidget(card({ counted: { stops: [stop('b', 60), stop('a', 120)], called: 'past due' } }), 'now')
    expect(w).toMatchObject({ value: '2', unit: 'past due', tone: 'bad', say: 'A has waited.' })
    expect([w.stops!.map(s => s.text), 'count' in w]).toEqual([['a', 'b'], false])
    const none = cardWidget(card({ counted: { stops: [], called: 'past due' } }), 'now')
    expect(none).toMatchObject({ value: '7', stops: [] })
    expect([none.tone, 'count' in none]).toEqual([undefined, false])
  })
  it('Debt: how many are owed; Build and History: so many of so many, and not the share its card draws', () => {
    expect(cardWidget(card({ counted: { n: 3, called: 'owed' } }), 'debt')).toMatchObject({ count: { n: 3 }, value: '3', unit: 'owed' })
    expect(cardWidget(card({ gauge: { good: 1, of: 2, what: 'x', was: null }, counted: { n: 72, of: 78, called: 'orders' } }), 'build')).toMatchObject({ count: { n: 72, of: 78 }, value: '72', unit: 'of 78 orders', share: { good: 72, of: 78 } })
  })
  it('one that does not say, or was not read, is not counted', () => {
    expect(cardWidget(card({}), 'now').count).toBeNull()
    expect(cardWidget(card({ state: 'unmeasured', say: 'read failed: HTTP 502', counted: { n: 0, called: 'owed' } }), 'debt')).toMatchObject({ dark: true, count: null })
  })
})

describe('every block of Health', () => {
  it('has a goal, says who set it or why it has none, or is made by a module that says', () => {
    const silent = UI_BLOCKS.filter(b => b.class === 'health' && WIDGET_BLOCKS.some(w => w.id === b.id) && !b.summary?.goal && !b.not_counted).map(b => b.id)
    expect(silent).toEqual([])
  })
})

describe('a task letter that does not move', () => {
  const t = (more: Partial<HandedTask>) => ({ task_id: 'm', from: 'a', to: 'b', summary: 'mend it', at: '2026-12-11T06:00:00Z', state: 'claimed', overdue: false, ...more }) as HandedTask
  it('is past its date, unread too long, or its taker is silent by the stall watch', () => {
    expect([t({}), t({ overdue: true }), t({ late: true }), t({ stall: { stalled: true } }), t({ stall: { stalled: false } })].map(stuckTask)).toEqual([false, true, true, true, false])
    expect(taskStop(t({ overdue: true, need_by: '2026-12-11T10:00:00Z' }), 'Ann', NOW)).toMatchObject({ seconds: 7200, note: 'past its date' })
    expect(taskStop(t({ stall: { stalled: true, quiet_minutes: 30 } }), 'Ann', NOW)).toMatchObject({ seconds: 1800, note: 'no sign of life' })
  })
})

describe('what waits on the audit', () => {
  const own = card({ id: 'audit-desk', counted: { stops: [], called: 'past due' } })
  const lines = { lines: { ok: true, data: { lines: [{ id: '6-compute', acceptance: { verify_overdue_ids: ['6-compute/I46'], delivered_at: { '6-compute/I46': '2026-12-10T12:00:00Z' } } }] } } }
  it('a check past its date has stopped, though nobody sent the audit a task', () => {
    expect(make(desk, data([own], lines), own).stops).toMatchObject([{ text: '6-compute/I46', seconds: 86_400, who: 'Audit' }])
  })
  it('without the ledger it is not read, and not none', () => {
    expect(make(desk, data([own], { lines: { ok: false, reason: 'ledger: HTTP 502' } }), own)).toBe('ledger: HTTP 502')
  })
})

describe('whether every node that is on has a home', () => {
  const own = (homeless: string[]) => card({ id: 'compute-homes', main: { value: '0', unit: 'CI guests on the database homes now' }, names: { homed: ['a', 'b', 'c'], homeless } }), alerts = card({ id: 'telemetry-alerts', names: { standby: ['gpu-server'] } })
  it('one on standby is not asked for a home; one that is on and has none is short of the goal', () => {
    const ok = own(['gpu-server']), bad = own(['gpu-server', 'd'])
    expect(make(homes, data([ok, alerts]), ok)).toMatchObject({ met: true, share: { good: 3, of: 3 } })
    expect(make(homes, data([bad, alerts]), bad)).toMatchObject({ met: false, share: { good: 3, of: 4 }, say: expect.stringContaining('d is on and has no home') })
  })
  it('waits for the alerts that say which are on standby', () => {
    expect(make(homes, data([own([])]), own([]))).toBeUndefined()
  })
})

// PROD's 190 letters not closed were 85 problems: one that keeps firing is one thing that has stopped.
describe('a problem raised many times', () => {
  const c = (subject: string, letter_at: string, closed: boolean) => ({ kind: 'alert', subject, letter_at, closed }) as Parameters<typeof openOf>[0][number]
  it('is open once, since the oldest letter that is not closed; its newest letter closed, it is not', () => {
    const all = [c('a', '2026-12-09T00:00:00Z', false), c('a', '2026-12-11T00:00:00Z', false), c('b', '2026-12-09T00:00:00Z', false), c('b', '2026-12-10T00:00:00Z', true)]
    expect(openOf(all).map(x => [x.subject, x.letter_at])).toEqual([['a', '2026-12-09T00:00:00Z']])
  })
})

describe('what landed and is not where it goes', () => {
  const at = (...behind: (number | null)[]) => ({ ok: true as const, data: { repo: 'r', places: behind.map(b => ({ deliverable: 'd', commit: 'c', behind: b })) } })
  it('is what the furthest behind place of each repository lacks; one not read adds none', () => {
    expect(owedOf({ released: { running: [] }, unreleased: { a: at(2, 5, null), b: at(0), c: { ok: false, reason: 'HTTP 502' } } } as Reach)).toEqual({ n: 5, atLeast: false })
  })
})
