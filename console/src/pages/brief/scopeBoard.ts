import { CLASS_BY_ID, CLASS_IDS, type BandKind } from './blockRegistry'
import { type Scope, scopeAddress } from './scope'
import { type Slot, type Total, slot, slotsOf, totalOf } from './scopeClasses'
import { DOMAINS } from './scopeDomains'
import { type PageView, type Widgets, pick, textOf } from './scopeWidgets'
import { type ScopeData, type Widget, nameOf, plural } from './widgets/widget'

/*
 * The lobby with no class chosen: every domain as a table, a row a domain and a column a class, or one domain's classes
 * one under another. It works nothing out: each number is the one its own page shows (totalOf), so they cannot differ.
 */

export type BoardCell = { kind: BandKind; total: Total | null; red: boolean; reading: boolean }
/** dom null: what belongs to no domain, counted in the lobby alone. */
export type BoardRow = { dom: string | null; name: string; cells: BoardCell[]; red: number }

const isRed = (t: Total | null) => !!t?.wrong && (t.tone === 'bad' || t.tone === undefined)
const cellsOf = (all: Widgets, dom: string | null): BoardCell[] => CLASS_IDS.map(kind => {
  const ws = dom == null ? all[kind].parts.filter(w => w.domain == null) : pick(all, { kind, dom, wid: null })
  const total = totalOf(kind, ws)
  return { kind, total, red: isRed(total), reading: !total && all[kind].reading.some(h => h == null || h === dom) }
})
export function boardOf(all: Widgets): BoardRow[] {
  const row = (dom: string | null): BoardRow => { const cells = cellsOf(all, dom); return { dom, name: dom ? nameOf(dom) : 'No domain', cells, red: cells.filter(c => c.red).length } }
  const stray = row(null)
  return [...DOMAINS.map(d => row(d.id)), ...(stray.cells.some(c => c.total) ? [stray] : [])]
}

const listed = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0] ?? '')
/** The class a widget's slot comes from, in the order the classes stand: the first that has something to say. */
const firstOf = (slots: readonly Slot[]) => slots.find(s => !s.unmeasured) ?? slots[0]!
/** The frame's words with every class in it, whoever is chosen. */
export function everyView(all: Widgets, dom: string | null, d: ScopeData): PageView {
  const by = CLASS_IDS.map(kind => { const ws = pick(all, { kind, dom, wid: null }), total = totalOf(kind, ws); return { kind, ws, total, name: CLASS_BY_ID[kind].name, slots: slotsOf(kind, ws, dom, d) } })
  const what = `${dom ? nameOf(dom) : 'All domains'}, all ${NUMBER[CLASS_IDS.length] ?? CLASS_IDS.length} classes`
  const base = { why: null, big: '', what, doors: [], refused: CLASS_IDS.flatMap(k => (dom == null ? all[k].refused : [])), widgets: [] }
  if (!by.some(x => x.total)) return { ...base, reading: CLASS_IDS.some(k => all[k].reading.length > 0), say: CLASS_IDS.some(k => all[k].reading.length) ? 'Reading the system.' : 'Nothing is counted here yet.', slots: by[0]!.slots.map(s => slot(s.head, null, '')) }
  const said = (xs: typeof by) => listed(xs.map(x => `${x.name} ${textOf(x.total)}`))
  const red = by.filter(x => isRed(x.total)), short = by.filter(x => x.total?.wrong && !red.includes(x))
  const bad = by.flatMap(x => x.ws.filter(w => w.tone === 'bad').map(w => ({ w, slot: x.slots[0]! })))
  const names = [...new Set(bad.map(x => x.w.name))]
  return {
    ...base, reading: false,
    say: red.length ? `In the red: ${said(red)}.` : short.length ? `Nothing is in the red; ${said(short)} ${short.length > 1 ? 'are' : 'is'} short of the goal.` : 'Nothing is in the red.',
    slots: [
      !bad.length ? slot('Needs a look', 'Nothing', 'no widget here is in the red') : names.length === 1 ? { ...bad[0]!.slot, head: 'Needs a look' } : slot('Needs a look', plural(names.length, 'widget'), names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : listed(names)),
      firstOf(by.map(x => x.slots[1]!)), firstOf(by.map(x => x.slots[2]!)),
    ],
  }
}
const NUMBER: Record<number, string> = { 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six' }

/** What an agent reads at a scope: the words the page shows, its widgets one a line. */
export function scopeText(all: Widgets, s: Scope, view: PageView): string {
  const head = [s.dom ? nameOf(s.dom) : 'All domains', s.every ? 'all classes' : CLASS_BY_ID[s.kind].name].join(', ')
  const line = (w: Widget) => `- ${w.name}${w.domain && !s.dom ? ` (${nameOf(w.domain)})` : ''}: ${[w.value, w.unit].filter(Boolean).join(' ')}. ${w.say}`
  const cls = (k: BandKind) => { const ws = pick(all, { kind: k, dom: s.dom, wid: null }), t = totalOf(k, ws); return [`${CLASS_BY_ID[k].name}: ${t ? `${textOf(t)} ${t.what}` : ws.length ? 'not counted' : 'nothing yet'}`, ...ws.map(line)] }
  const rows = () => boardOf(all).map(r => `${r.name}: ${r.cells.map(c => `${CLASS_BY_ID[c.kind].name} ${textOf(c.total)}${c.red ? ' (in the red)' : ''}`).join(' | ')}`)
  return [
    `${head} (${scopeAddress(s)})`, '', view.big ? `${view.big}${view.unit ?? ''} ${view.what}. ${view.say}` : view.say,
    ...view.slots.map(x => `${x.head}: ${x.value}${x.note ? `, ${x.note}` : ''}`), '',
    ...(s.wid ? view.widgets.map(line) : !s.every ? view.widgets.map(line) : s.dom ? CLASS_IDS.flatMap(k => [...cls(k), '']) : rows()),
  ].join('\n').trimEnd()
}
/** The domains with something in the red. */
export const redIn = (rows: readonly BoardRow[]): ReadonlySet<string | null> => new Set(rows.filter(r => r.red).map(r => r.dom))
