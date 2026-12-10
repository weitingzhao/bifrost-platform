/*
 * Saves the reading behind every widget, for the test that spoils it (widgetSpoiled.test.ts): from a running console,
 *   npx tsx scripts/save-widget-readings.mts http://127.0.0.1:5180
 * Nobody's words and nothing of an account are saved (saveReading); look the file over before it is committed all the same.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { readScope, plug } from '../src/pages/brief/agentText'
import { type EngineRead, engineAnswer } from '../src/pages/brief/engineReads'
import { scopeOf } from '../src/sdk/agents/index'
import { keepFuller, saveReading, watched } from '../src/pages/brief/spoil'

const failed: string[] = []
const base = process.argv[2] ?? 'http://127.0.0.1:5180', here = new URL('../src/pages/brief/', import.meta.url)
const reads = new Map<string, { body: unknown; used: Set<string> }>()
const get = async (path: string, of?: EngineRead) => {
  const ask = async (p: string) => { const r = await fetch(base + p); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<unknown> }
  const read = { body: await (of ? engineAnswer(of, ask) : ask(path)).catch(e => { failed.push(path); throw e }), used: new Set<string>() }
  reads.set(path, read); return watched(read.body, read.used)
}
await plug(readdirSync(new URL('widgets/', here)).filter(f => f.endsWith('.widget.ts')).map(f => new URL(`widgets/${f}`, here).href))
const now = Date.now()
await readScope(scopeOf('#brief?lead=all')!, get, now)
const file = new URL('__tests__/saved/widget-readings.json', here), before = (JSON.parse(readFileSync(file, 'utf8')) as { reads: Record<string, unknown> }).reads
const lines = [...reads].sort(([a], [b]) => (a < b ? -1 : 1)).map(([p, r]) => `${JSON.stringify(p)}: ${JSON.stringify(keepFuller(saveReading(r.body, r.used), before[p]))}`)
// One that did not answer is kept as one that does not.
lines.push(...failed.sort().map(p => `${JSON.stringify(p)}: null`))
writeFileSync(file, `{"taken_at": ${now}, "reads": {\n${lines.join(',\n')}\n}}\n`)
console.log(`${lines.length} readings, ${failed.length} of them not answered`)
process.exit(0)
