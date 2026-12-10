import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import '../widgetModules'
import { readScope } from '../agentText'
import { CLASS_IDS, UI_BLOCKS } from '../blockRegistry'
import { scopeOf } from '../scope'
import { boardOf, everyView } from '../scopeBoard'
import { DOMAINS } from '../scopeDomains'
import { type Widgets, numberOf, pageOf } from '../scopeWidgets'
import type { Draw, Widget } from '../widgets/widget'
import saved from './saved/widget-readings.json'

/*
 * m_01M9GCCA5W (2026-12-10): the frame and the widgets are two things. How a widget is drawn is the widget's own: the
 * frame's numbers, sentences and answers read what it says of itself, and the frame names no widget, no domain and no
 * part of what a widget draws.
 */

// The blocks read the clock themselves, and the suite's is ten years on (clockShift).
vi.useFakeTimers({ toFake: ['Date'], now: saved.taken_at })

const BRIEF = join(__dirname, '..')
const src = (f: string) => readFileSync(join(BRIEF, f), 'utf8')
/** What the page opens that is no part of the frame: the widgets, the cards and the blocks they are made from, and the Board's head. */
const NOT_FRAME = /^(widgets|cards|check)\/|Blocks?\.tsx?$|^(brief|Brief|useBrief|block|head|widgetModules)|^\.\./
const frame = new Set<string>()
const follow = (f: string): void => {
  if (frame.has(f) || NOT_FRAME.test(f)) return
  frame.add(f)
  for (const m of src(f).matchAll(/(?:from|import)\s+'(\.[^']+)'/g)) {
    const at = normalize(join(f, '..', m[1]!)), found = ['', '.ts', '.tsx'].map(e => at + e).find(x => /\.\w+$/.test(x) && !x.startsWith('..') && existsSync(join(BRIEF, x)))
    if (found) follow(found)
  }
}
follow('ScopePage.tsx'); follow('TopBar.tsx'); follow('agentText.ts')
const CODE = [...frame].filter(f => /\.tsx?$/.test(f)).sort(), STYLES = [...frame].filter(f => f.endsWith('.css')).sort()
const bare = (t: string) => t.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '$1')

describe('the files of the frame', () => {
  it('are found by what the page opens', () => {
    expect(CODE).toEqual(expect.arrayContaining(['PickRow.tsx', 'ScopeFrame.tsx', 'ScopePage.tsx', 'ThinLine.tsx', 'TopBar.tsx', 'WhoseRow.tsx', 'scopeBoard.ts', 'scopeClasses.ts', 'scopeStage.tsx', 'scopeWidgets.ts', 'ways.tsx']))
    expect(STYLES).toEqual(expect.arrayContaining(['scope.css', 'topBar.css', 'ways.css']))
  })
  it.each(CODE)('%s does not read how a widget is drawn', f => expect(bare(src(f)).match(/\.draw\b|\bdraw\s*[:}]/g) ?? []).toEqual([]))
  // The directory of the domains may name one.
  it.each(CODE.filter(f => f !== 'scopeDomains.ts'))('%s names no widget and no domain', f => {
    const said = new Set([...bare(src(f)).replace(/\{ group: '[^']*' \}|queryKey.*|query\(\[[^\]]*\]/g, '').matchAll(/'([a-z][a-z0-9-]*)'/g)].map(m => m[1]!)), classes = new Set<string>(CLASS_IDS)
    expect([...UI_BLOCKS.map(b => b.id), ...DOMAINS.map(d => d.id)].filter(id => said.has(id) && !classes.has(id))).toEqual([])
  })
})

// m_01M9GCJDSY (2026-12-10): a widget lays itself out by its own width and by how much it may say, and the frame that
// gives it a place does not reach inside it.
describe('what a widget knows of its place', () => {
  const WIDGET = readdirSync(join(BRIEF, 'widgets')).filter(f => /\.(tsx?|css)$/.test(f)).map(f => `widgets/${f}`)
  it.each(WIDGET)('%s does not ask the window\'s width', f => expect(bare(src(f)).match(/innerWidth|outerWidth|matchMedia|useNarrow|visualViewport|documentElement|@media[^{]*(width|orientation)|[\d.](d|s|l)?v(w|h|i|b|min|max)\b/g) ?? []).toEqual([]))
  it.each(WIDGET)('%s names none of the three ways', f => expect(bare(src(f)).match(/data-way|dataset\.way|\bWAYS?\b|\/ways'|'(summary|balanced|widgets)'|\.lf-(?!pulse)[\w-]+/g) ?? []).toEqual([]))
  it.each(STYLES)('%s names no part inside a widget', f => expect(bare(src(f)).match(/\.wd\b[^,{]*|\.map-[\w-]+|\.brief-(block|cell|figure|source)[\w-]*/g) ?? []).toEqual([]))
  it.each(CODE)('%s looks for no part inside a widget', f => expect(bare(src(f)).match(/[.'"`]wd(-\w+)?\b/g) ?? []).toEqual([]))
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
