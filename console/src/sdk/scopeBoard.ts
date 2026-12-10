import { type BandKind, CLASS_BY_ID, CLASS_IDS } from './classes'
import { DOMAINS, DOMAIN_BY_ID, PLUG_BY_ID } from './host'
import { type Scope, scopeAddress } from './scope'
import { type Slot, type Total, countOf, lookAt, slot, slotsOf, totalOf, whose } from './scopeClasses'
import { trustIn, trustText } from './trustPage'
import { type PageView, type Widgets, numberOf, textOf } from './scopeWidgets'
import { type Data, type Widget, ago, inRed, nameOf, plural } from './widget'

/*
 * The lobby with no class chosen: every domain as a table, a row a domain and a column a class, or one domain's classes
 * one under another. It works nothing out: each number is the one its own page shows (totalOf), so they cannot differ.
 */

export type BoardCell = { kind: BandKind; total: Total | null; red: boolean; /** Nothing of it has answered yet, or some of it has not. */ reading: boolean; partial: boolean }
/** dom null: what belongs to no domain, counted in the lobby alone. */
export type BoardRow = { dom: string | null; name: string; cells: BoardCell[]; red: number }

const cellsOf = (all: Widgets, dom: string | null): BoardCell[] => CLASS_IDS.map(kind => {
  // What is of no domain: what the domains' rows leave over.
  const { total, reading } = dom == null ? { total: totalOf(kind, all[kind].parts.filter(w => w.domain == null)), reading: all[kind].reading.filter(x => x.home == null && !x.split).length } : numberOf(all, kind, dom)
  return { kind, total, red: (dom == null ? all[kind].parts.filter(w => w.domain == null) : numberOf(all, kind, dom).ws).some(inRed), reading: !total && reading > 0, partial: !!total && reading > 0 }
})
export function boardOf(all: Widgets): BoardRow[] {
  const row = (dom: string | null): BoardRow => { const cells = cellsOf(all, dom); return { dom, name: dom ? nameOf(dom) : 'No domain', cells, red: cells.filter(c => c.red).length } }
  const stray = row(null)
  return [...DOMAINS.map(d => row(d.id)), ...(stray.cells.some(c => c.total) ? [stray] : [])]
}

const listed = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0] ?? '')
/** The class a widget's slot comes from, in the order the classes stand: the first that has something to say. */
const firstOf = (slots: readonly Slot[]) => slots.find(s => !s.unmeasured) ?? slots[0]!
/** What is in the red, a few words a thing: so many stopped, what is broken, whose round is late. */
function redSaid(ws: readonly Widget[], dom: string | null): string[] {
  const stops = ws.reduce((n, w) => n + (w.stops?.length ?? 0), 0), late = ws.filter(w => w.late)
  const rounds = late.flatMap(w => w.rounds?.filter(r => r.lateMs > 0) ?? []).sort((a, b) => b.lateMs - a.lateMs)
  const named = [...ws.filter(w => w.fault).map(w => `${whose(w, dom)} ${w.fault}`), ...late.filter(w => !w.rounds).map(w => `${whose(w, dom)} late`)]
  return [
    ...(stops ? [`${stops} stopped`] : []), ...(named.length > 3 ? [...named.slice(0, 2), `${named.length - 2} more`] : named),
    ...(rounds.length > 2 ? [`${rounds.length} rounds late, ${rounds[0]!.label}'s the longest`] : rounds.map(r => `${r.label}'s round late`)),
  ]
}
/** The frame's words with every class in it, whoever is chosen. */
export function everyView(all: Widgets, dom: string | null, d: Data, only?: readonly string[]): PageView {
  const by = CLASS_IDS.map(kind => { const { ws, total, reading, dark } = numberOf(all, kind, dom, only); return { kind, ws, total, reading, dark, name: CLASS_BY_ID[kind].name, slots: slotsOf(kind, ws, dom, d) } })
  const what = `${dom ? nameOf(dom) : 'All domains'}, all ${NUMBER[CLASS_IDS.length] ?? CLASS_IDS.length} classes`
  const base = { why: null, big: '', what, refused: CLASS_IDS.flatMap(k => (dom == null ? all[k].refused : [])), widgets: [] }
  if (!by.some(x => x.total)) return { ...base, reading: CLASS_IDS.some(k => all[k].reading.length > 0), say: CLASS_IDS.some(k => all[k].reading.length) ? 'Reading the system.' : 'Nothing is counted here yet.', slots: by[0]!.slots.map(s => slot(s.head, null, '')) }
  const said = (xs: typeof by) => listed(xs.map(x => `${x.name} ${textOf(x.total)}`))
  const red = redSaid(by.flatMap(x => x.ws), dom), short = by.filter(x => x.total?.tone === 'warn')
  const ws = lookAt(by.flatMap(x => x.ws)), bad = by.flatMap(x => x.ws.filter(w => ws.includes(w)).map(w => ({ w, slot: x.slots[0]! })))
  const names = [...new Set(bad.map(x => x.w.name))]
  const sum = (f: (x: (typeof by)[number]) => number) => by.reduce((n, x) => n + f(x), 0), reading = sum(x => x.reading), dark = sum(x => x.dark)
  const left = [reading ? `${reading} still being read` : '', dark ? `${dark} not read` : ''].filter(Boolean).join(', '), none = left ? 'Nothing that was read is in the red' : 'Nothing is in the red'
  return {
    ...base, reading: false, ...(reading ? { partial: true } : {}), what: left ? `${what}, ${left}` : what,
    say: red.length ? `${red.join(', ')}.` : short.length ? `${none}; ${said(short)} ${short.length > 1 ? 'are' : 'is'} short of the goal.` : `${none}.`,
    slots: [
      !bad.length ? slot('Needs a look', 'Nothing', left ? `of what was read; ${left}` : 'nothing here is in the red or short of its goal') : names.length === 1 ? { ...bad[0]!.slot, head: 'Needs a look' } : slot('Needs a look', plural(names.length, 'widget'), names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : listed(names)),
      firstOf(by.map(x => x.slots[1]!)), firstOf(by.map(x => x.slots[2]!)),
    ],
  }
}
const NUMBER: Record<number, string> = { 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six' }

/** The classes a domain's page shows one under another: those something is picked from, else each. */
export const classesShown = (all: Widgets, { dom, only }: Scope): readonly BandKind[] => { const own = only ? CLASS_IDS.filter(k => numberOf(all, k, dom).ws.some(w => only.includes(w.id))) : []; return own.length ? own : CLASS_IDS }
const calledBy = (id: string) => { const p = PLUG_BY_ID.get(id); return p?.tab ?? p?.name ?? id }
/** The frame's words over a page a person made, whose widgets are on it alone (within). */
export function ownView(on: Widgets, d: Data, title: string, widgets: readonly Widget[]): PageView {
  if (!widgets.length) return { why: null, big: '', what: title, refused: [], widgets: [], reading: false, say: 'Nothing is on it yet: find a widget, and it is put here.', slots: [] }
  return { ...everyView(on, null, d), what: title, widgets: [...widgets] }
}
/** The widgets of a scope that could not be read, by name. */
export const unreadIn = (all: Widgets, s: Scope): string[] => (s.every ? CLASS_IDS : [s.kind]).flatMap(k => [
  ...all[k].dark.filter(x => s.dom == null || x.split || x.home === s.dom).map(x => calledBy(x.id)), ...numberOf(all, k, s.dom, s.only).ws.filter(w => w.dark).map(w => (w.value === '–' ? w.name : `${w.name} in part`)),
])
/** What an agent reads at a scope: the words the page shows, its widgets one a line. */
export function scopeText(all: Widgets, s: Scope, view: PageView, at: number | null = null, now = Date.now()): string {
  const head = s.own ? view.what : [s.dom ? nameOf(s.dom) : 'All domains', s.every ? 'all classes' : CLASS_BY_ID[s.kind].name].join(', ')
  const line = (w: Widget) => `- ${w.name}${w.domain && !s.dom ? ` (${nameOf(w.domain)})` : ''}: ${[w.value, w.unit].filter(Boolean).join(w.unit === '%' ? '' : ' ')}${countOf(w) || w.dark ? '' : ', not counted'}. ${(w.dark || !w.whole?.startsWith(w.say.replace(/\.$/, '')) ? w.say : w.whole).replace(/([^.!?])$/, '$1.')}${w.trust ? ` ${w.trust.wrong ? 'Trust: wrong' : `Trust ${w.trust.score}%`}.` : ''}`
  const cls = (k: BandKind) => { const { ws, total: t } = numberOf(all, k, s.dom, s.only); return [`${CLASS_BY_ID[k].name}: ${t ? `${textOf(t)} ${t.what}` : ws.length ? 'not counted' : 'nothing yet'}`, ...ws.map(line)] }
  const gone = unreadIn(all, s), trust = trustIn(all, s)
  const rows = () => boardOf(all).map(r => `${r.name}: ${r.cells.map(c => `${CLASS_BY_ID[c.kind].name} ${textOf(c.total)}${c.red ? ' (in the red)' : ''}`).join(' | ')}`)
  return [
    `${head} (${scopeAddress(s)})${at == null ? '' : `, the oldest read ${ago(Math.max(60, (now - at) / 1000))} old`}${gone.length ? `, ${gone.length} not read: ${gone.join(', ')}` : at == null ? '' : ', all read'}${trust ? `, trust ${trustText(trust)} (${plural(trust.n, 'widget')}, ${trust.whole} at 100%, ${trust.wrong} wrong)` : ''}`, '', view.big ? `${view.big}${view.unit ?? ''}${view.wide ? ` (${view.wide})` : ''} ${view.what}. ${view.say}` : view.say,
    ...view.slots.map(x => `${x.head}: ${x.value}${x.note ? `, ${x.note}` : ''}`), ...[DOMAIN_BY_ID.get(s.dom ?? '')?.about].filter(x => x != null), '',
    ...(!s.every || s.own ? view.widgets.map(line) : s.dom ? classesShown(all, s).flatMap(k => [...cls(k), '']) : rows()),
  ].join('\n').trimEnd()
}
/** The domains with something in the red. */
export const redIn = (rows: readonly BoardRow[]): ReadonlySet<string | null> => new Set(rows.filter(r => r.red).map(r => r.dom))
