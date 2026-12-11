import { describe, expect, it } from 'vitest'
import type { CardSummary } from '../cards/cardTypes'
import { SPARE_BLOCKS, WIDGET_BLOCKS, homeOf } from '../plugged'
import branches from '../widgets/ci-branches.widget'
import issues from '../widgets/ci-issues.widget'
import now from '../widgets/ci-now.widget'
import rhythm from '../widgets/ci-rhythm.widget'
import type { OneModule, ScopeData, Widget } from '../widgets/widget'

// Work: LANE-CIBRIEF-GOAL. The CI/CD page's own widgets.
const card = (id: string, rest: Partial<CardSummary>): CardSummary => ({ id, name: id, scope: '', at: '2026-12-10T00:00:00Z', href: '', source: 'system', size: 'm', exceptions: [], chart: null, main: { value: '1', unit: '' }, say: 'said', state: 'clear', ...rest }) as CardSummary
const data = (cards: CardSummary[] = [], dark: [string, string][] = []) => ({ now: 0, cards: new Map(cards.map(c => [c.id, c])), dark: new Map(dark), people: new Map(), rounds: new Map(), titles: new Map() }) as unknown as ScopeData
const make = (m: unknown, c: CardSummary | undefined, d = data()) => (m as OneModule).make(d, c) as Widget
const track = (runs: object[]) => ({ face: { kind: 'stations', at: '', stations: ['Queue', 'CI', 'main', 'STG', 'PROD'], runs } as never })
const stopped = { id: 'r', text: 'research', station: 3, seconds: 5 * 86_400, state: 'stopped' }, yours = { id: 't', text: 'Trade, not released', station: 3, seconds: 13 * 86_400, state: 'waiting' }

describe('the CI/CD page', () => {
  it('counts four blocks of its own line', () => {
    expect(WIDGET_BLOCKS.filter(b => homeOf(b) === 'ci').map(b => b.id).sort()).toEqual(['ci-branches', 'ci-issues', 'ci-now', 'ci-rhythm'])
  })
  it('keeps the ones off the page findable', () => {
    const spare = SPARE_BLOCKS.map(b => b.id)
    for (const id of ['ci-stuck', 'ci-merges', 'ci-needs-owner', 'ci-highlights', 'ci-runs', 'ci-duration', 'ci-queue', 'ci-failures', 'ci-conclusion', 'release-history', 'full-ci-daily', 'stg-smoke']) expect(spare).toContain(id)
  })
})

describe('On the way to PROD', () => {
  const going = card('ci-now', track([{ id: 'a', text: 'platform', station: 1, seconds: 60, state: 'moving' }]))
  it('draws what moves and what is stopped on one track, and counts the stopped alone', () => {
    const w = make(now, going, data([card('ci-stuck', track([stopped, yours]))]))
    expect(w.stops!.map(s => s.text)).toEqual(['research'])
    expect(w.draw.as === 'track' && w.draw.runs).toHaveLength(3)
  })
  it('counts none stopped as none, and says how many move', () => {
    const w = make(now, going, data([card('ci-stuck', track([yours]))]))
    expect([w.stops, w.value, w.unit]).toEqual([[], '1', 'under way'])
  })
  it('never reads an unread half as nothing stopped', () => {
    expect(make(now, going)).toBeUndefined()
    expect(make(now, going, data([], [['ci-stuck', 'no answer']]))).toBe('no answer')
    expect(make(now, going, data([card('ci-stuck', { state: 'unmeasured', say: 'not read' })]))).toBe('not read')
  })
})

// Letter m_01M9EY1FWRXXHYQE7XSVHF96ZP: failed reads stood as "0 stopped, nothing queued".
describe('On the way to PROD, partly read', () => {
  it('names what was not read and does not count none stopped', () => {
    const w = make(now, card('ci-now', track([])), data([card('ci-stuck', { ...track([yours]), state: 'watch', notMeasured: ['trade-api on trade-stg: HTTP 502'] })]))
    expect(w).toMatchObject({ count: null, tone: 'warn' })
    expect(w.stops).toBeUndefined()
    expect(w.say).toContain('1 not read: trade-api on trade-stg')
    expect(JSON.stringify(w)).not.toMatch(/[Nn]othing is queued/)
  })
  // Task m_01M9K2RJ2A5RJQ8555HTXA9D27: a reader went to other reads for which repository, and how far behind.
  it('names each stop\'s repositories and how far behind they are', () => {
    const face = track([{ ...stopped, id: 'stuck-research-prod' }, { ...stopped, id: 'stuck-trade-stg', text: 'Trade', seconds: 9 * 86_400 }])
    const w = make(now, card('ci-now', track([])), data([card('ci-stuck', { ...face, notMeasured: ['x'], names: { 'stuck-research-prod': ['research 3'], 'stuck-trade-stg': ['trade-core 5', 'trade-api 3'] } })]))
    expect(w.say).toBe('Stuck: Trade 9 days before STG, research 5 days before PROD. x not read. Commits behind main: trade-core 5, trade-api 3, research 3.')
    expect(w.stops!.map(s => [s.say, s.note])).toEqual([['Trade has been stuck before STG for 9 days', 'stuck before STG'], ['research has been stuck before PROD for 5 days', 'stuck before PROD']])
    expect(w.rows!.map(r => `${r.text} · ${r.aside}`)).toEqual(['trade-core 5 behind · Trade before STG', 'trade-api 3 behind · Trade before STG', 'research 3 behind · research before PROD', 'x · not read'])
  })
  it('keeps the stops it read', () => {
    const w = make(now, card('ci-now', track([])), data([card('ci-stuck', { ...track([stopped]), notMeasured: ['x'] })]))
    expect(w.stops).toHaveLength(1)
    expect(w.say).toContain('x not read')
  })
})

describe('the goals', () => {
  const gauge = (good: number, of: number) => ({ gauge: { good, of, what: '', was: null } })
  it('CI pipelines is met by the pipelines alone, whatever its steps did', () => {
    expect(make(issues, card('ci-issues', { ...gauge(5, 5), state: 'watch' }))).toMatchObject({ met: true, value: '100%' })
    expect(make(issues, card('ci-issues', { ...gauge(3, 5), state: 'watch' }))).toMatchObject({ met: false, unit: '3 of 5' })
    expect(make(issues, card('ci-issues', { state: 'unmeasured' })).met).toBeNull()
    expect(make(issues, card('ci-issues', { state: 'watch' }))).toMatchObject({ met: undefined, unit: 'no target set' })
    const rows = [{ id: 'a', name: 'a', normal: null, points: [], value: '98%', out: false }]
    expect(make(issues, card('ci-issues', { ...gauge(0, 1), face: { kind: 'vitals', rows } as never })).say).toContain('1 more has no target')
  })
  it('a day with too few releases is said and is not in time', () => {
    const face = { face: { kind: 'vitals', rows: [{ id: 'main-to-prod', value: '12m', points: [{ label: 'Dec 1', value: 700 }, { label: 'Dec 2', value: null }] }] } as never }
    const w = make(rhythm, card('ci-rhythm', { ...gauge(1, 2), ...face }))
    expect(w).toMatchObject({ met: false, unit: '1 of 2 days in time' })
    expect(w.say).toContain('1 day had too few')
const full = card('ci-rhythm', { ...gauge(1, 2), ...face, say: '341 platform releases to PROD in 7 days; STG 397; more' })
    expect(make(rhythm, full).say).toBe('341 platform releases to PROD in 7 days, median 12m from main. 1 day had too few to say.')
    // Letter m_01M9K57HYXC5DDK2BAF8RQVBPT: 100% with Trade stuck read as everything fast.
    expect(make(rhythm, full, data([card('ci-stuck', track([stopped, { ...stopped, id: 't', text: 'Trade' }, yours]))])).say).toBe('341 platform releases; research and Trade stuck, not counted. To PROD in 7 days, median 12m from main. 1 day had too few to say.')
    expect(make(rhythm, card('ci-rhythm', face)).met).toBeNull()
  })
  it('Old branches counts branches and says how far back it sees', () => {
    const w = make(branches, card('ci-branches', { ...gauge(1, 2), state: 'watch', scope: '15 days read', face: { kind: 'ageing', what: 'Branch', rows: [{ id: 'x', text: 'platform · a', seconds: 1, age: '9 d' }] } as never }))
    expect([w.count, w.say.includes('15 days read')]).toEqual([{ n: 1 }, true])
    expect(make(branches, card('ci-branches', gauge(2, 2))).count).toEqual({ n: 0 })
    expect(make(branches, card('ci-branches', { state: 'unmeasured', say: 'lineage not read' }))).toBe('lineage not read')
  })
})
