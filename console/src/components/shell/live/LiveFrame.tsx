import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  BottomSheet, ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger, FramePane, FrameSection, FrameSidebar, LiveRow, PhoneDock, Popover, PopoverContent, PopoverTrigger,
  RoundButton, ScopeButton, SegmentControl, ShortcutEditor, ShortcutGrid, type FrameTone, type ShortcutItem,
} from '@bifrost/ui'
import {
  Activity, ArrowLeftRight, ChevronDown, Plus, ArrowUpFromLine, Bell, BookOpen, ChevronLeft, Gauge, Infinity as InfinityIcon, ListChecks, MoreHorizontal, Package, PanelLeft, PanelRight,
  GripVertical, Search, ShieldCheck, Users, X, type LucideIcon,
} from 'lucide-react'
import { StatusList, useGlide, type StatusRow } from '@bifrost/ui/frame'
import { statusOfWord } from '@bifrost/ui/city/world'
import { ToolsMenu } from '@/components/ToolsMenu'
import { LIGHTS_ONLY, useDomainStatusObservation } from '@/domains/foundation/observation-access/domainStatus'
import { domainConsoleHref } from '@/domains/owner/city/gen2/content/domainPlaces'
import { UserMenu } from '@/components/UserMenu'
import { useConsoleAppearance, type Appearance } from '@/lib/shell/useConsoleAppearance'
import { whoFromHash } from '@/pages/shell/crew/CrewPage'
import { CrewAround, CrewSidebar, SideNav } from './CrewSidebar'
import '@bifrost/ui/styles/frame'
import './liveFrame.css'
import { LOOP_MENU, WORLD_VIEWS, loopPlaceOf, paneSrc, type LoopMenu } from '@/lib/shell/loopFrame'
import type { VerdictTone } from '@/lib/shell/shellStatusLine'
import {
  NOW, SECTION_CAP, SOURCES, canArchive, fillStack, scopeName, sourcesLeft, waitsIn, type FilledSection, type InboxItem, type Scope, type Tone,
} from '@/lib/shell/inbox/inboxModel'
import { useInbox, useViewerLayout } from '@/lib/shell/inbox/useInbox'
import {
  addSection, archive, closeTab, editSection, editTree, followTab, mergeTab, popOut, moveSection, moveTab, newTab, removeSection, resetStack, setAround, setShortcuts, setSide, stackOf, treeOf,
  AROUND_MAX, AROUND_MIN, SIDE_MAX, SIDE_MIN, TABS_MAX, togglePin,
} from '@/lib/shell/inbox/viewerLayout'
import { MAIN, boxesOf, closeLeaf, leafOf, leaves, mainOf, makeMain, moveLeaf, nearestEdge, setLeafHref, setShare, single, splitLeaf, type Box, type Cut, type Edge, type Leaf } from '@/lib/shell/inbox/splitTree'

/*
 * The live frame (LANE-UIDESIGN shell v5, ?frame=live): the room goes to the page. A glass sidebar lists live
 * things as the viewer's own stack of sections; its scope button holds the menus and their pages; the page sits in
 * a pane. On a phone the list is a sheet behind the scope button and a dock carries the viewer's shortcuts.
 * Parts and look are @bifrost/ui's frame; what is listed, where it goes and what is kept are decided here.
 */

export type LiveFrameStatus = { line: string; tone: VerdictTone; env: string | null; healthy?: boolean; onRefresh: () => void }

/** Each menu's mark: on the switcher, and on a page's shortcut in the phone dock. */
export const MENU_ICON: Record<string, LucideIcon> = {
  loop: InfinityIcon, laws: BookOpen, plan: ListChecks, audit: ShieldCheck, crew: Users, work: ArrowUpFromLine, payload: Package, platform: Gauge,
}

const toneOf = (t: Tone): FrameTone | undefined => (t === '' ? undefined : t)
const go = (href: string) => { window.location.hash = href.replace(/^#/, '') }
/** Crew's page-head views; Activity and Lines fold into the desk and Everyone (anchor design). */
const ago = (iso: string, now: number) => {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  return m < 1 ? 'now' : m < 60 ? `${m} m` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`
}

function useMedia(q: string): boolean {
  const [on, setOn] = useState(() => typeof window === 'undefined' || !window.matchMedia || window.matchMedia(q).matches)
  useEffect(() => {
    if (!window.matchMedia) return
    const m = window.matchMedia(q)
    const change = () => setOn(m.matches)
    m.addEventListener('change', change)
    return () => m.removeEventListener('change', change)
  }, [q])
  return on
}
const useWide = () => useMedia('(min-width: 768px)')
// Crew's right rail docks only where the page keeps room beside two rails; narrower it floats over the page.
const useRoomy = () => useMedia('(min-width: 1200px)')
/** Room for pages side by side: below it the panes beside are kept but not shown, and none is offered. */
export const SPLIT_MIN_PX = 1200
const useRoomToSplit = () => useMedia(`(min-width: ${SPLIT_MIN_PX}px)`)

function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const on = () => setHash(window.location.hash)
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return hash
}

/**
 * The menus and their pages, one step to any page; a number is what waits there. Above them the four views; the
 * menus run across in their groups (Now, then Take part, then Watch).
 */
function Switcher({ scope, hash, items, onPick, withViews = true, goTo = go, catalog = false }: { scope: Scope; hash: string; items: InboxItem[]; onPick: (home: boolean) => void; withViews?: boolean; goTo?: (href: string) => void; catalog?: boolean }) {
  const col = (m: LoopMenu) => {
    const n = waitsIn(items, m.id).length
    const Icon = MENU_ICON[m.id]
    return (
      <div key={m.id} className="live-switch-col" data-frame="switch-col">
        <button type="button" className="live-switch-menu" data-frame="switch-menu" data-rest={m.tabs[0]?.href ?? '#command'} aria-current={!catalog && m.id === scope ? 'true' : undefined} onClick={() => { goTo(m.tabs[0]?.href ?? '#command'); onPick(true) }}>
          {/* Every menu's mark, the same as on its tabs. */}{Icon ? <Icon aria-hidden /> : null}<b>{scopeName(m.id)}</b>{n ? <span className="live-n">{n}</span> : null}
        </button>
        <div className="live-switch-pages" data-frame="switch-pages">
          {m.tabs.map(t => <button key={t.href} type="button" data-frame="switch-page" data-rest={t.href} aria-current={!catalog && t.href === hash ? 'page' : undefined} onClick={() => { goTo(t.href); onPick(false) }}>{t.label}</button>)}
        </div>
      </div>
    )
  }
  // The current menu is listed once, at the top; the grid holds the others. As a catalog (the + of the tabs) every
  // menu sits in the grid and nothing is marked current: each entry is a page to open.
  const group = (g: LoopMenu['group']) => LOOP_MENU.filter(m => m.group === g && (catalog || m.id !== scope))
  const here = catalog ? undefined : LOOP_MENU.find(m => m.id === scope)
  // A bare menu address shows the menu's first page.
  const shown = loopPlaceOf(hash).tab?.href ?? here?.tabs[0]?.href
  return (
    <nav className="live-switch-wrap" aria-label="Menus and pages">
      {/* The menu the viewer is in comes first: its pages, one rest or click away, then the views and the other menus. */}
      {here && here.tabs.length > 1 ? (
        <div className="live-switch-here" role="group" aria-label={`${here.label} pages`} data-glide-box>
          {here.tabs.map(t => <button key={t.href} type="button" data-glide data-frame="switch-page" data-rest={t.href} aria-current={t.href === shown ? 'page' : undefined} onClick={() => { goTo(t.href); onPick(false) }}>{t.label}</button>)}
        </div>
      ) : null}
      {withViews ? <WorldViews /> : null}
      <div className="live-switch">
        {group('home').map(col)}
        <div className="live-switch-grp"><h4>Take part</h4><div className="live-switch-g">{group('take-part').map(col)}</div></div>
        <div className="live-switch-grp"><h4>Watch</h4><div className="live-switch-g">{group('watch').map(col)}</div></div>
      </div>
    </nav>
  )
}

/** The four ways to see the whole system (Console, City, Signals, Agents): a level above the menus, so on a wide
 * screen they sit with the frame's own controls at the top right, not under a menu. */
/** The views, seldom changed: one button naming the current one (Console); the four open from it. */
function ViewsMenu() {
  return (
    <Popover>
      <PopoverTrigger asChild><button type="button" className="live-views-btn" aria-label="View: Console">Console<ChevronDown aria-hidden /></button></PopoverTrigger>
      <PopoverContent align="end" data-glide-box className="live-menu live-views-menu">
        <div role="group" aria-label="Views">
          {WORLD_VIEWS.map(v => (
            <a key={v.id} href={v.href} data-glide aria-current={v.id === 'console' ? 'page' : undefined}><b>{v.label}</b><small>{v.note}</small></a>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function WorldViews() {
  return (
    <div className="live-views" role="group" aria-label="Views" data-glide-box>
      {WORLD_VIEWS.map(v => <a key={v.id} href={v.href} data-glide aria-current={v.id === 'console' ? 'page' : undefined}>{v.label}</a>)}
    </div>
  )
}

/**
 * The + at the end of the tabs: every menu (its landing page) and its pages, laid out at once. A click opens the page
 * in a new tab, or shows the tab it is already open in; nothing moves until then.
 */
/** Every page as one list for the + search: menu, page, its address; a menu's landing page carries the menu's name. */
export function findPages(q: string): { menu: string; page: string; href: string; landing: boolean }[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return LOOP_MENU.flatMap(m => m.tabs.map((t, i) => ({ menu: m.id, page: i === 0 ? scopeName(m.id) : t.label, href: t.href, landing: i === 0, words: `${scopeName(m.id)} ${m.label} ${t.label}`.toLowerCase() })))
    .filter(x => words.every(w => x.words.includes(w)))
    .map(({ words: _w, ...x }) => x)
}

/** Every menu's pages narrowed to the words typed: the + of the tabs and the phone's Go to list the same. */
function FoundPages({ q, onPick }: { q: string; onPick: (href: string) => void }) {
  const found = findPages(q)
  return (
    <div className="live-pick-found" role="listbox" aria-label="Pages found" data-glide-box>
      {found.length ? found.map(x => {
        const Icon = MENU_ICON[x.menu]
        return (
          <button key={x.href} type="button" role="option" aria-selected={false} data-glide data-landing={x.landing ? '' : undefined} onClick={() => onPick(x.href)}>
            {Icon ? <Icon aria-hidden /> : null}<b>{x.page}</b>{x.landing ? null : <small>{scopeName(x.menu)}</small>}
          </button>
        )
      }) : <p className="live-empty">No page matches “{q.trim()}”.</p>}
    </div>
  )
}

/** The phone's Go to: a field to find any page, the tabs the viewer keeps open (on any screen), then every menu.
 * No autofocus: the keyboard would cover the list the viewer came to scroll. */
function PhoneGoTo({ scope, hash, items, tabs, onPick }: { scope: Scope; hash: string; items: InboxItem[]; tabs: string[]; onPick: (home: boolean) => void }) {
  const [q, setQ] = useState('')
  const open = (href: string) => { go(href); onPick(false) }
  const found = findPages(q)
  return (
    <div className="live-sheet">
      <label className="live-pick-search">
        <Search aria-hidden />
        <input
          type="search" placeholder="Find a page" aria-label="Find a page" value={q} onChange={e => setQ(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && found[0]) { e.preventDefault(); open(found[0].href) } }}
        />
      </label>
      {q.trim() ? <FoundPages q={q} onPick={open} /> : (
        <>
          {tabs.length > 1 ? (
            <div className="live-open-tabs" role="group" aria-label="Open tabs">
              {tabs.map(h => {
                const t = tabTitle(h)
                const Icon = t.menu ? MENU_ICON[t.menu] : undefined
                return <button key={h} type="button" aria-current={h === hash ? 'page' : undefined} onClick={() => open(h)}>{Icon ? <Icon aria-hidden /> : null}<span>{t.page}</span></button>
              })}
            </div>
          ) : null}
          <Switcher scope={scope} hash={hash} items={items} onPick={onPick} />
        </>
      )}
    </div>
  )
}

function PagePicker({ scope, hash, items, onPage }: { scope: Scope; hash: string; items: InboxItem[]; onPage: (href: string) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const found = findPages(q)
  const pick = (href: string) => { setOpen(false); setQ(''); onPage(href) }
  return (
    <Popover open={open} onOpenChange={o => { setOpen(o); if (!o) setQ('') }}>
      <PopoverTrigger asChild><button type="button" className="live-tab-new" aria-label="Open a page in a new tab"><Plus aria-hidden /></button></PopoverTrigger>
      <PopoverContent align="start" className="live-switch-pop">
        {/* Typing narrows every menu's pages to one list; Enter opens the first. */}
        <label className="live-pick-search">
          <Search aria-hidden />
          <input
            autoFocus type="search" placeholder="Find a page" aria-label="Find a page" value={q}
            onChange={e => setQ(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && found[0]) { e.preventDefault(); pick(found[0].href) } }}
          />
        </label>
        {q.trim() ? (
          <FoundPages q={q} onPick={pick} />
        ) : (
          <Switcher catalog scope={scope} hash={hash} items={items} onPick={() => setOpen(false)} withViews={false} goTo={onPage} />
        )}
      </PopoverContent>
    </Popover>
  )
}

/** The viewer's look: Light, Dark or the system's. */
function Looks() {
  const { appearance, chooseAppearance } = useConsoleAppearance()
  const LOOKS: [Appearance, string][] = [['dark', 'Dark'], ['light', 'Light'], ['system', 'Auto']]
  return (
    <div className="live-seg" role="group" aria-label="Appearance">
      {LOOKS.map(([k, n]) => <button key={k} type="button" aria-pressed={appearance === k} onClick={() => chooseAppearance(k)}>{n}</button>)}
    </div>
  )
}

const statusToneOf = (t: VerdictTone): FrameTone => (t === 'ok' ? 'ok' : t === 'degraded' ? 'warn' : t === 'failing' ? 'fail' : 'unknown')

/** The environment and how it is: opens Refresh, the look, the external tools and the classic frame. */
const LIST_TONE: Record<string, FrameTone> = { ok: 'ok', warn: 'warn', fail: 'fail' }

/**
 * Each domain's state in the status menu (bifrost-ui StatusList): the map's lights (catalog status, lights only),
 * the word as the platform's overall says it. Reading, not read and older than the scan rounds are said in the note;
 * a failed read keeps the domains it last read, each unknown, never ok and never an empty list.
 */
export function DomainStatusList() {
  const q = useDomainStatusObservation(LIGHTS_ONLY)
  const domains = q.data?.domains ?? []
  const failed = q.error ? (q.error instanceof Error ? q.error.message : String(q.error)) : null
  const rows: StatusRow[] = domains.map(d => {
    const word = failed ? 'unknown' : statusOfWord(d.overall)
    const name = (d as { name?: string }).name || d.id
    return { key: d.id, label: name, word, tone: LIST_TONE[word] ?? 'unknown', onSelect: () => { window.location.hash = domainConsoleHref(d.id) } }
  })
  const note = failed ? `Not read: ${failed}`
    : q.data == null ? 'Reading…'
      : q.data.stale ? `Older than the scan rounds · ${q.data.at ?? 'time not given'}` : undefined
  return <StatusList title="Domains" rows={rows} note={note} />
}

function StatusMenu({ status, compact }: { status: LiveFrameStatus; compact?: boolean }) {
  const tone = statusToneOf(status.tone)
  const head = `${status.env ? `${status.env.toUpperCase()} · ` : ''}${status.line}`
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="live-env" data-tone={tone} title={head} aria-label={`Status: ${head}`}>{compact ? null : <span>{head}</span>}</button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" data-glide-box className="live-menu live-status-menu">
        <h4>{head}</h4>
        <button type="button" data-glide onClick={status.onRefresh}>Refresh</button>
        <DomainStatusList />
        <h4>Appearance</h4>
        <Looks />
        <h4>More</h4>
        <div className="live-menu-row"><ToolsMenu /><span>External tools</span></div>
        <a href="?frame=classic">Classic frame</a>
      </PopoverContent>
    </Popover>
  )
}

/** What waits on the viewer, everywhere: the bell. */
function BellMenu({ items, now, onOpen }: { items: InboxItem[]; now: number; onOpen?: () => void }) {
  const waits = waitsIn(items, NOW)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <RoundButton label={waits.length ? `Inbox, ${waits.length} waiting` : 'Inbox'} badge={waits.length || undefined} badgeTone={waits.some(t => t.tone === 'fail') ? 'fail' : 'warn'}><Bell aria-hidden /></RoundButton>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" data-glide-box className="live-menu live-bell">
        <h4>Inbox</h4>
        {waits.length ? waits.map(t => (
          <button key={t.id} type="button" data-glide onClick={() => { if (t.href) { go(t.href); onOpen?.() } }}><span>{t.title}</span><small>{ago(t.at, now)}</small></button>
        )) : <p className="live-empty">Nothing waits on you</p>}
      </PopoverContent>
    </Popover>
  )
}

type Edit = ReturnType<typeof useViewerLayout>[1]
/** Open a page by cutting the focused part of the page area on that side. */
type Beside = (href: string, edge: Edge) => void

/** What a row carries when dragged onto the page: the address it opens. */
export const DRAG_TYPE = 'application/x-bifrost-href'
/** What a tab carries besides its address: its place in the strip, so a drop into a cut moves the tab, not copies it. */
export const TAB_DRAG = 'application/x-bifrost-tab'
/** What a part of a cut carries besides its address: its leaf, so a drop moves that part (its page is not reloaded). */
export const PART_DRAG = 'application/x-bifrost-part'
const dragFrom = (href: string | undefined) => (href ? {
  draggable: true,
  onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData(DRAG_TYPE, href); e.dataTransfer.effectAllowed = 'copy' },
} : {})

/** Right-click, or a long press on touch: pin, open beside, archive. */
function RowMenu({ item, href, pinned, edit, beside, children }: { item?: InboxItem; href?: string; pinned: boolean; edit: Edit; beside?: Beside; children: ReactNode }) {
  const openTab = (h: string) => { edit(l => newTab(l, h)); go(h) }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        {item ? <ContextMenuItem onSelect={() => edit(l => togglePin(l, item.id))}>{pinned ? 'Unpin' : 'Pin'}</ContextMenuItem> : null}
        {href && beside ? <><ContextMenuItem onSelect={() => beside(href, 'right')}>Open beside</ContextMenuItem><ContextMenuItem onSelect={() => beside(href, 'bottom')}>Open below</ContextMenuItem></> : null}
        {href ? <ContextMenuItem onSelect={() => openTab(href)}>Open in new tab</ContextMenuItem> : null}
        {item && canArchive(item) ? <><ContextMenuSeparator /><ContextMenuItem onSelect={() => edit(l => archive(l, item.id))}>Archive</ContextMenuItem></> : null}
      </ContextMenuContent>
    </ContextMenu>
  )
}

function SectionMenu({ f, scope, edit, index, last }: { f: FilledSection; scope: Scope; edit: Edit; index: number; last: number }) {
  const x = f.section, d = SOURCES[x.src]
  return (
    <Popover>
      <PopoverTrigger asChild>
        <RoundButton label={`${f.name} options`}><MoreHorizontal aria-hidden /></RoundButton>
      </PopoverTrigger>
      <PopoverContent align="end" data-glide-box className="live-menu">
        {d.activeName ? (
          <button type="button" data-glide onClick={() => edit(l => editSection(l, scope, x.id, { mode: x.mode === 'active' ? 'all' : 'active' }))}>
            {x.mode === 'active' ? `Show all (${d.name})` : `Only live (${d.activeName})`}
          </button>
        ) : null}
        <button type="button" data-glide disabled={index === 0} onClick={() => edit(l => moveSection(l, scope, x.id, index - 1))}>Move up</button>
        <button type="button" data-glide disabled={index === last} onClick={() => edit(l => moveSection(l, scope, x.id, index + 1))}>Move down</button>
        <button type="button" data-glide onClick={() => edit(l => removeSection(l, scope, x.id))}>Remove section</button>
      </PopoverContent>
    </Popover>
  )
}

function Sections({ filled, scope, hash, now, pins, edit, onOpen, beside }: { filled: FilledSection[]; scope: Scope; hash: string; now: number; pins: string[]; edit: Edit; onOpen?: () => void; beside?: Beside }) {
  const nav = useContext(SideNav)
  const [more, setMore] = useState<Set<string>>(new Set())
  const left = sourcesLeft(filled.map(f => f.section))
  return (
    <>
      {filled.map((f, i) => {
        const key = `${scope}:${f.section.id}`
        const all = more.has(key)
        const cap = SECTION_CAP
        const rows: ReactNode[] = f.section.src === 'pages'
          ? f.pages.map(t => (
            <RowMenu key={t.href} href={t.href} pinned={false} edit={edit} beside={beside}>
              <LiveRow title={t.label} selected={hash === t.href} onClick={() => { nav(t.href); onOpen?.() }} {...(beside ? dragFrom(t.href) : {})} />
            </RowMenu>
          ))
          : (all ? f.items : f.items.slice(0, cap)).map(t => (
            <RowMenu key={t.id} item={t} href={t.href} pinned={pins.includes(t.id)} edit={edit} beside={beside}>
              <LiveRow
                title={t.title} sub={t.sub} tone={toneOf(t.tone)} face={t.initials}
                trailing={ago(t.at, now)} trailingTone={t.stage === 'need' ? toneOf(t.tone) : undefined}
                selected={t.href != null && hash === t.href}
                aria-description={pins.includes(t.id) ? 'Pinned' : undefined}
                onClick={() => { if (t.href) { nav(t.href); onOpen?.() } }}
                {...(beside ? dragFrom(t.href) : {})}
              />
            </RowMenu>
          ))
        const rest = f.section.src === 'pages' || all ? 0 : f.items.length - cap
        return (
          <FrameSection
            key={f.section.id} title={f.name} count={f.total} open={!f.section.shut}
            onOpenChange={open => edit(l => editSection(l, scope, f.section.id, { shut: !open }))}
            action={<SectionMenu f={f} scope={scope} edit={edit} index={i} last={filled.length - 1} />}
          >
            {rows}
            {rest > 0 ? <button type="button" className="live-more" onClick={() => setMore(s => new Set(s).add(key))}>{rest} more</button> : null}
          </FrameSection>
        )
      })}
      <Popover>
        <PopoverTrigger asChild><button type="button" className="live-add">+ Add section</button></PopoverTrigger>
        <PopoverContent align="start" data-glide-box className="live-menu">
          {left.map(src => <button key={src} type="button" data-glide onClick={() => edit(l => addSection(l, scope, src))}>{SOURCES[src].activeName ?? SOURCES[src].name}</button>)}
          {left.length ? <hr /> : null}
          <button type="button" data-glide onClick={() => edit(l => resetStack(l, scope))}>Reset {scopeName(scope)} to default</button>
        </PopoverContent>
      </Popover>
    </>
  )
}

/** Drag the edge to set the sidebar's width; past the narrow end it folds away. */
function Gutter({ width, side, onWidth, onFold, min = SIDE_MIN, max = SIDE_MAX, label = 'Resize sidebar' }: { width: number; side: 'left' | 'right'; onWidth: (w: number) => void; onFold: () => void; min?: number; max?: number; label?: string }) {
  const start = useRef<{ x: number; w: number } | null>(null)
  return (
    <div
      className="live-gutter" role="separator" aria-orientation="vertical" aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} tabIndex={0}
      onPointerDown={e => { start.current = { x: e.clientX, w: width }; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={e => {
        if (!start.current) return
        const dx = (e.clientX - start.current.x) * (side === 'left' ? 1 : -1)
        onWidth(start.current.w + dx)
      }}
      onPointerUp={e => {
        if (start.current && start.current.w + (e.clientX - start.current.x) * (side === 'left' ? 1 : -1) < min - 50) onFold()
        start.current = null
      }}
      onKeyDown={e => { if (e.key === 'ArrowLeft') onWidth(width - 20); if (e.key === 'ArrowRight') onWidth(width + 20) }}
    />
  )
}

/** A scope's own home: the addresses a phone opens on the list rather than a page. */
export const isHomeAddress = (hash: string): boolean => ['', '#', '#command', '#loop'].includes(hash)

/** A pane's name: its page, or for a card or a question (no page in the menus) what it is. */
export function paneTitle(href: string): string {
  const path = href.replace(/^#/, '').split('?')[0]
  if (path === 'approvals') return 'Card'
  if (path === 'questions') return 'Question'
  const p = loopPlaceOf(href)
  return p.tab?.label ?? p.menu.label
}

/** A tab's name in two levels: every tab carries its menu's icon; a menu's landing page is the menu's name, in bold;
 * any other page is the page's own name. A card or a question has no menu. */
export function tabTitle(href: string): { menu?: string; landing: boolean; page: string } {
  const path = href.replace(/^#/, '').split('?')[0]
  if (path === 'approvals' || path === 'questions') return { landing: false, page: paneTitle(href) }
  const p = loopPlaceOf(href)
  const landing = !p.tab || p.tab.href === p.menu.tabs[0]?.href
  return { menu: p.menu.id, landing, page: landing ? scopeName(p.menu.id) : p.tab!.label }
}

/** A part of the page area other than the main page: the same Console, frameless, in its own frame; it keeps its own
 * address. A press anywhere in it (its frame too) makes it the focused part, which the sidebar follows. */
function BesidePane({ id, href, focused, onSwap, onClose, onMoved, onFocus }: { id: string; href: string; focused: boolean; onSwap: () => void; onClose: () => void; onMoved: (href: string) => void; onFocus: () => void }) {
  const name = paneTitle(href)
  const ref = useRef<HTMLIFrameElement>(null)
  // The frame loads once; afterwards the pane moves by its own address, never by reloading.
  const [src] = useState(() => paneSrc(href))
  const latest = useRef({ href, onMoved, onFocus })
  latest.current = { href, onMoved, onFocus }
  useEffect(() => {
    const frame = ref.current
    if (!frame) return
    let win: Window | null = null
    // A link followed inside the pane moves it; the layout follows so a reload opens it there.
    const moved = () => { const h = win?.location.hash; if (h && h !== latest.current.href) latest.current.onMoved(h) }
    // Presses inside the frame stay in its own document: listen there to know the viewer works in this part.
    const pressed = () => latest.current.onFocus()
    const detach = () => { win?.removeEventListener('hashchange', moved); win?.removeEventListener('pointerdown', pressed) }
    const attach = () => { detach(); win = frame.contentWindow; win?.addEventListener('hashchange', moved); win?.addEventListener('pointerdown', pressed) }
    attach()
    frame.addEventListener('load', attach)
    return () => { frame.removeEventListener('load', attach); detach() }
  }, [])
  // The layout moved the pane (a swap, or a sidebar row chosen while it was focused): take it there.
  useEffect(() => {
    const win = ref.current?.contentWindow
    try { if (win && win.location.pathname === src.split('?')[0] && win.location.hash !== href) win.location.hash = href } catch { /* not loaded yet: src is right */ }
  }, [href, src])
  return (
    <FramePane
      title={name} split focused={focused} className="live-beside"
      leading={(
        // Its grip: drag onto a side of any part to move it there, or onto the tab strip to make it a tab of its own.
        <button
          type="button" className="live-part-grip" aria-label={`Drag to move ${name}`} title="Drag to move" draggable
          onDragStart={e => { e.dataTransfer.setData(DRAG_TYPE, href); e.dataTransfer.setData(PART_DRAG, id); e.dataTransfer.effectAllowed = 'move' }}
        ><GripVertical aria-hidden /></button>
      )}
      controls={<>
        <RoundButton label="Make this the main page" onClick={onSwap}><ArrowLeftRight aria-hidden /></RoundButton>
        <RoundButton label="Close" onClick={onClose}><X aria-hidden /></RoundButton>
      </>}
    >
      <iframe ref={ref} src={src} title={name} className="live-beside-page" />
    </FramePane>
  )
}

/** Between the two halves of a cut, drawn over the page area at the cut's line: drag to share the space; arrows move
 * it by a twentieth. */
function CutGutter({ cut, box, area, onShare }: { cut: Cut; box: Box; area: React.RefObject<HTMLDivElement | null>; onShare: (share: number) => void }) {
  const rect = useRef<DOMRect | null>(null)
  const row = cut.dir === 'row'
  const at = row ? box.x + box.w * cut.share : box.y + box.h * cut.share
  const pct = (v: number) => `${v * 100}%`
  const style = row
    ? { left: `calc(${pct(at)} - 3px)`, top: pct(box.y), height: pct(box.h), width: 6 }
    : { top: `calc(${pct(at)} - 3px)`, left: pct(box.x), width: pct(box.w), height: 6 }
  return (
    <div
      className="live-gutter live-cut-gutter" data-dir={cut.dir} style={style} role="separator" aria-orientation={row ? 'vertical' : 'horizontal'} aria-label="Resize panes"
      aria-valuenow={Math.round(cut.share * 100)} aria-valuemin={15} aria-valuemax={85} tabIndex={0}
      onPointerDown={e => { rect.current = area.current?.getBoundingClientRect() ?? null; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={e => {
        const r = rect.current
        if (!r) return
        onShare(row ? ((e.clientX - r.left) / (r.width || 1) - box.x) / box.w : ((e.clientY - r.top) / (r.height || 1) - box.y) / box.h)
      }}
      onPointerUp={() => { rect.current = null }}
      onKeyDown={e => {
        const d = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -0.05 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 0.05 : 0
        if (d) { e.preventDefault(); onShare(cut.share + d) }
      }}
    />
  )
}

const EDGE_WORDS: Record<Edge, string> = { left: 'Open on the left', right: 'Open on the right', top: 'Open above', bottom: 'Open below' }

/** While a page is dragged, over a whole part: the side nearest the pointer is the one cut, and the half it would take
 * shows before the drop, so a short or narrow part takes a drop on any side as easily as a large one. */
function EdgeDrop({ onDrop }: { onDrop: (edge: Edge, data: DataTransfer) => void }) {
  const [over, setOver] = useState<Edge | null>(null)
  const edgeAt = (e: React.DragEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return nearestEdge((e.clientX - r.left) / (r.width || 1), (e.clientY - r.top) / (r.height || 1))
  }
  return (
    <div
      className="live-edges" data-over={over ?? undefined} aria-label="Drop to cut this part"
      onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(edgeAt(e)) }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) }}
      onDrop={e => { e.preventDefault(); const edge = edgeAt(e); setOver(null); onDrop(edge, e.dataTransfer) }}
    >
      <div className="live-edge-preview" aria-hidden>{over ? EDGE_WORDS[over] : null}</div>
    </div>
  )
}

/** The main pane's tabs, as in a browser: each is one page, the shown one holds the address; + at the end opens
 * another page in a new tab. Always shown, so the strip itself says where the viewer is. */
function Tabs({ layout, edit, hash, onPart }: { layout: ReturnType<typeof useViewerLayout>[0]; edit: Edit; hash: string; onPart: (leafId: string | null) => void }) {
  const [drag, setDrag] = useState<number | null>(null)
  const [catching, setCatching] = useState(false)
  const spring = useRef<number | undefined>(undefined)
  const tabs = layout.tabs.length ? layout.tabs : [hash]
  // A tab cut into several pages reads like any tab, its pages' names in a row ("Lines · Activity · Skills"), so a tab
  // looks the same cut or not; a long row ends in an ellipsis and unfolds on resting; choosing a name focuses that part.
  const others = (i: number) => { const t = layout.trees[i]; return t ? leaves(t).filter(x => x.href !== MAIN) : [] }
  const pick = (i: number) => { edit(l => ({ ...l, tab: i })); go(tabs[i] || '#command') }
  const close = (i: number) => {
    const next = closeTab({ ...layout, tabs }, i)
    edit(() => next)
    if (next.tabs[next.tab] !== hash) go(next.tabs[next.tab] || '#command')
  }
  return (
    <div
      className="live-tabs" role="tablist" aria-label="Open pages" data-catching={catching ? '' : undefined}
      // A part dragged onto the strip leaves its cut and becomes a tab of its own.
      onDragOver={e => { if (e.dataTransfer.types.includes(PART_DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setCatching(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setCatching(false) }}
      onDrop={e => {
        const part = e.dataTransfer.getData(PART_DRAG)
        setCatching(false)
        if (!part) return
        e.preventDefault()
        const leaf = leafOf(layout.trees[layout.tab] ?? { k: 'leaf', id: '', href: '' }, part)
        if (leaf && leaf.href !== MAIN) { edit(l => popOut(l, part)); go(leaf.href) }
      }}
    >
      {tabs.map((t, i) => (
        <div
          key={`${i}:${t}`} role="tab" aria-selected={i === layout.tab} tabIndex={0} className="live-tab" title={others(i).length ? [paneTitle(t), ...others(i).map(x => paneTitle(x.href))].join(' · ') : t}
          draggable onDragStart={e => { setDrag(i); e.dataTransfer.setData(DRAG_TYPE, t); e.dataTransfer.setData(TAB_DRAG, String(i)); e.dataTransfer.effectAllowed = 'copyMove' }}
          onDragOver={e => { if (drag != null) e.preventDefault() }}
          onDrop={e => { if (drag != null) { e.preventDefault(); edit(l => moveTab(l, drag, i)); setDrag(null) } }}
          onDragEnd={() => setDrag(null)}
          // Dragging a page and resting on another tab shows that tab, so the page can be dropped into its cut.
          onDragEnter={e => {
            if (i === layout.tab || !e.dataTransfer.types.includes(DRAG_TYPE)) return
            window.clearTimeout(spring.current)
            spring.current = window.setTimeout(() => pick(i), 450)
          }}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) window.clearTimeout(spring.current) }}
          onClick={() => pick(i)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(i) } }}
          onAuxClick={e => { if (e.button === 1 && tabs.length > 1) close(i) }}
        >
          {(() => {
            const n = tabTitle(t), Icon = n.menu ? MENU_ICON[n.menu] : undefined
            const parts = others(i)
            return (
              <span data-landing={n.landing ? '' : undefined}>
                <span className="live-tab-part" onClick={parts.length ? () => onPart(null) : undefined}>{Icon ? <Icon aria-hidden /> : null}<b>{n.page}</b></span>
                {parts.map(x => (
                  <span key={x.id} className="live-tab-part" data-other title={paneTitle(x.href)} onClick={e => { e.stopPropagation(); pick(i); onPart(x.id) }}>
                    <i aria-hidden>·</i><b>{tabTitle(x.href).page}</b>
                  </span>
                ))}
              </span>
            )
          })()}
          {tabs.length > 1 ? <button type="button" aria-label={`Close ${paneTitle(t)}`} onClick={e => { e.stopPropagation(); close(i) }}><X aria-hidden /></button> : null}
        </div>
      ))}
    </div>
  )
}

export function LiveFrame({ status, children }: { status: LiveFrameStatus; children: ReactNode }) {
  const hash = useHash()
  const wide = useWide()
  const roomy = useRoomy()
  // The gliding hover mark for every menu marked data-glide-box (@bifrost/ui/frame).
  useGlide()
  const room = useRoomToSplit()
  const place = loopPlaceOf(hash)
  const inbox = useInbox()
  const [layout, edit] = useViewerLayout()
  // The shown tab follows the address (a link followed, back and forward).
  useEffect(() => { edit(l => followTab(l, hash)) }, [hash, edit])
  // The tab's page area, cut as the viewer cut it (wide enough screens only), and the part being worked in. The sidebar
  // is the tab's one sidebar: it shows the menu of the focused part, and its rows open there.
  const tree = room ? treeOf(layout) : single()
  const [focus, setFocus] = useState<string | null>(null)
  const focusedLeaf = focus ? leafOf(tree, focus) : undefined
  const aside = focusedLeaf && focusedLeaf.href !== MAIN ? focusedLeaf : null
  const sideHash = aside?.href ?? hash
  const scope = loopPlaceOf(sideHash).menu.id
  const mainScope = place.menu.id
  const now = inbox.readAt || Date.now()
  const pinned = useMemo(() => new Set(layout.pins), [layout.pins])
  const archived = useMemo(() => new Set(layout.archived), [layout.archived])
  const filled = useMemo(() => fillStack(stackOf(layout, scope), inbox.items, scope, { pinned, archived }), [layout, scope, inbox.items, pinned, archived])
  const waits = waitsIn(inbox.items, scope)
  const elsewhere = scope === NOW ? 0 : waitsIn(inbox.items, NOW).length - waits.length
  const [sheet, setSheet] = useState<null | 'switch' | 'quick' | 'edit'>(null)
  const title = paneTitle(hash)
  // A line under the page's large title: on Overview what waits, elsewhere what the menu answers.
  // A firing alert sits in Needs you but is a notice: the count is only what asks for a decision, the same count as
  // the Overview page's own (loopWaitingRows); alerts are named apart (STG design review, 2026-12-03).
  const asks = waits.filter(t => t.kind !== 'alert').length
  const firing = waits.length - asks
  // Crew's ways of looking at the people sit in the page head, not in the sidebar (anchor design, LANE-UIDESIGN).
  // Every menu's pages sit in a row at the top of the page, so a sibling page is one tap away without the menu.
  // The same pages, in the same order, as the menu's own list; a bare address is the menu's first page.
  const crewViews = place.menu.tabs.map(t => ({ value: t.href, label: t.label }))
  const views = crewViews.length > 1 ? (
    <SegmentControl
      className="live-views-seg" ariaLabel={`${place.menu.label} pages`} onChange={go} options={crewViews}
      value={crewViews.some(o => o.value === place.tab?.href) ? place.tab!.href : crewViews[0]?.value ?? ''}
    />
  ) : null
  const [aroundFor, setAroundFor] = useState<string | null>(null)
  // Below 1200px the rail would cover the page, so it opens only when asked for, for that person.
  const [floatFor, setFloatFor] = useState<string | null>(null)
  const subtitle = place.tab?.href === '#command'
    ? [asks === 1 ? '1 thing waits on you' : asks ? `${asks} things wait on you` : 'Nothing waits on you', firing ? `${firing} ${firing === 1 ? 'alert' : 'alerts'} firing` : null].filter(Boolean).join(' · ')
    : place.menu.question
  // On a phone a scope opens on its list; a row pushes its page, Back returns to the list.
  const [home, setHome] = useState(() => isHomeAddress(window.location.hash))
  // A row dragged from the sidebar: the page area offers to open it beside (the pages' own frames would swallow the drop).
  const [dragging, setDragging] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const on = (e: DragEvent) => { if (e.dataTransfer?.types.includes(DRAG_TYPE)) setDragging(true) }
    const off = () => setDragging(false)
    document.addEventListener('dragstart', on)
    document.addEventListener('dragend', off)
    document.addEventListener('drop', off)
    return () => { document.removeEventListener('dragstart', on); document.removeEventListener('dragend', off); document.removeEventListener('drop', off) }
  }, [])
  // ⌘K opens the search, as the sidebar's search row hints.
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); go('#loop-search') } }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
  // ⌘\ shows or hides the sidebar.
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); edit(l => setSide(l, { open: !l.side.open })) } }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [edit])

  // On a phone the dock tucks to its smallest while the viewer reads down a page and comes back on the way up or near
  // the top, as the system's own bars do; a tap on the tucked dock works as on the full one.
  const phoneRef = useRef<HTMLDivElement>(null)
  const [tucked, setTucked] = useState(false)
  useEffect(() => {
    const el = phoneRef.current
    if (wide || !el) return
    // Distance run in one direction, so a smooth scroll's many small steps count as one move.
    const last = new WeakMap<EventTarget, number>()
    let run = 0
    const on = (e: Event) => {
      const t = e.target
      if (!(t instanceof Element) || t.closest('[role="dialog"]')) return
      const y = t.scrollTop, d = y - (last.get(t) ?? y)
      last.set(t, y)
      run = d > 0 === run > 0 ? run + d : d
      if (y < 40 || run < -24) setTucked(false)
      else if (run > 24 && y > 80) setTucked(true)
    }
    el.addEventListener('scroll', on, true)
    return () => el.removeEventListener('scroll', on, true)
  }, [wide, home])
  useEffect(() => { setTucked(false) }, [hash, home])
  const scopeButton = (onClick: () => void) => (
    <ScopeButton label={scopeName(scope)} count={waits.length || undefined} countTone={waits.some(t => t.tone === 'fail') ? 'fail' : 'warn'} onClick={onClick} />
  )
  const account = <UserMenu opsApiHealthy={status.healthy} onRefresh={status.onRefresh} signIn className="live-me" />
  const current = (onOpen?: () => void) => (
    <div className="live-current"><LiveRow title={paneTitle(sideHash)} selected onClick={onOpen} /></div>
  )
  const notes = inbox.missing.length ? `Not read: ${inbox.missing.join(', ')}` : null

  if (!wide) {
    const describe = (key: string): { label: string; icon: ReactNode; onSelect: () => void; from?: string } => {
      if (key === 'inbox') return { label: 'Inbox', icon: <Bell aria-hidden />, onSelect: () => setHome(true) }
      if (key === 'search') return { label: 'Search', icon: <Search aria-hidden />, onSelect: () => go('#loop-search') }
      if (key === 'status') return { label: 'Status', icon: <Activity aria-hidden />, onSelect: status.onRefresh }
      if (key.startsWith('view:')) {
        const href = key.slice(5), p = loopPlaceOf(href)
        const Icon = MENU_ICON[p.menu.id] ?? Activity
        return { label: p.tab?.label ?? p.menu.label, from: scopeName(p.menu.id), icon: <Icon aria-hidden />, onSelect: () => { go(href); setHome(false) } }
      }
      const item = inbox.items.find(t => `id:${t.id}` === key)
      const Icon = item ? MENU_ICON[item.scope] ?? Activity : Activity
      return { label: item?.title ?? 'Gone', icon: <Icon aria-hidden />, onSelect: () => { if (item?.href) { go(item.href); setHome(false) } } }
    }
    const allWaits = waitsIn(inbox.items, NOW)
    const shortcut = (key: string): ShortcutItem => {
      const d = describe(key)
      const badge = key === 'inbox' && allWaits.length ? allWaits.length : undefined
      return { key, label: d.label, icon: d.icon, badge, tone: badge ? (allWaits.some(t => t.tone === 'fail') ? 'fail' : 'warn') : undefined, onSelect: () => { setSheet(null); d.onSelect() } }
    }
    const fixed = ['inbox', 'search', 'status'].filter(k => !layout.shortcuts.dock.includes(k))
    const behind = [...fixed, ...layout.shortcuts.behind.filter(k => !fixed.includes(k))]
    const pageKeys = LOOP_MENU.flatMap(m => m.tabs.map(t => `view:${t.href}`))
    return (
      <div ref={phoneRef} className="live-frame" data-live="phone" data-home={home ? '' : undefined}>
        {home ? (
          <main className="live-home" data-frame="sidebar-sheet">
            <header className="live-large live-home-head">
              <h1>{scopeName(scope)}</h1>
              <span className="live-home-me"><StatusMenu status={status} compact />{account}</span>
            </header>
            {elsewhere > 0 ? <p className="live-elsewhere">+{elsewhere} elsewhere</p> : null}
            {scope === 'crew' ? null : current(() => setHome(false))}
            {scope === 'crew' ? <CrewSidebar hash={hash} onOpen={() => setHome(false)} /> : <Sections filled={filled} scope={scope} hash={hash} now={now} pins={layout.pins} edit={edit} onOpen={() => setHome(false)} />}
            {notes ? <p className="live-empty">{notes}</p> : null}
          </main>
        ) : (
          // One row at the top: Back, then the menu's pages (the chosen one names the page, so no large title repeats
          // it); a menu of one page shows its name in the row instead. The heading stays for screen readers.
          <FramePane
            title={title} className="live-phone-page" data-views={views ? '' : undefined}
            leading={<>
              <RoundButton label={`Back to ${scopeName(scope)}`} onClick={() => setHome(true)}><ChevronLeft aria-hidden /></RoundButton>
              {views ? <div className="live-phone-views">{views}</div> : null}
            </>}
          >
            <h1 className="sr-only">{title}</h1>
            {children}
          </FramePane>
        )}
        {/* The one way around on a phone, on the list and on a page alike: the menu (Go to), the viewer's shortcuts, +. */}
        <PhoneDock
          scope={scopeButton(() => setSheet(s => (s === 'switch' ? null : 'switch')))}
          items={layout.shortcuts.dock.map(shortcut)}
          onMore={() => setSheet(s => (s === 'quick' ? null : 'quick'))}
          moreOpen={sheet === 'quick'}
          collapsed={tucked && sheet == null}
        />
        <BottomSheet open={sheet === 'switch'} onOpenChange={o => setSheet(o ? 'switch' : null)} title="Go to" label="Menus and pages" flush>
          <PhoneGoTo scope={scope} hash={hash} items={inbox.items} tabs={layout.tabs} onPick={h => { setSheet(null); setHome(h) }} />
        </BottomSheet>
        <BottomSheet open={sheet === 'quick'} onOpenChange={o => setSheet(o ? 'quick' : null)} title="Shortcuts" label="Shortcuts">
          <ShortcutGrid items={behind.map(shortcut)} footer={<button type="button" className="live-more" onClick={() => setSheet('edit')}>Edit shortcuts</button>} />
        </BottomSheet>
        <BottomSheet open={sheet === 'edit'} onOpenChange={o => setSheet(o ? 'edit' : null)} title="Edit shortcuts" material="edit">
          <ShortcutEditor
            value={layout.shortcuts} onChange={next => edit(l => setShortcuts(l, next))}
            describe={k => { const d = describe(k); return { label: d.label, from: d.from } }}
            available={[
              { title: 'The shell', keys: ['inbox', 'search', 'status'] },
              { title: 'Pinned', keys: layout.pins.map(id => `id:${id}`) },
              { title: 'Pages', keys: pageKeys },
            ]}
          />
        </BottomSheet>
      </div>
    )
  }

  // The sidebar is always on the left (a right-hand sidebar was a choice nobody needed); one kept as right reads as left.
  const side = { ...layout.side, at: 'left' as const }
  // The + at the end of the tabs: a page already open shows its tab, any other opens in a new one.
  const openPage = (h: string) => {
    const at = layout.tabs.indexOf(h)
    if (at >= 0) edit(l => ({ ...l, tab: at }))
    else edit(l => newTab(l, h))
    go(h)
  }
  const picker = layout.tabs.length < TABS_MAX ? <PagePicker scope={scope} hash={hash} items={inbox.items} onPage={openPage} /> : null
  const open: Beside = (href, edge) => edit(l => editTree(l, t => splitLeaf(t, aside?.id ?? mainOf(t).id, edge, href)))
  const nav = (h: string) => { if (aside) edit(l => editTree(l, t => setLeafHref(t, aside.id, h))); else go(h) }
  const sidebar = side.open ? (
    <FrameSidebar
      side={side.at} width={side.width}
      header={<>
        {/* The sidebar holds the shown tab's menu; its name heads it. Pages open from the + of the tabs. */}
        <h2 className="live-side-scope">{scopeName(scope)}{waits.length ? <span className="live-n">{waits.length}</span> : null}</h2>
        {/* Crew's sidebar search finds people; the global search keeps a round button here. */}
        {scope === 'crew' ? <RoundButton label="Search" onClick={() => go('#loop-search')}><Search aria-hidden /></RoundButton> : null}
        <RoundButton label="Hide sidebar (⌘\)" onClick={() => edit(l => setSide(l, { open: false }))}><PanelLeft aria-hidden /></RoundButton>
      </>}
      onSearch={scope === 'crew' ? undefined : () => go('#loop-search')} searchHint="⌘K"
      footer={<>
        {account}
        <StatusMenu status={status} />
        <BellMenu items={inbox.items} now={now} />
      </>}
    >
      {elsewhere > 0 ? <p className="live-elsewhere">+{elsewhere} elsewhere</p> : null}
      <SideNav.Provider value={nav}>
        {scope === 'crew' ? null : current()}
        {scope === 'crew' ? <CrewSidebar hash={sideHash} onOpen={() => setAroundFor(null)} /> : <Sections filled={filled} scope={scope} hash={sideHash} now={now} pins={layout.pins} edit={edit} beside={room ? open : undefined} />}
      </SideNav.Provider>
      {notes ? <p className="live-empty">{notes}</p> : null}
    </FrameSidebar>
  ) : null
  const gutter = side.open ? <Gutter width={side.width} side={side.at} onWidth={w => edit(l => setSide(l, { width: w }))} onFold={() => edit(l => setSide(l, { open: false }))} /> : null
  const railFor = mainScope === 'crew' && !roomy ? whoFromHash(hash) : null
  const railButton = railFor && floatFor !== railFor
    ? <RoundButton label="Show this person's web" onClick={() => setFloatFor(railFor)}><PanelRight aria-hidden /></RoundButton>
    : null
  const split = tree.k === 'cut'
  // The tabs and the page-wide buttons sit in a row of their own above the page area, outside every part's frame,
  // as a browser's do: the frames hold pages only, and cutting the area never moves the tabs.
  const chrome = (
    <div className="live-chrome">
      {side.open ? null : <RoundButton label="Show sidebar (⌘\)" badge={waits.length || undefined} onClick={() => edit(l => setSide(l, { open: true }))}><PanelLeft aria-hidden /></RoundButton>}
      <Tabs layout={layout} edit={edit} hash={hash} onPart={setFocus} />
      {picker}
      <div className="live-chrome-controls"><ViewsMenu />{railButton}</div>
    </div>
  )
  const mainPane = (
    <FramePane
      // Framed whether the area is cut or not, so the page sits at the same place either way.
      title={title} split focused={split && !aside} className="live-main"
    >
      {/* The tab names the menu and page; the heading names the page. */}
      <header className="live-large live-title"><h1>{title}</h1><p>{subtitle}</p></header>
      {children}
    </FramePane>
  )
  // Every part is drawn at the top level in its box (splitTree boxesOf), in a fixed order: cutting, moving or closing
  // parts moves boxes and never remounts a page, so no page or frame loads again.
  const { leaves: boxes, cuts } = boxesOf(tree)
  const ordered = [...boxes].sort((p, q) => (p.leaf.id < q.leaf.id ? -1 : p.leaf.id > q.leaf.id ? 1 : 0))
  const pct = (v: number) => `${v * 100}%`
  const dropOn = (n: Leaf) => (edge: Edge, data: DataTransfer) => {
    const part = data.getData(PART_DRAG), from = data.getData(TAB_DRAG), h = data.getData(DRAG_TYPE)
    // A part moves; a tab moves in (the shown tab's own is its main page, which moves); a sidebar row opens a page.
    if (part) edit(l => editTree(l, t => moveLeaf(t, part, n.id, edge)))
    else if (from !== '') {
      const i = Number(from)
      if (i === layout.tab) edit(l => editTree(l, t => moveLeaf(t, mainOf(t).id, n.id, edge)))
      else edit(l => mergeTab(l, i, n.id, edge))
    } else if (h && h !== hash) edit(l => editTree(l, t => splitLeaf(t, n.id, edge, h)))
  }
  const pane = (
    <div className="live-stage">
    {chrome}
    <div ref={area} className="live-panes" data-split={split ? '' : undefined} data-dragging={dragging ? '' : undefined}>
      {ordered.map(({ leaf: n, x, y, w, h }) => (
        <div
          key={n.id} className="live-leaf" style={split ? { left: pct(x), top: pct(y), width: pct(w), height: pct(h) } : undefined}
          onPointerDownCapture={() => setFocus(n.href === MAIN ? null : n.id)}
        >
          {n.href === MAIN ? mainPane : (
            <BesidePane
              id={n.id} href={n.href} focused={aside?.id === n.id}
              onFocus={() => setFocus(n.id)}
              onMoved={href => edit(l => editTree(l, t => setLeafHref(t, n.id, href)))}
              onSwap={() => { edit(l => editTree(l, t => makeMain(t, n.id, hash))); setFocus(null); go(n.href) }}
              onClose={() => { edit(l => editTree(l, t => closeLeaf(t, n.id))); if (aside?.id === n.id) setFocus(null) }}
            />
          )}
          {dragging && room ? <EdgeDrop onDrop={dropOn(n)} /> : null}
        </div>
      ))}
      {cuts.map(({ cut, x, y, w, h }) => (
        <CutGutter key={cut.id} cut={cut} box={{ x, y, w, h }} area={area} onShare={v => edit(l => editTree(l, t => setShare(t, cut.id, v)))} />
      ))}
    </div>
    </div>
  )
  const who = mainScope === 'crew' ? whoFromHash(hash) : null
  const aroundGutter = who && roomy && aroundFor !== who
    ? <Gutter side={side.at === 'left' ? 'right' : 'left'} width={layout.around.width} min={AROUND_MIN} max={AROUND_MAX} label="Resize the web around this person"
        onWidth={w => edit(l => setAround(l, w))} onFold={() => setAroundFor(who)} />
    : null
  const around = !who ? null
    : roomy ? (aroundFor !== who ? <CrewAround hash={hash} width={layout.around.width} onClose={() => setAroundFor(who)} /> : null)
    : floatFor === who ? <div className="live-around-float"><CrewAround hash={hash} onClose={() => setFloatFor(null)} /></div> : null
  return (
    <div className="live-frame" data-live="wide" data-side={side.at}>
      {side.at === 'left' ? <>{sidebar}{gutter}{pane}{aroundGutter}{around}</> : <>{around}{aroundGutter}{pane}{gutter}{sidebar}</>}
    </div>
  )
}

export default LiveFrame
