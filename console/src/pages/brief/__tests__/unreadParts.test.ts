import { describe, expect, it, vi } from 'vitest'
import saved from './saved/widget-readings.json'
import { readScope, scopeTextFromPlatform } from '../agentText'
import '../widgetModules'
import { CLASS_IDS, type Widget, scopeOf } from 'bifrost-sdk/agents'

type Rows = { readings: { name: string; value: number | null; note?: string }[] }
const { taken_at: NOW, reads } = saved as unknown as { taken_at: number; reads: Record<string, unknown> }
vi.useFakeTimers({ toFake: ['Date'], now: NOW })
/*
 * m_01M9H0M5KX (2026-12-10): "9 lines stopped" with the walls not read, and "No card waits on you" with the cards not
 * read. Each thing the page reads is taken away in turn: a widget whose number is another for it says what was not read.
 */
const isReadout = (p: string) => p.startsWith('/api/v1/readings/evaluation?')
async function world(cut: (path: string, body: unknown) => unknown) {
  const get = async (p: string) => { const b = reads[p] == null ? null : cut(p, structuredClone(reads[p])); if (b == null) throw new Error('HTTP 503'); return b }
  const { all } = await readScope(scopeOf('#brief?lead=all')!, get as never, NOW)
  return new Map(CLASS_IDS.flatMap(k => all[k].whole.map(w => [w.id, w] as const)))
}
const number = (w: Widget) => JSON.stringify([w.value, w.met, w.share, w.count])
describe('a widget some of whose reads did not answer', async () => {
  const whole = await world((_, b) => b)
  const silent = (cut: Map<string, Widget>) => [...whole].flatMap(([id, w]) => { const x = cut.get(id); return !x || x.dark || x.unread?.length || number(x) === number(w) || /not (?:read|measured)/i.test(`${x.value} ${x.unit} ${x.say}`) ? [] : [`${id}: ${w.value} ${w.unit} is ${x.value} ${x.unit}`] })
  it.each(Object.keys(reads))('%s', async path => expect(silent(await world((p, b) => (p === path ? null : b)))).toEqual([]))
  const names = [...new Set(Object.entries(reads).filter(([p]) => isReadout(p)).flatMap(([, b]) => (b as Rows).readings.map(r => r.name)))]
  it.each(names)('the reading %s', async name => expect(silent(await world((p, b) => { if (isReadout(p)) for (const r of (b as Rows).readings) if (r.name === name) Object.assign(r, { value: null, note: 'not counted yet' }); return b }))).toEqual([]))
  it('none found, with not all of it read, is not known', async () => {
    const w = (await world((p, b) => (p === '/api/v1/approvals?status=pending' ? null : b))).get('needs-owner')!
    expect([w.value, w.say]).toEqual(['–', 'Not read: requests.'])
  })
  // m_01M9H28GH2: and the words over the widgets, with the cards not read and with nothing read.
  it.each(['#brief', '#brief?lead=now'])('the page at %s says no more than was read', async address => {
    const at = (cut: (path: string) => boolean) => scopeTextFromPlatform(address, (async (p: string) => { if (reads[p] == null || cut(p)) throw new Error('HTTP 503'); return structuredClone(reads[p]) }) as never, [], NOW)
    expect(await at(p => p.startsWith('/api/v1/approvals'))).not.toMatch(/nothing waits on you|all read/)
    expect(await at(() => true)).not.toMatch(/Nobody has to|is stopped|in the red|all read|waits on you|(?:Now|Health|Build|Debt|History) \d/)
  })
})
