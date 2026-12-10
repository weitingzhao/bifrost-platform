import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { type Told, hintOf, pointedBy, wrongWith } from '../agents/carry'
import { start } from '../host'
import harbour, { SAMPLE } from '../sample/system'
import { toldAll } from '../told'

/*
 * m_01M9GDEWSE (2026-12-10): what a widget carries for an agent, and the install of it, on a system that is not there.
 */
const SDK = join(__dirname, '..')
const told = (id: string, ...ask: string[]): Told => ({ id, name: id, class: 'Now', domain: null, ask, answers: 'What it is', open: '#x', read: `read_widget id=${id}` })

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
  it('comes and goes with the widget', async () => {
    const ids = async () => (await harbour.list()).map(w => w.id)
    const was = await ids()
    start({ ...SAMPLE, plugs: SAMPLE.plugs.filter(p => p.id !== 'on-time') })
    expect([was.includes('on-time'), (await ids()).includes('on-time'), await harbour.read('on-time')]).toEqual([true, false, null])
    start(SAMPLE)
    expect([await ids(), await harbour.read('on-time')]).toEqual([was, expect.stringContaining('78 of 84')])
    expect(toldAll().flatMap(wrongWith)).toEqual([])
  })
})

describe('the install', () => {
  const dir = mkdtempSync(join(tmpdir(), 'harbour-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  execFileSync(process.execPath, [join(SDK, 'agents/install.mjs'), join(SDK, 'sample/system.ts'), dir], { cwd: join(SDK, '../..') })
  const run = (file: string, input = '') => execFileSync(process.execPath, [join(dir, 'agents', file)], { input, encoding: 'utf8' })
  it('is a plugin with the skill, the hook and the server, and runs where nothing else of the system is', () => {
    expect(readdirSync(dir).sort()).toEqual(['.claude-plugin', '.mcp.json', 'agents', 'hooks', 'skills'])
    expect(run('catalog.mjs')).toContain('`berths`')
    expect(JSON.parse(run('hint.mjs', JSON.stringify({ prompt: 'Do the ferries leave on time?' }))).hookSpecificOutput.additionalContext).toContain('read_widget id=on-time')
  })
  it('the hook stops nobody: what it cannot read it says nothing of', () => { expect([run('hint.mjs', 'no json'), run('hint.mjs', '{}'), run('hint.mjs', '{"prompt":"Good morning"}')]).toEqual(['', '', '']) })
  it('the server answers what a widget says in one call', () => {
    const call = (id: number, method: string, params: object) => JSON.stringify({ jsonrpc: '2.0', id, method, params })
    const said = run('server.mjs', [call(1, 'initialize', { protocolVersion: '2025-06-18' }), '{"jsonrpc":"2.0","method":"notifications/initialized"}', call(2, 'tools/list', {}), call(3, 'tools/call', { name: 'read_widget', arguments: { id: 'on-time' } }), call(4, 'tools/call', { name: 'read_widget', arguments: { id: 'gone' } }), call(5, 'nothing', {})].join('\n') + '\n').trim().split('\n').map(l => JSON.parse(l)).sort((a, b) => a.id - b.id)
    expect(said.map(x => x.id)).toEqual([1, 2, 3, 4, 5])
    expect(said[1].result.tools.map((t: { name: string }) => t.name)).toEqual(['find_widgets', 'read_widget'])
    expect([said[2].result.content[0].text, said[3].result.content[0].text, said[4].error.code]).toEqual([expect.stringContaining('78 of 84'), expect.stringContaining('no widget called gone'), -32601])
  })
  it('names no widget in what is written down: the list is read each time', () => {
    for (const f of ['skills/harbour-widgets/SKILL.md', '.claude-plugin/plugin.json', 'hooks/hooks.json']) expect(readFileSync(join(dir, f), 'utf8')).not.toMatch(/berths|on-time|repairs/)
  })
})
