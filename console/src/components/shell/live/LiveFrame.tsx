import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  BottomSheet, ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger, FramePane, FrameSection, FrameSidebar, LiveRow, PhoneDock, Popover, PopoverContent, PopoverTrigger,
  RoundButton, ScopeButton, SegmentControl, ShortcutEditor, ShortcutGrid, type FrameTone, type ShortcutItem,
} from '@bifrost/ui'
import {
  Activity, ArrowLeftRight, ArrowUpFromLine, Bell, BookOpen, ChevronLeft, Gauge, Infinity as InfinityIcon, ListChecks, MoreHorizontal, Package, PanelLeft, PanelRight,
  Search, ShieldCheck, SlidersHorizontal, Users, X, type LucideIcon,
} from 'lucide-react'
import { StatusList, useGlide, useHoverMenu, type StatusRow } from '@bifrost/ui/frame'
import { statusOfWord } from '@bifrost/ui/city/world'
import { ToolsMenu } from '@/components/ToolsMenu'
import { LIGHTS_ONLY, useDomainStatusObservation } from '@/domains/foundation/observation-access/domainStatus'
import { domainConsoleHref } from '@/domains/owner/city/gen2/content/domainPlaces'
import { UserMenu } from '@/components/UserMenu'
import { useConsoleAppearance, type Appearance } from '@/lib/shell/useConsoleAppearance'
import { whoFromHash } from '@/pages/shell/crew/CrewPage'
import { CrewAround, CrewSidebar } from './CrewSidebar'
import '@bifrost/ui/styles/frame'
import './liveFrame.css'
import { LOOP_MENU, WORLD_VIEWS, loopPlaceOf, paneSrc, type LoopMenu } from '@/lib/shell/loopFrame'
import type { VerdictTone } from '@/lib/shell/shellStatusLine'
import {
  NOW, SECTION_CAP, SOURCES, canArchive, fillStack, scopeName, sourcesLeft, waitsIn, type FilledSection, type InboxItem, type Scope, type Tone,
} from '@/lib/shell/inbox/inboxModel'
import { useInbox, useViewerLayout } from '@/lib/shell/inbox/useInbox'
import {
  addSection, archive, closePane, editSection, moveSection, openBeside, removeSection, resetStack, setShares, setShortcuts, setSide, stackOf, swapPane,
  DEFAULT_LAYOUT, SIDE_MAX, SIDE_MIN, togglePin,
} from '@/lib/shell/inbox/viewerLayout'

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
const CREW_VIEWS = new Set(['People', 'Capability', 'Skills & tools', 'References'])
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
function Switcher({ scope, hash, items, onPick }: { scope: Scope; hash: string; items: InboxItem[]; onPick: (home: boolean) => void }) {
  const col = (m: LoopMenu) => {
    const n = waitsIn(items, m.id).length
    const Icon = MENU_ICON[m.id]
    return (
      <div key={m.id} className="live-switch-col" data-frame="switch-col">
        <button type="button" className="live-switch-menu" data-frame="switch-menu" data-rest={m.tabs[0]?.href ?? '#command'} aria-current={m.id === scope ? 'true' : undefined} onClick={() => { go(m.tabs[0]?.href ?? '#command'); onPick(true) }}>
          {m.id === NOW && Icon ? <Icon aria-hidden /> : null}<b>{scopeName(m.id)}</b>{n ? <span className="live-n">{n}</span> : null}
        </button>
        <div className="live-switch-pages" data-frame="switch-pages">
          {m.tabs.map(t => <button key={t.href} type="button" data-frame="switch-page" data-rest={t.href} aria-current={t.href === hash ? 'page' : undefined} onClick={() => { go(t.href); onPick(false) }}>{t.label}</button>)}
        </div>
      </div>
    )
  }
  const group = (g: LoopMenu['group']) => LOOP_MENU.filter(m => m.group === g)
  return (
    <nav className="live-switch-wrap" aria-label="Menus and pages">
      <div className="live-views" role="group" aria-label="Views" data-glide-box>
        {WORLD_VIEWS.map(v => <a key={v.id} href={v.href} data-glide aria-current={v.id === 'console' ? 'page' : undefined}>{v.label}</a>)}
      </div>
      <div className="live-switch">
        {group('home').map(col)}
        <div className="live-switch-grp"><h4>Take part</h4><div className="live-switch-g">{group('take-part').map(col)}</div></div>
        <div className="live-switch-grp"><h4>Watch</h4><div className="live-switch-g">{group('watch').map(col)}</div></div>
      </div>
    </nav>
  )
}

/**
 * The scope button and its switcher. A mouse resting on the button opens it; resting on a page, menu or view goes
 * there with the switcher still up; Escape goes back to where it was opened. Clicks and touch work as before.
 */
function ScopeSwitch({ button, scope, hash, items }: { button: ReactNode; scope: Scope; hash: string; items: InboxItem[] }) {
  const [open, setOpen] = useState(false)
  const back = useRef(hash)
  const change = (next: boolean) => {
    if (next && !open) back.current = window.location.hash || hash
    setOpen(next)
  }
  const hover = useHoverMenu(open, {
    onOpenChange: change,
    onRest: el => { const href = el.dataset.rest; if (href) go(href) },
    onBack: () => go(back.current),
  })
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild {...hover.triggerProps}>{button}</PopoverTrigger>
      <PopoverContent align="start" className="live-switch-pop" {...hover.contentProps}>
        <Switcher scope={scope} hash={hash} items={items} onPick={() => undefined} />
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

/** Where the sidebar sits, whether it shows, and starting over. */
function LayoutMenu({ layout, edit }: { layout: ReturnType<typeof useViewerLayout>[0]; edit: Edit }) {
  return (
    <Popover>
      <PopoverTrigger asChild><RoundButton label="Layout"><SlidersHorizontal aria-hidden /></RoundButton></PopoverTrigger>
      <PopoverContent align="end" data-glide-box className="live-menu">
        <button type="button" data-glide aria-pressed={layout.side.at === 'left'} onClick={() => edit(l => setSide(l, { at: 'left' }))}>Sidebar on the left</button>
        <button type="button" data-glide aria-pressed={layout.side.at === 'right'} onClick={() => edit(l => setSide(l, { at: 'right' }))}>Sidebar on the right</button>
        <button type="button" data-glide onClick={() => edit(l => setSide(l, { open: !l.side.open }))}>{layout.side.open ? 'Hide sidebar (⌘\\)' : 'Show sidebar (⌘\\)'}</button>
        <hr />
        <button type="button" data-glide onClick={() => edit(l => ({ ...DEFAULT_LAYOUT, pins: l.pins, archived: l.archived, shortcuts: l.shortcuts }))}>Reset layout</button>
      </PopoverContent>
    </Popover>
  )
}

type Edit = ReturnType<typeof useViewerLayout>[1]

/** What a row carries when dragged onto the page: the address it opens. */
export const DRAG_TYPE = 'application/x-bifrost-href'
const dragFrom = (href: string | undefined) => (href ? {
  draggable: true,
  onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData(DRAG_TYPE, href); e.dataTransfer.effectAllowed = 'copy' },
} : {})

/** Right-click, or a long press on touch: pin, open beside, archive. */
function RowMenu({ item, href, pinned, edit, beside, children }: { item?: InboxItem; href?: string; pinned: boolean; edit: Edit; beside?: (href: string) => void; children: ReactNode }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        {item ? <ContextMenuItem onSelect={() => edit(l => togglePin(l, item.id))}>{pinned ? 'Unpin' : 'Pin'}</ContextMenuItem> : null}
        {href && beside ? <ContextMenuItem onSelect={() => beside(href)}>Open beside</ContextMenuItem> : null}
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

function Sections({ filled, scope, hash, now, pins, edit, onOpen, beside }: { filled: FilledSection[]; scope: Scope; hash: string; now: number; pins: string[]; edit: Edit; onOpen?: () => void; beside?: (href: string) => void }) {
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
              <LiveRow title={t.label} selected={hash === t.href} onClick={() => { go(t.href); onOpen?.() }} {...(beside ? dragFrom(t.href) : {})} />
            </RowMenu>
          ))
          : (all ? f.items : f.items.slice(0, cap)).map(t => (
            <RowMenu key={t.id} item={t} href={t.href} pinned={pins.includes(t.id)} edit={edit} beside={beside}>
              <LiveRow
                title={t.title} sub={t.sub} tone={toneOf(t.tone)} face={t.initials}
                trailing={ago(t.at, now)} trailingTone={t.stage === 'need' ? toneOf(t.tone) : undefined}
                selected={t.href != null && hash === t.href}
                aria-description={pins.includes(t.id) ? 'Pinned' : undefined}
                onClick={() => { if (t.href) { go(t.href); onOpen?.() } }}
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
function Gutter({ width, side, onWidth, onFold }: { width: number; side: 'left' | 'right'; onWidth: (w: number) => void; onFold: () => void }) {
  const start = useRef<{ x: number; w: number } | null>(null)
  return (
    <div
      className="live-gutter" role="separator" aria-orientation="vertical" aria-label="Resize sidebar" aria-valuemin={SIDE_MIN} aria-valuemax={SIDE_MAX} aria-valuenow={width} tabIndex={0}
      onPointerDown={e => { start.current = { x: e.clientX, w: width }; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={e => {
        if (!start.current) return
        const dx = (e.clientX - start.current.x) * (side === 'left' ? 1 : -1)
        onWidth(start.current.w + dx)
      }}
      onPointerUp={e => {
        if (start.current && start.current.w + (e.clientX - start.current.x) * (side === 'left' ? 1 : -1) < 170) onFold()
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

/** A page beside the main one: the same Console, frameless, in its own frame; it keeps its own address. */
function BesidePane({ href, share, onSwap, onClose, onMoved }: { href: string; share: number; onSwap: () => void; onClose: () => void; onMoved: (href: string) => void }) {
  const name = paneTitle(href)
  const ref = useRef<HTMLIFrameElement>(null)
  // The frame loads once; afterwards the pane moves by its own address, never by reloading.
  const [src] = useState(() => paneSrc(href))
  const latest = useRef({ href, onMoved })
  latest.current = { href, onMoved }
  useEffect(() => {
    const frame = ref.current
    if (!frame) return
    let win: Window | null = null
    // A link followed inside the pane moves it; the layout follows so a reload opens it there.
    const moved = () => { const h = win?.location.hash; if (h && h !== latest.current.href) latest.current.onMoved(h) }
    const attach = () => { win?.removeEventListener('hashchange', moved); win = frame.contentWindow; win?.addEventListener('hashchange', moved) }
    attach()
    frame.addEventListener('load', attach)
    return () => { frame.removeEventListener('load', attach); win?.removeEventListener('hashchange', moved) }
  }, [])
  // The layout moved the pane (a swap): take it there.
  useEffect(() => {
    const win = ref.current?.contentWindow
    try { if (win && win.location.pathname === src.split('?')[0] && win.location.hash !== href) win.location.hash = href } catch { /* not loaded yet: src is right */ }
  }, [href, src])
  return (
    <FramePane
      title={name} split className="live-beside" style={{ flex: share }}
      controls={<>
        <RoundButton label="Make this the main page" onClick={onSwap}><ArrowLeftRight aria-hidden /></RoundButton>
        <RoundButton label="Close" onClick={onClose}><X aria-hidden /></RoundButton>
      </>}
    >
      <iframe ref={ref} src={src} title={name} className="live-beside-page" />
    </FramePane>
  )
}

/** Between two panes: drag to share the width. */
function PaneGutter({ index, shares, onShares }: { index: number; shares: number[]; onShares: (s: number[]) => void }) {
  const start = useRef<{ x: number; total: number; a: number; b: number; px: number } | null>(null)
  return (
    <div
      className="live-gutter live-pane-gutter" role="separator" aria-orientation="vertical" aria-label="Resize panes" tabIndex={0}
      onPointerDown={e => {
        const row = e.currentTarget.parentElement
        start.current = { x: e.clientX, total: shares[index] + shares[index + 1], a: shares[index], b: shares[index + 1], px: row?.clientWidth || 1000 }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e => {
        const s = start.current
        if (!s) return
        const sum = shares.reduce((x, y) => x + y, 0)
        const d = ((e.clientX - s.x) / s.px) * sum
        const a = Math.max(0.2, Math.min(s.total - 0.2, s.a + d))
        onShares(shares.map((v, i) => (i === index ? a : i === index + 1 ? s.total - a : v)))
      }}
      onPointerUp={() => { start.current = null }}
      onKeyDown={e => {
        const d = e.key === 'ArrowLeft' ? -0.1 : e.key === 'ArrowRight' ? 0.1 : 0
        if (d) onShares(shares.map((v, i) => (i === index ? v + d : i === index + 1 ? v - d : v)))
      }}
    />
  )
}

function BesidePaneSlot({ href, index, shares, edit, main }: { href: string; index: number; shares: number[]; edit: Edit; main: string }) {
  const onMoved = useCallback((h: string) => edit(l => ({ ...l, panes: l.panes.map((p, j) => (j === index ? { href: h } : p)) })), [edit, index])
  return (
    <>
      <PaneGutter index={index} shares={shares} onShares={next => edit(l => setShares(l, next))} />
      <BesidePane
        href={href} share={shares[index + 1]} onMoved={onMoved}
        onSwap={() => { edit(l => swapPane(l, index, main)); go(href) }}
        onClose={() => edit(l => closePane(l, index))}
      />
    </>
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
  const scope = place.menu.id
  const inbox = useInbox()
  const [layout, edit] = useViewerLayout()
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
  const crewViews = place.menu.tabs.filter(t => CREW_VIEWS.has(t.label)).map(t => ({ value: t.href, label: t.label }))
  // A bare #crew is People, the first view.
  const views = scope === 'crew' ? (
    <SegmentControl
      className="live-views-seg" ariaLabel="Crew views" onChange={go} options={crewViews}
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
  const [over, setOver] = useState(false)
  useEffect(() => {
    const on = (e: DragEvent) => { if (e.dataTransfer?.types.includes(DRAG_TYPE)) setDragging(true) }
    const off = () => { setDragging(false); setOver(false) }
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

  const scopeButton = (onClick: () => void) => (
    <ScopeButton label={scopeName(scope)} count={waits.length || undefined} countTone={waits.some(t => t.tone === 'fail') ? 'fail' : 'warn'} onClick={onClick} />
  )
  const account = <UserMenu opsApiHealthy={status.healthy} onRefresh={status.onRefresh} signIn className="live-me" />
  const current = (onOpen?: () => void) => (
    <div className="live-current"><LiveRow title={title} selected onClick={onOpen} /></div>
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
      <div className="live-frame" data-live="phone" data-home={home ? '' : undefined}>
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
          <FramePane title={title} leading={<RoundButton label={`Back to ${scopeName(scope)}`} onClick={() => setHome(true)}><ChevronLeft aria-hidden /></RoundButton>}>
            <div className="live-large"><h1>{title}</h1></div>
            {views}
            {children}
          </FramePane>
        )}
        {home ? (
          <PhoneDock
            scope={scopeButton(() => setSheet(s => (s === 'switch' ? null : 'switch')))}
            items={layout.shortcuts.dock.map(shortcut)}
            onMore={() => setSheet(s => (s === 'quick' ? null : 'quick'))}
            moreOpen={sheet === 'quick'}
          />
        ) : null}
        <BottomSheet open={sheet === 'switch'} onOpenChange={o => setSheet(o ? 'switch' : null)} title="Go to" label="Menus and pages" flush>
          <div className="live-sheet">
            <Switcher scope={scope} hash={hash} items={inbox.items} onPick={h => { setSheet(null); setHome(h) }} />
          </div>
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

  const side = layout.side
  const open = (href: string) => edit(l => openBeside(l, href, hash))
  const sidebar = side.open ? (
    <FrameSidebar
      side={side.at} width={side.width}
      header={<>
        <ScopeSwitch button={scopeButton(() => undefined)} scope={scope} hash={hash} items={inbox.items} />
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
      {scope === 'crew' ? null : current()}
      {scope === 'crew' ? <CrewSidebar hash={hash} onOpen={() => setAroundFor(null)} /> : <Sections filled={filled} scope={scope} hash={hash} now={now} pins={layout.pins} edit={edit} beside={room ? open : undefined} />}
      {notes ? <p className="live-empty">{notes}</p> : null}
    </FrameSidebar>
  ) : null
  const gutter = side.open ? <Gutter width={side.width} side={side.at} onWidth={w => edit(l => setSide(l, { width: w }))} onFold={() => edit(l => setSide(l, { open: false }))} /> : null
  const besides = room ? layout.panes.flatMap(p => ('href' in p ? [p.href] : [])) : []
  const railFor = scope === 'crew' && !roomy ? whoFromHash(hash) : null
  const railButton = railFor && floatFor !== railFor
    ? <RoundButton label="Show this person's web" onClick={() => setFloatFor(railFor)}><PanelRight aria-hidden /></RoundButton>
    : null
  const split = besides.length > 0
  const shares = layout.shares
  const pane = (
    <div className="live-panes" data-dragging={dragging ? '' : undefined}>
      <FramePane
        title={title} split={split} focused={split} style={split ? { flex: shares[0] } : undefined}
        leading={side.open ? null : <>
          <RoundButton label="Show sidebar (⌘\)" badge={waits.length || undefined} onClick={() => edit(l => setSide(l, { open: true }))}><PanelLeft aria-hidden /></RoundButton>
          {/* With the sidebar folded the scope button stays at the top left, so every view and menu is still one tap away. */}
          <ScopeSwitch button={scopeButton(() => undefined)} scope={scope} hash={hash} items={inbox.items} />
        </>}
        controls={<>{railButton}<LayoutMenu layout={layout} edit={edit} /></>}
      >
        <header className="live-large live-title"><h1>{title}</h1><p>{subtitle}</p>{views}</header>
        {children}
      </FramePane>
      {besides.map((href, i) => (
        <BesidePaneSlot key={i} href={href} index={i} shares={shares} edit={edit} main={hash} />
      ))}
      {dragging && room ? (
        <div
          className="live-drop" data-over={over ? '' : undefined}
          onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true) }}
          onDragLeave={() => setOver(false)}
          onDrop={e => { e.preventDefault(); const h = e.dataTransfer.getData(DRAG_TYPE); setDragging(false); setOver(false); if (h) open(h) }}
        >
          <span>Open beside</span>
        </div>
      ) : null}
    </div>
  )
  const who = scope === 'crew' ? whoFromHash(hash) : null
  const around = !who ? null
    : roomy ? (aroundFor !== who ? <CrewAround hash={hash} onClose={() => setAroundFor(who)} /> : null)
    : floatFor === who ? <div className="live-around-float"><CrewAround hash={hash} onClose={() => setFloatFor(null)} /></div> : null
  return (
    <div className="live-frame" data-live="wide" data-side={side.at}>
      {side.at === 'left' ? <>{sidebar}{gutter}{pane}{around}</> : <>{around}{pane}{gutter}{sidebar}</>}
    </div>
  )
}

export default LiveFrame
