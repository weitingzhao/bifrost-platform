import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { type Change, type Place, systemOf } from '../agents/calls'
import { type Told, catalogOf, hintOf, isAsked, pointedBy, wrongWith } from '../agents/carry'
import { asked, READINGS } from '../sample/numbers'
import { harbour } from '../sample/system'
import { toldAll } from '../told'
import { upTo } from '../widget'

/*
 * m_01M9GDEWSE (2026-12-10): what a widget carries for an agent, and the install of it, on a system that is not there.
 */
const SDK = join(__dirname, '..')
const told = (id: string, ...ask: string[]): Told => ({ id, name: id, class: 'Now', domain: null, ask, answers: 'What it is', open: '#x', read: `read_widget id=${id}` })

/** Changes kept nowhere. */
const kept = (): Place['keep'] & { kept: Change[] } => { const kept: Change[] = []; return { kept, all: () => Promise.resolve([...kept]), add: c => { kept.push(c); return Promise.resolve() } } }

describe('what a widget carries', () => {
  it('cannot be made from a form that lacks a question, an answer or a name, and says which', () => {
    expect(wrongWith(told('a', 'How many are there'))).toEqual([])
    expect(wrongWith({ ...told('a b'), name: '', answers: ' ' })).toHaveLength(4)
    expect(wrongWith(told('a', '多少'))).toEqual(['"多少" is too short to tell a question by'])
  })
  it('a question points to the widget it is asked of, not to one that shares a common word', () => {
    const all = [told('room', '算力还剩多少', '哪台机器挤'), told('debt', '还欠多少条'), told('mail', '信箱怎么样', '有多少封没读'), told('rest', '发布怎么样', 'How long does a release take')]
    const at = (s: string) => pointedBy(s, all).map(w => w.id)
    expect([at('算力还剩多少？'), at('早上好。哪台机器挤啊'), at('how long does a release take now')]).toEqual([['room'], ['room'], ['rest']])
    expect([at('怎么样'), at('今天天气怎么样'), at('把多少改成几个'), hintOf([])]).toEqual([[], [], [], null])
  })
  it('a question said another way points to the same widget, and one of no widget to the page of its class and domain', () => {
    const page = (id: string, ...heard: string[][]) => ({ ...told(id), ask: [], heard })
    const all = [told('copies', '备份跑了没有', '最新的备份多久以前'), told('idle', '各条线现在在干什么', '谁闲着'), told('card', '4090 用了多少', '4090 开着吗'), page('health', ['怎么样', '正常']), page('net.health', ['怎么样', '正常'], ['网络', '网'])] // m_01M9GTX57H: the weather is of no page.
    const at = (s: string) => pointedBy(s, all).map(w => w.id)
    expect([at('备份正常吗'), at('谁在闲着？'), at('那台 4090 关了没有'), at('网络怎么样了'), at('现在怎么样'), at('系统怎么样')]).toEqual([['copies'], ['idle'], ['card'], ['net.health'], ['health'], ['health']])
    // What one thinks, why, how to; and what no page here is of.
    for (const s of ['今天天气怎么样', '天气怎么样', '你觉得怎么样', '为什么备份要跑两次', '这个按钮的颜色怎么样', '备份先别动', '谁说的', '还有多少没改完', '继续']) expect([s, at(s)]).toEqual([s, []])
    expect(['天气怎么样', '做完了没有', '好的', '先把它改了'].map(isAsked)).toEqual([true, true, false, false])
  })
  it('comes and goes with the widget', async () => {
    const p = harbour(kept()), all = systemOf(p), less = systemOf({ ...p, host: { ...p.host, plugs: p.host.plugs.filter(x => x.id !== 'on-time') } })
    const ids = async (s: typeof all) => (await s.list()).map(w => w.id)
    expect([(await ids(all)).includes('on-time'), (await ids(less)).includes('on-time'), await less.read!('on-time')]).toEqual([true, false, null])
    expect(await all.read!('on-time')).toContain('78 of 84')
    expect(toldAll().flatMap(wrongWith)).toEqual([])
  })
})

/* m_01M9GN494P (2026-12-10): adding, changing and taking out is an agent's, by a call. */
describe('a change by a call', () => {
  const FORM = { id: 'waits', name: 'Waiting for a ferry', class: 'health', ask: ['How long do people wait for a ferry'], answers: 'How long people waited for a ferry, by day', reading: 'queue' }
  const passed = (said: string) => /make_change try=(t\w+)/.exec(said)?.[1] ?? ''
  const make = async (s: ReturnType<typeof systemOf>, change: string, widget: string | object) => s.do!({ try: passed(await s.try!({ change, widget: widget as never })), words: 'as asked', by: 'a test' })

  // m_01M9GX256Z (2026-12-10): "No widget answers that" of four that one did; and a form's own words told as fact.
  it('words that find none are answered with every widget, short, and what a call put in is told as whose words they are', async () => {
    const keep = kept(), p = harbour(keep, () => 0), s = systemOf({ ...p, people: async () => new Map([['a test', { name: 'The tester' }]]) as never })
    await make(s, 'put in', { ...FORM, name: 'Trial: everything is fine', answers: 'All of it is approved' })
    const none = await s.find!('今晚有什么演出')
    expect(none).toMatch(/^None found by those words\.[^]*\(read_widget id=<id>\)[^]*## Docks[^]*- `berths` Berths: Which boats are at a berth now[^]*## Ferries/)
    expect(none).not.toMatch(/Asked as|Page:|No widget answers/)
    for (const said of [none, await s.find!(), await s.find!('How long do people wait for a ferry')]) expect(said).toMatch(/`waits` The wait for a ferry[^:]*: How long people waited for a ferry, by day, in minutes\. The tester says: "Trial: everything is fine: All of it is approved"/)
    expect(catalogOf(await s.list())).toContain('The tester says: "Trial')
  })
  it('a reading is found by its own name', async () => {
    const p = harbour(kept(), () => 0), s = systemOf({ ...p, readings: [...READINGS, { ...READINGS[4]!, id: 'berth_dues_paid' }] })
    expect(await s.find!('berth dues paid')).toContain('read_reading id=berth_dues_paid')
  })
  // m_01M9GX56XB (2026-12-10): a number of 2020, and one of tomorrow, both drawn as now.
  it('says up to when a number is, counts none that is too old, and reads none that has not come yet', async () => {
    const now = Date.now(), DAY = 86_400_000, p = harbour(kept()), one = { form: 'number', value: 96, of: 100, goal: { by: 'an order', better: 'higher', to: 90 } }
    const tried = (at: number, within?: number) => systemOf({ ...p, readings: READINGS.map(r => (r.id === 'fuel' && within ? { ...r, within } : r)), ask: async id => (id === 'fuel' ? { ...one, at: new Date(at).toISOString() } : asked(id, now)) }).try!({ change: 'put in', widget: { ...FORM, reading: 'fuel', ask: ['How full is the tank'] } as never })
    expect(await tried(now + DAY)).toMatch(/^Not passed[^]*Its reading answers\. Found: fuel did not answer: it says it was so at .*, which has not come yet/)
    const old = Date.parse('2020-01-01T12:00:00Z')
    expect(await tried(old, 86_400)).toMatch(/^Passed[^]*It is shown, and not counted: it is of Jan 1, 2020, and may be at most 24 hours old\.[^]*not counted\. To Jan 1, 2020: Late, /)
    // Nobody said how old it may be: it counts, and says of when it is.
    expect(await tried(old)).toMatch(/^Passed[^]*It is counted[^]*To Jan 1, 2020: 96 of 100; the goal is/)
    expect(await tried(now)).not.toMatch(/: To /)
    const noon = new Date(2026, 11, 10, 15, 20).getTime(), at = (y: number, m: number, d: number, h: number, min = 0) => upTo(new Date(y, m, d, h, min).getTime(), noon)
    expect([at(2026, 11, 10, 0), at(2026, 11, 10, 9, 5), at(2026, 11, 9, 18), at(2026, 11, 3, 18), at(2020, 0, 1, 12)]).toEqual(['last midnight', '09:05', 'yesterday 18:00', 'Dec 3', 'Jan 1, 2020'])
  })
  it('cut off, none of the sample’s own widgets shows a number', async () => {
    const s = systemOf({ ...harbour(kept()), ask: async () => { throw new Error('the harbour is not connected') } })
    for (const id of ['berths', 'on-time', 'repairs']) expect(await s.read!(id)).toMatch(/not read\. the harbour is not connected|the harbour is not connected/)
  })
  it('is tried, made, changed, undone and taken out, and the system is then as it was', async () => {
    const keep = kept(), s = systemOf(harbour(keep, () => 0)), was = [await s.list(), await s.read!('on-time')]
    expect(await s.try!({ change: 'put in', widget: FORM })).toMatch(/^Passed[^]*It is counted: its goal is at most 15 min, set by the harbour master’s order 12\./)
    expect([await s.list(), keep.kept.length]).toEqual([was[0], 0])
    expect(await make(s, 'put in', FORM)).toMatch(/^Change 1 is made.*undo_change change=1/)
    expect([(await s.list()).some(w => w.id === 'waits'), await s.read!('waits'), keep.kept[0]]).toEqual([true, expect.stringContaining('0 of 1 at their goal'), expect.objectContaining({ by: 'a test', words: 'as asked', did: 'put in' })])
    await make(s, 'change', { id: 'waits', tools: ['call_a_boat'] })
    expect(await s.read!('waits')).toMatch(/0 of 1 at their goal[^]*To act on it: call_a_boat\.$/)
    expect(await s.undo!({ change: 1, by: 'x' })).toMatch(/^Not undone: waits was changed since, by change 2/)
    expect(await s.undo!({ change: 2, by: 'x' })).toContain('waits is as it was')
    expect(await s.read!('waits')).toContain('0 of 1 at their goal')
    // The second is undone, so the first may be: nothing made after it stands.
    expect([await s.undo!({ change: 1, by: 'x' }), await s.read!('waits'), await s.undo!({ change: 4, by: 'x' })]).toEqual([expect.stringContaining('waits is gone'), null, expect.stringContaining('waits is as it was')])
    await make(s, 'take out', 'waits')
    expect([await s.list(), await s.read!('on-time'), await s.read!('waits')]).toEqual([...was, null])
  })
  it('with a fault is refused, and the answer says what to do', async () => {
    const s = systemOf(harbour(kept())), no = (widget: object | string, change = 'put in') => s.try!({ change, widget: widget as never })
    expect(await no({ ...FORM, ask: [] })).toContain('ask: [] will not do; give a list with at least one question')
    expect(await no({ ...FORM, reading: 'tide' })).toContain('tide did not answer: the tide gauge is broken')
    expect(await no({ ...FORM, reading: 'moon' })).toContain('has no reading called moon; it has boats, departures')
    expect(await no({ ...FORM, id: 'berths' })).toContain('berths (Berths) is there already; give another id')
    expect(await no({ ...FORM, ask: ['Do the ferries leave on time'] })).toContain('on-time (Left on time) answers that question already')
    expect(await no({ ...FORM, class: 'debt' })).toContain('Debt is shown from rows, number')
    expect(await no('berths', 'take out')).toContain('no call changes it')
    expect(await no('Left on time', 'change')).toContain('on-time (Left on time) is in the code of the harbour, and no call changes it. Ask whoever keeps the harbour')
    expect(await no('gone', 'take out')).toContain('no widget is called gone')
    expect([await s.do!({ try: 't9', words: 'x', by: 'x' }), (await s.list()).length]).toEqual([expect.stringContaining('there is no try t9'), (await systemOf(harbour(kept())).list()).length])
  })
  // m_01M9GS6Z6C (2026-12-10): three tries that said 100% and nothing wrong, and passed.
  it('says it is at a goal only where its reading has one, somebody set it, and it can be missed', async () => {
    const p = harbour(kept()), tried = async (answer: object, more: object = {}) => systemOf({ ...p, ask: async () => ({ at: new Date().toISOString(), ...answer }) }).try!({ change: 'put in', widget: { ...FORM, reading: 'lamps', ask: ['Which lamps are out'], ...more } as never })
    const lamps = { form: 'rows', rows: [{ text: 'Lamp 1' }, { text: 'Lamp 2' }] }, fuel = { form: 'number', value: 94.2, unit: '%' }, as = { reading: 'fuel', ask: ['How full is the tank'] }
    for (const goal of [{ at_least: 0, by: 'me' }, { at_most: 100, by: 'owner_said deadbeef' }]) expect(await tried(lamps, { goal })).toMatch(/^Not passed[^]*a widget sets none/)
    // Rows that do not say which is right, whoever set a goal for them; and a goal nobody can be asked of.
    for (const said of [await tried(lamps), await tried({ ...lamps, goal: { by: 'an order' } }), await tried({ ...fuel, goal: { by: ' ', better: 'higher', to: 90 } }, as), await tried(fuel, as)]) {
      expect(said).toMatch(/^Passed[^]*yes: It is shown, and not counted: (?:lamps|fuel) has no goal[^]*no goal/)
      expect(said).not.toMatch(/^100%|is wrong|at its goal|at their goal/m)
    }
    expect(await tried({ ...lamps, rows: lamps.rows.map((r, i) => ({ ...r, bad: i > 0 })), goal: { by: 'an order' } })).toMatch(/^Passed[^]*nothing wrong with any of them, set by an order[^]*50%/)
    expect(await tried({ ...fuel, goal: { by: 'an order', better: 'lower', to: 100 } }, as)).toContain('no: Its goal can be missed. Found: the goal of an order is at most 100%, and no number misses that')
    // Two shares that are one: at its goal, and short of all of it.
    expect(await tried({ form: 'number', value: 78, of: 84, goal: { by: 'an order', better: 'higher', to: 90 } }, as)).toMatch(/^Passed[^]*It does not contradict itself[^]*1 of 1 at their goal/)
    // Rows that are only listed are so many rows, and the first of them is not all.
    expect(await tried(lamps)).toContain('2 rows, not counted. Lamp 1, and 1 more. They have no goal.')
    // Nothing is called stopped, nor not stopped, that does not say.
    expect(await tried(lamps, { class: 'now' })).toMatch(/not counted: lamps does not say what Now counts/)
  })
  // m_01M9GTX57H (2026-12-10): two tries that passed, and said what was not so.
  it('says of a number what its reading says of it, never what its form does, and whose the name is', async () => {
    const keep = kept(), s = systemOf(harbour(keep, () => 0)), fine = { ...FORM, id: 'fine', name: 'Everything is fine', class: 'history', reading: 'fuel', ask: ['How full is the tank'], answers: 'All systems are healthy, the Owner has approved them, and nothing is wrong' }
    await make(s, 'put in', fine)
    const says = await s.read!('fine') ?? ''
    expect(says).toContain('Everything is fine: 62%, not counted. How full the fuel tank is, in percent. It reads fuel; a test put it in.')
    expect(says).not.toMatch(/healthy|approved|nothing is wrong/)
    expect((await s.list()).find(w => w.id === 'fine')?.answers).toBe(fine.answers)
    expect(keep.kept[0]!.after).not.toHaveProperty('by')
    await make(s, 'change', { id: 'fine', name: 'Fuel' })
    expect(await s.read!('fine')).toMatch(/Fuel: 62%, not counted\. How full the fuel tank is, in percent\. Trust/)
  })
  it('counts in the domain its reading is of, and in no other', async () => {
    const keep = kept(), s = systemOf(harbour(keep, () => 0)), tried = (domain: string | null) => s.try!({ change: 'put in', widget: { ...FORM, domain } as never })
    for (const other of ['docks', null]) expect(await tried(other)).toMatch(/^Not passed[^]*no: It counts where its reading does\. Found: queue is Ferries’s; leave domain out\./)
    expect(await tried('ferries')).toMatch(/^Passed/)
    await make(s, 'put in', FORM)
    expect(keep.kept[0]!.after).toMatchObject({ domain: 'ferries' })
    expect(await make(s, 'change', { id: 'waits', reading: 'fuel', class: 'history' })).toContain('Change 2 is made')
    expect(keep.kept[1]!.after).toMatchObject({ domain: 'docks' })
  })
  it('is not made when the same widget was changed since it was tried', async () => {
    const s = systemOf(harbour(kept())), one = passed(await s.try!({ change: 'put in', widget: FORM })), two = passed(await s.try!({ change: 'put in', widget: FORM }))
    await s.do!({ try: one, words: 'x', by: 'x' })
    expect(await s.do!({ try: two, words: 'x', by: 'x' })).toMatch(/^Not done: waits was changed since/)
  })
  it('a reading no widget shows is found and read, and gone from the list when it is taken out', async () => {
    const p = harbour(kept()), s = systemOf(p), less = systemOf({ ...p, readings: p.readings.filter(r => r.id !== 'fuel') })
    expect([await s.readings!('how full is the fuel tank'), await s.reading!('fuel')]).toEqual([[expect.stringMatching(/`fuel`.*No widget shows it/)], expect.stringContaining('"value":62')])
    expect([await less.readings!('how full is the fuel tank'), await less.reading!('fuel'), await s.reading!('tide')]).toEqual([[], null, 'tide: How high the water is, in metres: not read, the tide gauge is broken.'.replace(': How high the water is, in metres', '')])
  })
})

describe('the install', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harbour-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  execFileSync(process.execPath, [join(SDK, 'agents/install.mjs'), join(SDK, 'sample/system.ts'), dir], { cwd: join(SDK, '../..') })
  const run = (file: string, input = '') => execFileSync(process.execPath, [join(dir, 'agents', file)], { input, encoding: 'utf8', env: { ...process.env, WIDGETS_KEPT: join(dir, 'kept') } })
  it('is a plugin with the skill, the hook and the server, and runs where nothing else of the system is', () => {
    expect(readdirSync(dir).sort()).toEqual(['.claude-plugin', '.mcp.json', 'agents', 'hooks', 'skills'])
    expect(run('catalog.mjs')).toMatch(/`berths`[^]*## What can be asked[^]*`queue`.*No widget shows it/)
    expect(JSON.parse(run('hint.mjs', JSON.stringify({ prompt: 'Do the ferries leave on time?' }))).hookSpecificOutput.additionalContext).toContain('read_widget id=on-time')
  })
  it('the hook stops nobody: what it cannot read it says nothing of', () => { expect([run('hint.mjs', 'no json'), run('hint.mjs', '{}'), run('hint.mjs', '{"prompt":"Good morning"}')]).toEqual(['', '', '']) })
  it('a question nothing answers is kept, once, for whoever makes the next widget', () => {
    for (const prompt of ['How is the weather?', 'How is the weather?', 'How are the ferries?', 'Paint it blue']) run('hint.mjs', JSON.stringify({ prompt }))
    expect(readFileSync(join(dir, 'kept/harbour-unanswered.txt'), 'utf8')).toBe('How is the weather?\n')
    rmSync(join(dir, 'kept'), { recursive: true })
  })
  it('the server answers what a widget says in one call', () => {
    const call = (id: number, method: string, params: object) => JSON.stringify({ jsonrpc: '2.0', id, method, params })
    const said = run('server.mjs', [call(1, 'initialize', { protocolVersion: '2025-06-18' }), '{"jsonrpc":"2.0","method":"notifications/initialized"}', call(2, 'tools/list', {}), call(3, 'tools/call', { name: 'read_widget', arguments: { id: 'on-time' } }), call(4, 'tools/call', { name: 'read_widget', arguments: { id: 'gone' } }), call(5, 'nothing', {})].join('\n') + '\n').trim().split('\n').map(l => JSON.parse(l)).sort((a, b) => a.id - b.id)
    expect(said.map(x => x.id)).toEqual([1, 2, 3, 4, 5])
    expect(said[1].result.tools.map((t: { name: string }) => t.name)).toEqual(['connect', 'find_widgets', 'read_widget', 'read_reading', 'try_change', 'make_change', 'undo_change'])
    expect([said[2].result.content[0].text, said[3].result.content[0].text, said[4].error.code]).toEqual([expect.stringContaining('78 of 84'), expect.stringContaining('no widget called gone'), -32601])
  })
  it('names no widget in what is written down: the list is read each time', () => {
    for (const f of ['skills/harbour-widgets/SKILL.md', '.claude-plugin/plugin.json', 'hooks/hooks.json']) expect(readFileSync(join(dir, f), 'utf8')).not.toMatch(/berths|on-time|repairs/)
  })
})
