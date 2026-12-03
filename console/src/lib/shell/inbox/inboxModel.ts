import { LOOP_MENU, type LoopTab } from '@/lib/shell/loopFrame'

/*
 * The live list of the shell (LANE-UIDESIGN shell v5): every live thing is one item with a kind and the scope it
 * belongs to; the sidebar is a stack of sections, each a saved view of one kind of thing (where from, live only or
 * all). The scope bar only changes which scope the stack reads; the scopes and their pages are the Loop menu.
 * Pure: the reads become items elsewhere (inboxFromReads), the viewer's stacks are kept elsewhere (viewerLayout).
 */

/** A scope is a Loop menu id; 'loop' is Now (everything). */
export type Scope = string
export const NOW: Scope = 'loop'
export const SCOPES: readonly Scope[] = LOOP_MENU.map(m => m.id)
export const scopeName = (s: Scope): string => (s === NOW ? 'Now' : LOOP_MENU.find(m => m.id === s)?.label ?? s)
/** The standing pages of a scope: the Loop menu's tabs, rows in the Pages section. */
export const pagesOf = (s: Scope): readonly LoopTab[] => LOOP_MENU.find(m => m.id === s)?.tabs ?? []

export type ItemKind = 'card' | 'question' | 'alert' | 'line' | 'release' | 'work' | 'law' | 'audit'
/** Where an item stands: waiting on the viewer, moving, next up, asleep, recently touched, or finished. */
export type ItemStage = 'need' | 'moving' | 'next' | 'asleep' | 'recent' | 'done'
export type Tone = 'ok' | 'warn' | 'fail' | 'run' | ''

export type InboxItem = {
  /** Unique across kinds: `<kind>:<source id>`. */
  id: string
  kind: ItemKind
  scope: Scope
  stage: ItemStage
  title: string
  sub: string
  /** When it last changed (ISO); orders a section, newest first. */
  at: string
  tone: Tone
  /** Where its full page is (a Console hash). */
  href?: string
  /** For a person: the letters on the face. */
  initials?: string
}

export type SourceId = 'need' | 'pin' | 'agents' | 'releases' | 'plan' | 'cards' | 'alerts' | 'laws' | 'moving' | 'pages' | 'recent' | 'done'
/** A section: which source, where from ('here' = the scope being read, or another scope, or 'all'), live only or all. */
export type Section = { id: string; src: SourceId; from: 'here' | 'all' | Scope; mode: 'active' | 'all'; shut: boolean }

type Source = { name: string; activeName?: string; is?: (t: InboxItem, pinned: ReadonlySet<string>) => boolean; active?: (t: InboxItem) => boolean }
const live = (t: InboxItem) => t.stage !== 'done'
export const SOURCES: Record<SourceId, Source> = {
  need: { name: 'Needs you', is: t => t.stage === 'need' },
  pin: { name: 'Pinned', is: (t, pinned) => pinned.has(t.id) },
  agents: { name: 'Agents', activeName: 'Working now', is: t => t.kind === 'line', active: t => t.tone === 'run' },
  releases: { name: 'Releases', activeName: 'Releasing', is: t => t.kind === 'release', active: live },
  plan: { name: 'Plan, all', activeName: 'Plan', is: t => t.kind === 'work', active: live },
  cards: { name: 'Decisions, all', activeName: 'Decisions', is: t => t.kind === 'card' || t.kind === 'question', active: live },
  alerts: { name: 'Alerts', activeName: 'Firing', is: t => t.kind === 'alert', active: live },
  laws: { name: 'Laws', is: t => t.kind === 'law' },
  moving: { name: 'Moving', is: t => t.stage === 'moving' },
  pages: { name: 'Pages' },
  recent: { name: 'Recent', is: t => t.stage === 'recent' },
  done: { name: 'Done', is: t => t.stage === 'done' },
}
/** Moving and Recent are "the rest": what another section already lists is not listed again there. */
const REST: ReadonlySet<SourceId> = new Set(['moving', 'recent'])
/** Rows a section shows before "N more". */
export const SECTION_CAP = 6
/** On Crew the people are the page's own list, like a list of sessions: all of them, no "N more". */
export const capOf = (x: Section, s: Scope): number => (s === 'crew' && x.src === 'agents' ? Infinity : SECTION_CAP)

export const section = (src: SourceId, o: Partial<Section> = {}): Section => ({ id: src, src, from: 'here', mode: 'active', shut: src === 'done', ...o })

/** Each scope's stack until the viewer changes it. */
export function defaultStack(s: Scope): Section[] {
  if (s === NOW) return [section('need'), section('agents'), section('releases'), section('pin'), section('plan'), section('pages', { shut: true }), section('recent'), section('done')]
  if (s === 'crew') return [section('need'), section('pin'), section('agents', { mode: 'all' }), section('pages'), section('done')]
  if (s === 'plan') return [section('need'), section('pin'), section('plan'), section('pages'), section('recent'), section('done')]
  return [section('need'), section('pin'), section('moving'), section('pages'), section('recent'), section('done')]
}

const fromOf = (x: Section, s: Scope): Scope => (x.from === 'here' ? s : x.from === 'all' ? NOW : x.from)

/** A section's title: from another scope it says which (the Pages of the scope being read need no suffix). */
export function sectionName(x: Section, s: Scope): string {
  const d = SOURCES[x.src]
  const base = d.activeName && x.mode === 'active' ? d.activeName : d.name
  if (x.from === 'here' || x.from === s) return base
  return `${base} · ${x.from === 'all' ? 'everywhere' : scopeName(x.from)}`
}

export type FilledSection = { section: Section; name: string; items: InboxItem[]; pages: readonly LoopTab[]; total: number }

/** The stack filled from the items: archived ones left out, each section newest first, Moving and Recent only what no other section claims. */
export function fillStack(stack: readonly Section[], items: readonly InboxItem[], s: Scope, viewer: { pinned: ReadonlySet<string>; archived: ReadonlySet<string> }): FilledSection[] {
  const shown = items.filter(t => !viewer.archived.has(t.id)).slice().sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const match = (x: Section): InboxItem[] => {
    const d = SOURCES[x.src], f = fromOf(x, s)
    if (!d.is) return []
    return shown.filter(t => (f === NOW || t.scope === f) && d.is!(t, viewer.pinned) && (x.mode === 'all' || !d.active || d.active(t)))
  }
  const claimed = new Set(stack.filter(x => !REST.has(x.src)).flatMap(x => match(x).map(t => t.id)))
  return stack.map(x => {
    if (x.src === 'pages') {
      const pages = pagesOf(fromOf(x, s))
      return { section: x, name: sectionName(x, s), items: [], pages, total: pages.length }
    }
    const list = match(x).filter(t => !REST.has(x.src) || !claimed.has(t.id))
    return { section: x, name: sectionName(x, s), items: list, pages: [], total: list.length }
  })
}

/** What waits on the viewer in a scope (Now: everywhere): the scope button's number. */
export const waitsIn = (items: readonly InboxItem[], s: Scope): InboxItem[] => items.filter(t => t.stage === 'need' && (s === NOW || t.scope === s))

/** Only finished things can be archived: a firing alert or an undecided card cannot. */
export const canArchive = (t: InboxItem): boolean => t.stage === 'done'

/** Sources not yet in a stack: the "Add section" menu. */
export const sourcesLeft = (stack: readonly Section[]): SourceId[] => (Object.keys(SOURCES) as SourceId[]).filter(k => !stack.some(x => x.src === k))
