import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import '../widgetModules'
import { readScope } from '../agentText'
import { CLASS_IDS, UI_BLOCKS } from '../blockRegistry'
import { scopeOf } from '../../../sdk/scope'
import { boardOf, everyView } from '../../../sdk/scopeBoard'
import { DOMAINS } from '../scopeDomains'
import { type Widgets, numberOf, pageOf } from '../../../sdk/scopeWidgets'
import type { Draw, Widget } from '../../../sdk/widget'
import saved from './saved/widget-readings.json'

/*
 * m_01M9GCCA5W (2026-12-10): the frame and the widgets are two things. How a widget is drawn is the widget's own: the
 * frame's numbers, sentences and answers read what it says of itself, and the frame names no widget, no domain and no
 * part of what a widget draws.
 */

// The blocks read the clock themselves, and the suite's is ten years on (clockShift).
vi.useFakeTimers({ toFake: ['Date'], now: saved.taken_at })

const BRIEF = join(__dirname, '..'), SDK = join(BRIEF, '../../sdk')
/** A file of the engine as sdk/<name>; of this Console's lobby by its own name. */
const src = (f: string) => readFileSync(f.startsWith('sdk/') ? join(SDK, f.slice(4)) : join(BRIEF, f), 'utf8')
const ENGINE = readdirSync(SDK).filter(f => /\.(tsx?|css)$/.test(f)).map(f => `sdk/${f}`)
/** A widget and its drawing, and the form one is plugged in by: the rest of the engine is the frame. */
const OF_WIDGET = ['sdk/form.ts', 'sdk/widget.ts', 'sdk/WidgetView.tsx', 'sdk/widget.css']
const frame = [...ENGINE.filter(f => !OF_WIDGET.includes(f)), 'TopBar.tsx', 'topBar.css', 'agentText.ts', 'scopeData.tsx', 'scopeReads.ts', 'asides.ts', 'lobby.tsx', 'plugged.ts']
const CODE = frame.filter(f => /\.tsx?$/.test(f)).sort(), STYLES = frame.filter(f => f.endsWith('.css')).sort()
const bare = (t: string) => t.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '$1')

describe('the files of the frame', () => {
  it.each(CODE)('%s does not read how a widget is drawn', f => expect(bare(src(f)).match(/\.draw\b|\bdraw\s*[:}]/g) ?? []).toEqual([]))
  it.each([...CODE, 'sdk/widget.ts', 'sdk/WidgetView.tsx'])('%s names no widget and no domain', f => {
    const said = new Set([...bare(src(f)).replace(/\{ group: '[^']*' \}|queryKey.*|query\(\[[^\]]*\]/g, '').matchAll(/'([a-z][a-z0-9-]*)'/g)].map(m => m[1]!)), classes = new Set<string>(CLASS_IDS)
    expect([...UI_BLOCKS.map(b => b.id), ...DOMAINS.map(d => d.id)].filter(id => said.has(id) && !classes.has(id))).toEqual([])
  })
})

// m_01M9GCJDSY (2026-12-10): a widget lays itself out by its own width and by how much it may say, and the frame that
// gives it a place does not reach inside it.
describe('what a widget knows of its place', () => {
  const WIDGET = readdirSync(join(BRIEF, 'widgets')).filter(f => /\.(tsx?|css)$/.test(f)).map(f => `widgets/${f}`).concat(OF_WIDGET)
  it.each(WIDGET)('%s does not ask the window\'s width', f => expect(bare(src(f)).match(/innerWidth|outerWidth|matchMedia|useNarrow|visualViewport|documentElement|@media[^{]*(width|orientation)|[\d.](d|s|l)?v(w|h|i|b|min|max)\b/g) ?? []).toEqual([]))
  it.each(WIDGET)('%s names none of the three ways', f => expect(bare(src(f)).match(/data-way|dataset\.way|\bWAYS?\b|\/ways'|'(summary|balanced|widgets)'|\.lf-(?!pulse)[\w-]+/g) ?? []).toEqual([]))
  it.each(STYLES)('%s names no part inside a widget', f => expect(bare(src(f)).match(/\.wd\b[^,{]*|\.map-[\w-]+|\.brief-(block|cell|figure|source)[\w-]*/g) ?? []).toEqual([]))
  it.each(CODE.filter(f => f !== 'lobby.tsx'))('%s looks for no part inside a widget', f => expect(bare(src(f)).match(/[.'"`]wd(-\w+)?\b/g) ?? []).toEqual([]))
})

describe('a widget drawn another way', async () => {
  const reads = saved.reads as Record<string, unknown>
  const get = async (path: string) => { if (reads[path] == null) throw new Error('HTTP 503'); return structuredClone(reads[path]) }
  const { all, data } = await readScope(scopeOf('#brief?lead=all')!, get, saved.taken_at)
  const redrawn = (draw: (w: Widget) => Draw): Widgets => Object.fromEntries(CLASS_IDS.map(k => [k, { ...all[k], whole: all[k].whole.map(w => ({ ...w, draw: draw(w) })), spare: all[k].spare.map(w => ({ ...w, draw: draw(w) })) }])) as Widgets
  const others = [redrawn(() => ({ as: 'word' })), redrawn(() => ({ as: 'own', view: () => null })), redrawn(() => ({ as: 'verdicts', verdicts: [] })), redrawn(() => ({ as: 'age', debts: [] }))]
  const doms = [null, ...DOMAINS.map(d => d.id)]
  /** All the frame says of a class: its number, sentence and answers, and which widgets stand in what order. */
  const said = (ws: Widgets, kind: (typeof CLASS_IDS)[number], dom: string | null) => JSON.stringify([numberOf(ws, kind, dom), pageOf(ws, { kind, dom }, data)], (k, v) => (k === 'draw' ? undefined : v))

  it.each(CLASS_IDS)('%s: has something to say, and says the same of itself', kind => {
    expect(all[kind].whole.length, 'widgets read').toBeGreaterThan(0)
    expect(numberOf(all, kind, null).total, 'a number').not.toBeNull()
    for (const dom of doms) for (const ws of others) expect(said(ws, kind, dom), dom ?? 'all').toBe(said(all, kind, dom))
  })
  it('the table, its sentence and its answers are the same', () => {
    for (const ws of others) {
      expect(boardOf(ws)).toEqual(boardOf(all))
      for (const dom of doms) expect(everyView(ws, dom, data)).toEqual(everyView(all, dom, data))
    }
  })
})
