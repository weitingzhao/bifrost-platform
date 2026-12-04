import { DOCK_MAX, type Shortcuts } from '@bifrost/ui'
import { SOURCES, defaultStack, type Scope, type Section, type SourceId } from './inboxModel'
import { MAIN, detach, leafOf, parseTree, single, splitLeaf, type Edge, type SplitNode } from './splitTree'

/*
 * What the shell keeps for each viewer (LANE-UIDESIGN shell v5): pins, archived items, each scope's stack of
 * sections, the phone dock's shortcuts and the quick panel, the sidebar (width, side, open), the tabs and each
 * tab's cuts of its page area. Keyed by the signed-in principal so two people on one browser do not share a layout.
 * Kept in this browser for now: the same viewer on another device starts from the defaults (a store on the platform
 * that follows the viewer is the next step; until then a reset loses nothing that matters).
 */

export const LAYOUT_VERSION = 1
const KEY = 'bifrost.shell.layout'
export const layoutKey = (principal: string | null | undefined): string => `${KEY}.v${LAYOUT_VERSION}:${principal?.trim() || 'guest'}`

/** A shortcut: a page (`view:<href>`), a live item (`id:<item id>`), or one of the shell's own (inbox, search, status). */
export type Shortcut = string

export type ViewerLayout = {
  pins: string[]
  archived: string[]
  stacks: Record<Scope, Section[]>
  /** The phone's shortcuts: up to DOCK_MAX in the dock, the rest behind + (edited with editShortcuts). */
  shortcuts: Shortcuts
  side: { width: number; at: 'left' | 'right'; open: boolean }
  /** The right rail's width (Crew's web around a person). */
  around: { width: number }
  /** The main pane's tabs, each an address; `tab` is the one shown (the address follows it). */
  tabs: string[]
  tab: number
  /** Each tab's cuts, by the tabs' order: null is the main page alone (splitTree). */
  trees: (SplitNode | null)[]
}

export const SIDE_MIN = 220
export const SIDE_MAX = 480
export const AROUND_MIN = 260
export const AROUND_MAX = 600
export const TABS_MAX = 12

export const DEFAULT_LAYOUT: ViewerLayout = {
  pins: [], archived: [], stacks: {},
  shortcuts: { dock: ['inbox', 'search', 'view:#work?section=ci'], behind: [] },
  side: { width: 300, at: 'left', open: true },
  around: { width: 320 }, tabs: [], tab: 0, trees: [],
}

const strings = (v: unknown, max = 500): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '').slice(0, max) : [])
const clamp = (n: unknown, lo: number, hi: number, d: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d)

function sectionOf(v: unknown): Section | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.src !== 'string' || !(o.src in SOURCES)) return null
  return {
    id: typeof o.id === 'string' && o.id ? o.id : o.src,
    src: o.src as SourceId,
    from: typeof o.from === 'string' && o.from ? o.from : 'here',
    mode: o.mode === 'all' ? 'all' : 'active',
    shut: o.shut === true,
  }
}

function shortcutsOf(v: unknown): Shortcuts {
  if (!v || typeof v !== 'object') return structuredClone(DEFAULT_LAYOUT.shortcuts)
  const o = v as Record<string, unknown>
  const dock = strings(o.dock, DOCK_MAX)
  return { dock, behind: strings(o.behind, 40).filter(k => !dock.includes(k)) }
}

/** Whatever was kept, made safe: unknown sources dropped, sizes clamped, a missing part from the defaults. */
export function parseLayout(raw: string | null): ViewerLayout {
  if (!raw) return structuredClone(DEFAULT_LAYOUT)
  let o: Record<string, unknown>
  try { o = JSON.parse(raw) as Record<string, unknown> } catch { return structuredClone(DEFAULT_LAYOUT) }
  if (!o || typeof o !== 'object') return structuredClone(DEFAULT_LAYOUT)
  const stacks: Record<Scope, Section[]> = {}
  if (o.stacks && typeof o.stacks === 'object') {
    for (const [s, list] of Object.entries(o.stacks as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue
      const seen = new Set<string>()
      const xs = list.map(sectionOf).filter((x): x is Section => x != null && !seen.has(x.id) && (seen.add(x.id), true))
      if (xs.length) stacks[s] = xs
    }
  }
  const side = (o.side && typeof o.side === 'object' ? o.side : {}) as Record<string, unknown>
  return {
    pins: strings(o.pins),
    archived: strings(o.archived, 2000),
    stacks,
    shortcuts: shortcutsOf(o.shortcuts),
    side: { width: clamp(side.width, SIDE_MIN, SIDE_MAX, DEFAULT_LAYOUT.side.width), at: side.at === 'right' ? 'right' : 'left', open: side.open !== false },
    around: { width: clamp((o.around as Record<string, unknown> | undefined)?.width, AROUND_MIN, AROUND_MAX, DEFAULT_LAYOUT.around.width) },
    ...tabsOf(o.tabs, o.tab, o.trees),
  }
}

function tabsOf(v: unknown, at: unknown, trees: unknown): { tabs: string[]; tab: number; trees: (SplitNode | null)[] } {
  // Dropping a bad tab drops its tree with it, so the two stay in step.
  const raw = Array.isArray(v) ? v.slice(0, TABS_MAX) : []
  const kept = raw.map((t, i) => ({ t, i })).filter((x): x is { t: string; i: number } => typeof x.t === 'string' && x.t.startsWith('#'))
  const ts = Array.isArray(trees) ? trees : []
  const tabs = kept.map(x => x.t)
  return { tabs, tab: tabs.length ? clamp(at, 0, tabs.length - 1, 0) : 0, trees: kept.map(x => parseTree(ts[x.i])) }
}

export function loadLayout(store: Pick<Storage, 'getItem'> | undefined, principal: string | null | undefined): ViewerLayout {
  try { return parseLayout(store?.getItem(layoutKey(principal)) ?? null) } catch { return structuredClone(DEFAULT_LAYOUT) }
}

export function saveLayout(store: Pick<Storage, 'setItem'> | undefined, principal: string | null | undefined, layout: ViewerLayout): void {
  try { store?.setItem(layoutKey(principal), JSON.stringify(layout)) } catch { /* full or blocked storage: the layout lasts this visit */ }
}

/* Edits: each returns a new layout. */
export const stackOf = (l: ViewerLayout, s: Scope): Section[] => l.stacks[s] ?? defaultStack(s)
export const setStack = (l: ViewerLayout, s: Scope, stack: Section[]): ViewerLayout => ({ ...l, stacks: { ...l.stacks, [s]: stack } })
export function resetStack(l: ViewerLayout, s: Scope): ViewerLayout {
  const stacks = { ...l.stacks }
  delete stacks[s]
  return { ...l, stacks }
}
export const editSection = (l: ViewerLayout, s: Scope, id: string, o: Partial<Omit<Section, 'id' | 'src'>>): ViewerLayout =>
  setStack(l, s, stackOf(l, s).map(x => (x.id === id ? { ...x, ...o } : x)))
export function addSection(l: ViewerLayout, s: Scope, src: SourceId): ViewerLayout {
  const stack = stackOf(l, s)
  if (stack.some(x => x.src === src)) return l
  return setStack(l, s, [...stack, { id: src, src, from: 'here', mode: 'active', shut: false }])
}
export const removeSection = (l: ViewerLayout, s: Scope, id: string): ViewerLayout => setStack(l, s, stackOf(l, s).filter(x => x.id !== id))
export function moveSection(l: ViewerLayout, s: Scope, id: string, to: number): ViewerLayout {
  const stack = stackOf(l, s).slice()
  const from = stack.findIndex(x => x.id === id)
  if (from < 0) return l
  const [x] = stack.splice(from, 1)
  stack.splice(Math.max(0, Math.min(stack.length, to)), 0, x)
  return setStack(l, s, stack)
}
export const togglePin = (l: ViewerLayout, id: string): ViewerLayout => ({ ...l, pins: l.pins.includes(id) ? l.pins.filter(x => x !== id) : [id, ...l.pins] })
export const archive = (l: ViewerLayout, id: string): ViewerLayout => (l.archived.includes(id) ? l : { ...l, archived: [id, ...l.archived].slice(0, 2000), pins: l.pins.filter(x => x !== id) })
export const unarchive = (l: ViewerLayout, id: string): ViewerLayout => ({ ...l, archived: l.archived.filter(x => x !== id) })
export const setShortcuts = (l: ViewerLayout, shortcuts: Shortcuts): ViewerLayout => ({ ...l, shortcuts })
export const setSide = (l: ViewerLayout, o: Partial<ViewerLayout['side']>): ViewerLayout => ({ ...l, side: { ...l.side, ...o, width: clamp(o.width ?? l.side.width, SIDE_MIN, SIDE_MAX, l.side.width) } })

/* The shown tab's cuts (wide screens): the main page is the address, every other leaf a page of its own. */
export const treeOf = (l: ViewerLayout): SplitNode => l.trees[l.tab] ?? single()
/** Change the shown tab's cuts; a tree back to the main alone is kept as null. */
export function editTree(l: ViewerLayout, f: (t: SplitNode) => SplitNode): ViewerLayout {
  if (!l.tabs.length) return l
  const next = f(treeOf(l))
  const trees = l.tabs.map((_, i) => l.trees[i] ?? null)
  trees[l.tab] = next.k === 'leaf' ? null : next
  return { ...l, trees }
}

/** A tab dragged into the shown tab's page area: its page cuts the part it was dropped on, and the tab closes, so one
 * page is never both a tab and a part of another. The shown tab itself, or a page already in this tab, changes nothing. */
export function mergeTab(l: ViewerLayout, from: number, leafId: string, edge: Edge): ViewerLayout {
  if (from === l.tab || from < 0 || from >= l.tabs.length) return l
  const t = treeOf(l)
  const next = splitLeaf(t, leafId, edge, l.tabs[from])
  if (next === t) return l
  const cut = editTree(l, () => next)
  return { ...cut, tabs: cut.tabs.filter((_, i) => i !== from), trees: cut.trees.filter((_, i) => i !== from), tab: from < l.tab ? l.tab - 1 : l.tab }
}

/** A part of the shown tab dragged onto the tab strip: it leaves the cut and opens as its own tab, after the shown one
 * (the caller moves the address there). The main page stays: its tab is already its own. */
export function popOut(l: ViewerLayout, leafId: string): ViewerLayout {
  const leaf = leafOf(treeOf(l), leafId)
  if (!leaf || leaf.href === MAIN || l.tabs.length >= TABS_MAX) return l
  const out = editTree(l, t => detach(t, leafId).rest ?? single())
  const at = out.tab + 1
  return { ...out, tabs: [...out.tabs.slice(0, at), leaf.href, ...out.tabs.slice(at)], trees: [...out.trees.slice(0, at), null, ...out.trees.slice(at)], tab: at }
}

export const setAround = (l: ViewerLayout, width: number): ViewerLayout => ({ ...l, around: { width: clamp(width, AROUND_MIN, AROUND_MAX, l.around.width) } })

/* Tabs on the main pane. The address is the shown tab: moving within a tab changes that tab, as in a browser. */

/** The address moved: the shown tab follows it, or the tab already holding that address is shown. */
export function followTab(l: ViewerLayout, hash: string): ViewerLayout {
  if (l.tabs.length === 0) return { ...l, tabs: [hash], tab: 0, trees: [null] }
  if (l.tabs[l.tab] === hash) return l
  const at = l.tabs.indexOf(hash)
  if (at >= 0) return { ...l, tab: at }
  return { ...l, tabs: l.tabs.map((t, i) => (i === l.tab ? hash : t)) }
}

/** A new tab right after the shown one, shown at once (the caller moves the address there); full, nothing changes. */
export function newTab(l: ViewerLayout, href: string): ViewerLayout {
  if (l.tabs.length >= TABS_MAX) return l
  const tabs = l.tabs.length ? l.tabs : [href]
  const at = l.tabs.length ? l.tab + 1 : 0
  const trees = l.tabs.map((_, i) => l.trees[i] ?? null)
  return { ...l, tabs: l.tabs.length ? [...tabs.slice(0, at), href, ...tabs.slice(at)] : tabs, tab: at, trees: l.tabs.length ? [...trees.slice(0, at), null, ...trees.slice(at)] : [null] }
}

/** Close a tab; the one shown after is its right neighbour, else its left (the caller moves the address there). */
export function closeTab(l: ViewerLayout, i: number): ViewerLayout {
  if (i < 0 || i >= l.tabs.length || l.tabs.length === 1) return l
  const tabs = l.tabs.filter((_, j) => j !== i)
  const tab = i < l.tab ? l.tab - 1 : i === l.tab ? Math.min(i, tabs.length - 1) : l.tab
  return { ...l, tabs, tab, trees: l.tabs.map((_, j) => l.trees[j] ?? null).filter((_, j) => j !== i) }
}

/** Move a tab to another place in the strip, keeping the same one shown. */
export function moveTab(l: ViewerLayout, from: number, to: number): ViewerLayout {
  if (from === to || from < 0 || from >= l.tabs.length) return l
  const order = l.tabs.map((_, i) => i)
  const [t] = order.splice(from, 1)
  order.splice(Math.max(0, Math.min(order.length, to)), 0, t)
  return { ...l, tabs: order.map(i => l.tabs[i]), tab: order.indexOf(l.tab), trees: order.map(i => l.trees[i] ?? null) }
}
