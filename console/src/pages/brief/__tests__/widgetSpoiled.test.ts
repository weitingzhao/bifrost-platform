import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import '../widgetModules'
import { readScope } from '../agentText'
import { CLASS_IDS } from '../blockRegistry'
import { scopeOf } from '../../../sdk/scope'
import { WIDGET_BLOCKS, plugOf } from '../plugged'
import { SPOILS, canGoBad } from '../spoil'
import { trustOf } from '../../../sdk/trust'
import type { Widget } from '../../../sdk/widget'
import saved from './saved/widget-readings.json'

/*
 * Break it, at merge: every widget's saved reading is spoiled, and its number or state must change, and never to good.
 * The answer is kept in widget-checks.json, which the page's trust score reads (trust.ts): UPDATE_CHECKS=1 writes it.
 * A new widget's reading is saved by scripts/save-widget-readings.mts.
 */

// What was found last time is not looked at: a widget found wrong then would be drawn as one.
vi.mock('../widget-checks.json', () => ({ default: { can_go_bad: {} } }))
// The blocks read the clock themselves, and the suite's is ten years on (clockShift): to them every date saved is old.
vi.useFakeTimers({ toFake: ['Date'], now: saved.taken_at })
const CHECKS = new URL('../widget-checks.json', import.meta.url)

const reads = saved.reads as Record<string, unknown>
const unsaved = new Set<string>()
const asItIs = (b: unknown) => b
const made = async (spoil: (b: unknown) => unknown): Promise<Map<string, Widget>> => {
  // A spoiled reading can ask for another that is not (a commit that is none).
  const get = async (path: string) => { if (!(path in reads) && spoil === asItIs) unsaved.add(path); if (reads[path] == null) throw new Error('HTTP 503'); return spoil(structuredClone(reads[path])) }
  const { all } = await readScope(scopeOf('#brief?lead=all')!, get, saved.taken_at)
  return new Map(CLASS_IDS.flatMap(k => all[k].whole).map(w => [w.id, w]))
}

describe('every widget can go bad', async () => {
  const real = await made(asItIs)
  const broken = new Map(await Promise.all(Object.entries(SPOILS).map(async ([k, f]) => [k, await made(f)] as const)))
  const why = Object.fromEntries(WIDGET_BLOCKS.map(b => [b.id, canGoBad(real.get(b.id), Object.fromEntries([...broken].map(([k, ws]) => [k, ws.get(b.id)])), b.reads.length > 0)]))
  const now = Object.fromEntries(Object.entries(why).sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([id, x]) => (x.can == null ? [] : [[id, x.can]])))
  if (process.env.UPDATE_CHECKS) writeFileSync(CHECKS, `${JSON.stringify({ can_go_bad: now }, null, 1)}\n`)
  if (process.env.SAY) writeFileSync(process.env.SAY, [Object.entries(why).filter(([, x]) => !x.can).map(([id, x]) => `${id} ${x.can} ${x.why}`).join('\n'), [...broken].map(([k, ws]) => `${k} ${ws.size}`)].join('\n'))

  it('its saved reading, spoiled, is what widget-checks.json says', () => expect(JSON.parse(readFileSync(CHECKS, 'utf8'))).toEqual({ can_go_bad: now }))
  it('every reading a widget is drawn from is saved: npx tsx scripts/save-widget-readings.mts <console>', () => expect([...unsaved]).toEqual([]))
  it('a reading a day old is not read lately', () => {
    const b = WIDGET_BLOCKS.find(x => real.has(x.id))!, at = saved.taken_at
    const d = (now: number) => trustOf(real.get(b.id)!, plugOf(b), { now, readAt: new Map([[b.id, at]]) }).answers[0]!.yes
    expect([d(at), d(at + 86_400_000)]).toEqual([true, false])
  })
})
