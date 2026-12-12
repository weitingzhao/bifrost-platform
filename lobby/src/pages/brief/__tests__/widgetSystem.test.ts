import { beforeAll, describe, expect, it } from 'vitest'
import { type Change, HOST, type Read, scopeOf } from 'bifrost-sdk/agents'
import { scopeTextFromPlatform } from '../agentText'
import type { Evaluation } from '../briefCells'
import { compare } from '../check/sourceCheck'
import { answerIn, readingsIn } from '../systemReadings'
import { CHANGES_PATH, shownBy, standWith } from '../widgetChanges'
import { widgetSystem } from '../widgetSystem'

// m_01M9GN494P (2026-12-10): an agent puts a widget on this Console by a call, and takes it off, with no release.
const of = (name: string, unit: string, labels: Record<string, string>, value: number | null, more = {}) => ({ name, unit, labels, value, owner_domain: 'station', definition: { rule: `how ${name} is counted` }, ...more })
const READOUT: Evaluation = {
  window: { from: '2026-12-03T06:00:00Z', to: '2026-12-10T06:00:00Z', days: 7 },
  readings: [of('guard_blocks', 'count', {}, 53), of('pass_ratio', 'ratio', { pipeline: 'all' }, 0.951), of('pass_ratio', 'ratio', { pipeline: 'infra' }, 0.9, { met: false }), of('pass_ratio', 'ratio', { pipeline: 'engine' }, 1), of('last_called', 'unix_seconds', { tool: 'a' }, 1_796_000_000), of('nobody_measures', 'days', {}, null, { note: 'nobody keeps it' })],
}
const FORM = { id: 'guard-blocks-week', name: 'Writes the guard refused', class: 'history', domain: 'station', ask: ['how many writes did the guard refuse this week'], answers: 'How many writes the guard refused in seven days', reading: 'guard_blocks', tools: ['get_wall_blocks'] }
const rig = () => {
  const changes: Change[] = []
  const get = async (path: string) => { if (path === CHANGES_PATH) return { changes: structuredClone(changes) }; if (path.startsWith('/api/v1/readings/evaluation')) return structuredClone(READOUT); throw new Error('HTTP 503') }
  return { changes, get, system: widgetSystem(get, { all: async () => structuredClone(changes), add: async c => { changes.push(c) } }, { calls: 'platform' }) }
}
beforeAll(() => { standWith([]) })

// 2026-12-11: a page of widgets was told as `get_brief w=ci.health`, which get_brief refuses.
it('a page is told by the call get_brief takes for one', async () => {
  const read = Object.fromEntries((await rig().system.list()).map(w => [w.id, w.read]))
  expect([read['ci.health'], read.debt, read['needs-owner']]).toEqual(['get_brief lead=health at=ci', 'get_brief lead=debt', 'get_brief w=needs-owner'])
})

describe('a widget put on this Console by a call', () => {
  it('is in what get_brief says, with what acts on it, and gone when it is undone', async () => {
    const { get, system } = rig(), brief = () => scopeTextFromPlatform('#brief?w=guard-blocks-week', get, [])
    expect(await brief()).toBe('No widget is called guard-blocks-week.')
    const passed = await system.try!({ change: 'put in', widget: FORM }), id = /make_widget_change try=(t\w+)/.exec(passed)?.[1]
    expect(passed).toMatch(/^Passed/)
    expect(await system.do!({ try: id!, words: 'as asked', by: 'thread:x' })).toMatch(/^Change 1 is made: .*get_brief w=guard-blocks-week/)
    expect(await brief()).toMatch(/Writes the guard refused[^\n]*53[\s\S]*To act on it: get_wall_blocks\./)
    expect(await system.connect!()).toContain('put in guard-blocks-week, by x.')
    await system.undo!({ change: 1, by: '' })
    expect(await brief()).toBe('No widget is called guard-blocks-week.')
  })
  // 2026-12-10: put in again after it was undone, it was "not called" that: the engine was still thought to stand on it.
  it('is there the second time as the first', async () => {
    const { changes, get, system } = rig(), brief = () => scopeTextFromPlatform('#brief?w=guard-blocks-week', get, [])
    const put = async () => { const id = /make_widget_change try=(t\w+)/.exec(await system.try!({ change: 'put in', widget: FORM }))?.[1]; await system.do!({ try: id!, words: 'as asked', by: 'thread:x' }) }
    await put()
    expect(await brief()).toContain('53')
    await system.undo!({ change: 1, by: '' })
    await put()
    expect(changes).toHaveLength(3)
    // While one call reads, another stands the engine on a try of its own.
    const [said] = await Promise.all([brief(), system.try!({ change: 'take out', widget: 'guard-blocks-week' })])
    expect(said).toContain('53')
    expect(await brief()).toContain('53')
  })
  // sdk-audit m_01M9KRBP5S: a system put in is its own page (sys=), never a domain of this one's.
  it('opens a system put in at its own page, by its id, and says so of one nobody put in (sdk-audit m_01M9J4H5D3, 1)', () => {
    const gitea = { source: 'openapi', id: 'gitea', system: 'gitea', keeper: 'git-keeper', name: 'Gitea', at: 'http://gitea.test/swagger.v1.json' } as never
    const put = [{ n: 1, by: 'thread:local_a', id: 'gitea', after: gitea } as unknown as Change]
    standWith(put, null)
    expect(scopeOf('#brief?at=gitea')).toMatchObject({ dom: null })
    expect(HOST.systems?.map(s => s.id)).toEqual(['gitea'])
    standWith(put, 'gitea')
    expect(scopeOf('#brief?at=gitea&sys=gitea')).toMatchObject({ dom: 'gitea', every: true })
    expect(scopeOf('#brief?at=gitea&sys=gitea&side=sources')).toMatchObject({ dom: 'gitea' })
    standWith([], null)
    expect(scopeOf('#brief?at=gitea')).toMatchObject({ dom: null })
    expect(HOST.systems).toEqual([])
  })
  it('does not take the place of one in code, however it came to have its id', () => {
    const form = { ...FORM, id: 'needs-owner' } as never
    standWith([{ n: 1, by: 'thread:local_a', id: 'needs-owner', after: form } as unknown as Change])
    standWith([])
    expect(shownBy([form], undefined).size).toBe(0)
  })
})

describe('what this platform can be asked', () => {
  // m_01M9GS6Z6C (2026-12-10): the goal is a standard's, or there is none; and it is asked for in Chinese.
  it('has the goal a line’s standard sets it, and none that no standard does', async () => {
    const set = { standard: '3-4-verify-release-ci/S1', better: 'lower', target: 1200, met: true }
    const e: Evaluation = { ...READOUT, readings: [of('main_to_prod_p50_seconds', 'seconds', {}, 732, set), of('some_ratio', 'ratio', { line: 'a' }, 0.5, { ...set, better: 'higher', target: 0.95, met: false }), of('some_ratio', 'ratio', { line: 'b' }, 0.9)] }
    expect(answerIn('main_to_prod_p50_seconds', e)).toMatchObject({ goal: { by: '3-4-verify-release-ci/S1', better: 'lower', to: 1200 } })
    expect(answerIn('some_ratio', e)).toMatchObject({ goal: { by: '3-4-verify-release-ci/S1' }, rows: [{ text: 'b' }, { text: 'a', bad: true }] })
    expect(answerIn('guard_blocks', READOUT)).not.toHaveProperty('goal')
    expect((answerIn('pass_ratio.rows', READOUT) as { rows: object[] }).rows[0]).not.toHaveProperty('bad')
    expect(await rig().system.find!('闸门拦了多少次')).toMatch(/`guard_blocks` What the guard refused/)
  })
  it('is every number of its readout: whole, in its parts, or the times of them', () => {
    expect(readingsIn(READOUT).map(r => [r.id, r.form, r.domain])).toEqual([['guard_blocks', 'number', 'station'], ['pass_ratio', 'number', 'station'], ['pass_ratio.rows', 'rows', 'station'], ['last_called', 'events', 'station'], ['nobody_measures', 'number', 'station']])
    expect(answerIn('pass_ratio', READOUT)).toMatchObject({ form: 'number', value: 95.1, unit: '%' })
    expect(answerIn('pass_ratio.rows', READOUT)).toMatchObject({ rows: [{ text: 'engine', aside: '100%' }, { text: 'infra', aside: '90%', bad: true }] })
    expect(answerIn('last_called', READOUT)).toMatchObject({ events: [{ text: 'a', at: new Date(1_796_000_000_000).toISOString() }] })
  })
  // Row 10 (sdk-audit m_01M9JXNK0B): a number's words are its domain's, written where it is counted.
  it('says what its domain says it is, and is sorted as its domain sorts it', () => {
    const r = of('guard_blocks', 'count', {}, 53), [one] = readingsIn({ ...READOUT, readings: [{ ...r, definition: { ...r.definition, means: 'Writes the guard refused', category: 'Guards' } }] })
    expect(one).toMatchObject({ means: 'Writes the guard refused', category: 'Guards', domain: 'station', about: expect.stringContaining('how guard_blocks is counted') })
    expect(one).not.toHaveProperty('proposed')
  })
  it('says why where it does not answer, and never 0', () => {
    expect(() => answerIn('nobody_measures', READOUT)).toThrow('nobody keeps it')
    const none = shownBy([FORM as never], { ok: false, reason: 'HTTP 503' }).get('guard_blocks') as Read
    expect(none).toEqual({ ok: false, why: 'HTTP 503' })
  })
})

// m_01M9GQJQJY (2026-12-10): two numbers, and the source said one of them.
it('a number its source did not say is not called right by the other', () => {
  const way = { reads: [], pairs: (_b: unknown, line: string) => [{ what: 'online', said: /^(\d+)/.exec(line)?.[1] ?? null, source: null }, { what: 'in all', said: /of (\d+)/.exec(line)?.[1] ?? null, source: '6' }] }
  expect(compare('5 of 6', way as never, [], 0)).toEqual({ agrees: null, say: 'online: its source did not say' })
})
