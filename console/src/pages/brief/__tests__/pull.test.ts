import { describe, expect, it, vi } from 'vitest'
import REGISTRY from '../../../../ui-blocks.json'
import saved from './saved/widget-readings.json'

const { taken_at: NOW, reads } = saved as unknown as { taken_at: number; reads: Record<string, unknown> }
vi.useFakeTimers({ toFake: ['Date'], now: NOW })
type Entry = { id: string }
/*
 * m_01M9GDEWSE (2026-12-10): a widget plugged in with nothing else edited is on the page, and a session that asks its
 * question is pointed to it, finds it in the skill's catalog and reads it in one call; taken out, all of them stop naming
 * it and every other widget stays as it was. Each of them, on the readings saved for the widgets' tests.
 */

/** Widgets of one page ask for their readings in one request: with one of them out it is a shorter one, answered here from
 *  the saved answers that hold its names. */
function merged(path: string): unknown {
  if (!path.startsWith('/api/v1/readings/evaluation?')) return null
  const parts = (p: string) => { const q = new URLSearchParams(p.split('?')[1]); const names = (q.get('name') ?? '').split(','); q.delete('name'); return { names, rest: q.toString() } }
  const want = parts(path), from = Object.keys(reads).filter(p => p.startsWith('/api/v1/readings/evaluation?') && parts(p).rest === want.rest)
  // The answer most like it first: a name's rows may differ by what else was asked.
  const like = (p: string) => parts(p).names.filter(n => want.names.includes(n)).length, near = from.sort((a, b) => like(b) - like(a))
  const of = want.names.map(n => near.find(p => parts(p).names.includes(n)))
  if (of.some(p => !p)) return null
  const bodies = [...new Set(of as string[])].map(p => reads[p] as { readings: { name: string }[] })
  return { ...Object.assign({}, ...bodies), readings: want.names.flatMap((n, i) => (reads[of[i]!] as { readings: { name: string }[] }).readings.filter(r => r.name === n)) }
}
/** The page and what an agent is told, with one widget's form taken out of the registry and nothing else edited. */
async function world(without: string | null) {
  vi.resetModules()
  const reg = structuredClone(REGISTRY) as unknown as { blocks: Entry[] }
  if (without) reg.blocks = reg.blocks.filter(b => b.id !== without)
  vi.doMock('../../../../ui-blocks.json', () => ({ default: reg, ...reg }))
  const [{ readScope, scopeTextFromPlatform }, { scopeOf }, { CLASS_IDS }, { toldAll }, carry] = await Promise.all([import('../agentText'), import('../../../sdk/scope'), import('../../../sdk/classes'), import('../../../sdk/told'), import('../../../sdk/agents/carry')])
  await import('../widgetModules')
  const get = async (p: string) => { const b = reads[p] ?? merged(p); if (b == null) throw new Error('HTTP 503'); return structuredClone(b) }
  const { all } = await readScope(scopeOf('#brief?lead=all')!, get as never, NOW)
  const told = toldAll(id => `get_brief w=${id}`)
  return {
    told: told.filter(w => !w.heard), drawn: new Map(CLASS_IDS.flatMap(k => all[k].whole.map(w => [w.id, JSON.stringify({ ...w, trust: undefined })] as const))),
    /** What names a widget: the page, the skill, the hook, the tool. */
    names: async (w: { id: string; ask: readonly string[] }) => ({
      page: CLASS_IDS.some(k => all[k].whole.some(x => x.id === w.id)), skill: carry.catalogOf(told).includes(`\`${w.id}\``),
      hook: w.ask.every(a => carry.pointedBy(a, told).some(x => x.id === w.id)), hint: w.ask.some(a => carry.pointedBy(a, told).some(x => x.id === w.id)),
      tool: !/^No widget is called/.test((await scopeTextFromPlatform(`#brief?w=${w.id}`, get as never, [], NOW))!),
    }),
    wrong: told.flatMap(w => carry.wrongWith(w).map(x => `${w.id}: ${x}`)),
  }
}
/** It counts the widgets there are. */
const COUNTS_THEM = ['widget-inventory']
describe('each widget', async () => {
  const base = await world(null)
  it('has all a widget carries, made from its form', () => { expect(base.wrong).toEqual([]); expect(base.told.length).toBeGreaterThan(60) })
  it.each(base.told.map(w => [w.id, w] as const))('%s: in, out, in again', async (id, w) => {
    expect(await base.names(w)).toEqual({ page: true, skill: true, hook: true, hint: true, tool: true })
    const out = await world(id)
    expect(await out.names(w)).toEqual({ page: false, skill: false, hook: false, hint: false, tool: false })
    expect([...base.drawn].filter(([k, v]) => k !== id && !COUNTS_THEM.includes(k) && out.drawn.get(k) !== v).map(([k]) => k)).toEqual([])
  })
  it('in again is as at first', async () => { expect([...(await world(null)).drawn]).toEqual([...base.drawn]) })
})
