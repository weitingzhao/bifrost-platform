import { DOCK_MAX, type Shortcuts } from '@bifrost/ui'
import { SOURCES, defaultStack, type Scope, type Section, type SourceId } from './inboxModel'

/*
 * What the shell keeps for each viewer (LANE-UIDESIGN shell v5): pins, archived items, each scope's stack of
 * sections, the phone dock's shortcuts and the quick panel, the sidebar (width, side, open) and the panes beside each
 * other. Keyed by the signed-in principal so two people on one browser do not share a layout.
 * Kept in this browser for now: the same viewer on another device starts from the defaults (a store on the platform
 * that follows the viewer is the next step; until then a reset loses nothing that matters).
 */

export const LAYOUT_VERSION = 1
const KEY = 'bifrost.shell.layout'
export const layoutKey = (principal: string | null | undefined): string => `${KEY}.v${LAYOUT_VERSION}:${principal?.trim() || 'guest'}`

/** A shortcut: a page (`view:<href>`), a live item (`id:<item id>`), or one of the shell's own (inbox, search, status). */
export type Shortcut = string
export type Pane = { href: string } | { id: string }

export type ViewerLayout = {
  pins: string[]
  archived: string[]
  stacks: Record<Scope, Section[]>
  /** The phone's shortcuts: up to DOCK_MAX in the dock, the rest behind + (edited with editShortcuts). */
  shortcuts: Shortcuts
  side: { width: number; at: 'left' | 'right'; open: boolean }
  /** Pages open beside the main one, left to right (at most PANES_MAX - 1). */
  panes: Pane[]
  shares: number[]
}

export const SIDE_MIN = 220
export const SIDE_MAX = 480
export const PANES_MAX = 3

export const DEFAULT_LAYOUT: ViewerLayout = {
  pins: [], archived: [], stacks: {},
  shortcuts: { dock: ['inbox', 'search', 'view:#work?section=ci'], behind: [] },
  side: { width: 300, at: 'left', open: true },
  panes: [], shares: [2, 1, 1],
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

function paneOf(v: unknown): Pane | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.id === 'string' && o.id) return { id: o.id }
  if (typeof o.href === 'string' && o.href.startsWith('#')) return { href: o.href }
  return null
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
  const shares = Array.isArray(o.shares) ? o.shares.slice(0, PANES_MAX).map(n => clamp(n, 0.2, 5, 1)) : DEFAULT_LAYOUT.shares
  return {
    pins: strings(o.pins),
    archived: strings(o.archived, 2000),
    stacks,
    shortcuts: shortcutsOf(o.shortcuts),
    side: { width: clamp(side.width, SIDE_MIN, SIDE_MAX, DEFAULT_LAYOUT.side.width), at: side.at === 'right' ? 'right' : 'left', open: side.open !== false },
    panes: Array.isArray(o.panes) ? o.panes.map(paneOf).filter((p): p is Pane => p != null).slice(0, PANES_MAX - 1) : [],
    shares: shares.length === PANES_MAX ? shares : [...DEFAULT_LAYOUT.shares],
  }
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

/* Panes beside the main one (wide screens). The main pane is the address; these are the others, left to right. */
const paneHref = (p: Pane): string | null => ('href' in p ? p.href : null)
/** Open a page beside the main one; already open, nothing changes; full, the last one makes way. */
export function openBeside(l: ViewerLayout, href: string, main: string): ViewerLayout {
  if (!href.startsWith('#') || href === main || l.panes.some(p => paneHref(p) === href)) return l
  const room = PANES_MAX - 1
  return { ...l, panes: [...(l.panes.length < room ? l.panes : l.panes.slice(0, room - 1)), { href }] }
}
export const closePane = (l: ViewerLayout, i: number): ViewerLayout => ({ ...l, panes: l.panes.filter((_, j) => j !== i) })
/** The pane at `i` becomes the main one (the caller moves the address there); the old main takes its place. */
export function swapPane(l: ViewerLayout, i: number, main: string): ViewerLayout {
  if (!l.panes[i]) return l
  return { ...l, panes: l.panes.map((p, j) => (j === i ? { href: main } : p)) }
}
/** The panes' widths as shares (main first), each kept between a fifth and five times the others'. */
export const setShares = (l: ViewerLayout, shares: number[]): ViewerLayout =>
  ({ ...l, shares: Array.from({ length: PANES_MAX }, (_, i) => clamp(shares[i] ?? l.shares[i], 0.2, 5, 1)) })
