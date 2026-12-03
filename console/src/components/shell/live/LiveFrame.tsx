import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  BottomSheet, ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger, FramePane, FrameSection, FrameSidebar, LiveRow, PhoneDock, Popover, PopoverContent, PopoverTrigger,
  RoundButton, ScopeButton, ShortcutEditor, ShortcutGrid, type FrameTone, type ShortcutItem,
} from '@bifrost/ui'
import { Activity, ArrowLeftRight, Inbox, MoreHorizontal, PanelLeft, RefreshCw, Search, Star, X } from 'lucide-react'
import '@bifrost/ui/styles/frame'
import './liveFrame.css'
import { LOOP_MENU, loopPlaceOf, paneSrc } from '@/lib/shell/loopFrame'
import type { VerdictTone } from '@/lib/shell/shellStatusLine'
import {
  NOW, SOURCES, canArchive, capOf, fillStack, scopeName, sourcesLeft, waitsIn, type FilledSection, type InboxItem, type Scope, type Tone,
} from '@/lib/shell/inbox/inboxModel'
import { useInbox, useViewerLayout } from '@/lib/shell/inbox/useInbox'
import {
  addSection, archive, closePane, editSection, moveSection, openBeside, removeSection, resetStack, setShares, setShortcuts, setSide, stackOf, swapPane,
  SIDE_MAX, SIDE_MIN, togglePin,
} from '@/lib/shell/inbox/viewerLayout'

/*
 * The live frame (LANE-UIDESIGN shell v5, ?frame=live): the room goes to the page. A glass sidebar lists live
 * things as the viewer's own stack of sections; its scope button holds the menus and their pages; the page sits in
 * a pane. On a phone the list is a sheet behind the scope button and a dock carries the viewer's shortcuts.
 * Parts and look are @bifrost/ui's frame; what is listed, where it goes and what is kept are decided here.
 */

export type LiveFrameStatus = { line: string; tone: VerdictTone; env: string | null; onRefresh: () => void }

const toneOf = (t: Tone): FrameTone | undefined => (t === '' ? undefined : t)
const go = (href: string) => { window.location.hash = href.replace(/^#/, '') }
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

/** The menus and their pages, one step to any page; a number is what waits there. */
function Switcher({ scope, items, onPick }: { scope: Scope; items: InboxItem[]; onPick: () => void }) {
  return (
    <nav className="live-switch" aria-label="Menus and pages">
      {LOOP_MENU.map(m => {
        const n = waitsIn(items, m.id).length
        return (
          <div key={m.id} className="live-switch-col">
            <button type="button" className="live-switch-menu" aria-current={m.id === scope ? 'true' : undefined} onClick={() => { go(m.tabs[0]?.href ?? '#loop'); onPick() }}>
              {scopeName(m.id)}{n ? <span className="live-n">{n}</span> : null}
            </button>
            <div className="live-switch-pages">
              {m.tabs.map(t => <button key={t.href} type="button" onClick={() => { go(t.href); onPick() }}>{t.label}</button>)}
            </div>
          </div>
        )
      })}
    </nav>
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
      <PopoverContent align="end" className="live-menu">
        {d.activeName ? (
          <button type="button" onClick={() => edit(l => editSection(l, scope, x.id, { mode: x.mode === 'active' ? 'all' : 'active' }))}>
            {x.mode === 'active' ? `Show all (${d.name})` : `Only live (${d.activeName})`}
          </button>
        ) : null}
        <button type="button" disabled={index === 0} onClick={() => edit(l => moveSection(l, scope, x.id, index - 1))}>Move up</button>
        <button type="button" disabled={index === last} onClick={() => edit(l => moveSection(l, scope, x.id, index + 1))}>Move down</button>
        <button type="button" onClick={() => edit(l => removeSection(l, scope, x.id))}>Remove section</button>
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
        const cap = capOf(f.section, scope)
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
            {rows.length ? rows : <p className="live-empty">Nothing here now</p>}
            {rest > 0 ? <button type="button" className="live-more" onClick={() => setMore(s => new Set(s).add(key))}>{rest} more</button> : null}
          </FrameSection>
        )
      })}
      <Popover>
        <PopoverTrigger asChild><button type="button" className="live-add">+ Add section</button></PopoverTrigger>
        <PopoverContent align="start" className="live-menu">
          {left.map(src => <button key={src} type="button" onClick={() => edit(l => addSection(l, scope, src))}>{SOURCES[src].activeName ?? SOURCES[src].name}</button>)}
          {left.length ? <hr /> : null}
          <button type="button" onClick={() => edit(l => resetStack(l, scope))}>Reset {scopeName(scope)} to default</button>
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
  const room = useRoomToSplit()
  const place = loopPlaceOf(hash)
  const scope = place.menu.id
  const inbox = useInbox(scope)
  const [layout, edit] = useViewerLayout()
  const now = inbox.readAt || Date.now()
  const pinned = useMemo(() => new Set(layout.pins), [layout.pins])
  const archived = useMemo(() => new Set(layout.archived), [layout.archived])
  const filled = useMemo(() => fillStack(stackOf(layout, scope), inbox.items, scope, { pinned, archived }), [layout, scope, inbox.items, pinned, archived])
  const waits = waitsIn(inbox.items, scope)
  const elsewhere = scope === NOW ? 0 : waitsIn(inbox.items, NOW).length - waits.length
  const [sheet, setSheet] = useState<null | 'list' | 'quick' | 'edit'>(null)
  const title = paneTitle(hash)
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
  // ⌘\ shows or hides the sidebar.
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); edit(l => setSide(l, { open: !l.side.open })) } }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [edit])

  const scopeButton = (onClick: () => void) => (
    <ScopeButton label={scopeName(scope)} count={waits.length || undefined} countTone={waits.some(t => t.tone === 'fail') ? 'fail' : 'warn'} onClick={onClick} />
  )
  const statusTone: FrameTone = status.tone === 'ok' ? 'ok' : status.tone === 'degraded' ? 'warn' : status.tone === 'failing' ? 'fail' : 'unknown'
  const notes = inbox.missing.length ? `Not read: ${inbox.missing.join(', ')}` : null

  if (!wide) {
    const describe = (key: string): { label: string; icon: ReactNode; onSelect: () => void; from?: string } => {
      if (key === 'inbox') return { label: 'Inbox', icon: <Inbox aria-hidden />, onSelect: () => setSheet('list') }
      if (key === 'search') return { label: 'Search', icon: <Search aria-hidden />, onSelect: () => go('#loop-search') }
      if (key === 'status') return { label: 'Status', icon: <Activity aria-hidden />, onSelect: status.onRefresh }
      if (key.startsWith('view:')) {
        const href = key.slice(5), p = loopPlaceOf(href)
        return { label: p.tab?.label ?? p.menu.label, from: scopeName(p.menu.id), icon: <Star aria-hidden />, onSelect: () => go(href) }
      }
      const item = inbox.items.find(t => `id:${t.id}` === key)
      return { label: item?.title ?? 'Gone', icon: <Star aria-hidden />, onSelect: () => { if (item?.href) go(item.href) } }
    }
    const shortcut = (key: string): ShortcutItem => { const d = describe(key); return { key, label: d.label, icon: d.icon, onSelect: () => { setSheet(null); d.onSelect() } } }
    const fixed = ['inbox', 'search', 'status'].filter(k => !layout.shortcuts.dock.includes(k))
    const behind = [...fixed, ...layout.shortcuts.behind.filter(k => !fixed.includes(k))]
    const pageKeys = LOOP_MENU.flatMap(m => m.tabs.map(t => `view:${t.href}`))
    return (
      <div className="live-frame" data-live="phone">
        <FramePane title={title}>
          <div className="live-large"><h1>{title}</h1><span className="live-where">{scopeName(scope)}</span></div>
          {children}
        </FramePane>
        <PhoneDock
          scope={scopeButton(() => setSheet('list'))}
          items={layout.shortcuts.dock.map(shortcut)}
          onMore={() => setSheet(s => (s === 'quick' ? null : 'quick'))}
          moreOpen={sheet === 'quick'}
        />
        <BottomSheet open={sheet === 'list'} onOpenChange={o => setSheet(o ? 'list' : null)} title={scopeName(scope)} label="Sidebar" flush>
          <div className="live-sheet" data-frame="sidebar-sheet">
            <Switcher scope={scope} items={inbox.items} onPick={() => setSheet(null)} />
            {elsewhere > 0 ? <p className="live-elsewhere">+{elsewhere} elsewhere</p> : null}
            <Sections filled={filled} scope={scope} hash={hash} now={now} pins={layout.pins} edit={edit} onOpen={() => setSheet(null)} />
            {notes ? <p className="live-empty">{notes}</p> : null}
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
        <Popover>
          <PopoverTrigger asChild>{scopeButton(() => undefined)}</PopoverTrigger>
          <PopoverContent align="start" className="live-switch-pop"><Switcher scope={scope} items={inbox.items} onPick={() => undefined} /></PopoverContent>
        </Popover>
        <RoundButton label="Hide sidebar (⌘\)" onClick={() => edit(l => setSide(l, { open: false }))}><PanelLeft aria-hidden /></RoundButton>
      </>}
      onSearch={() => go('#loop-search')} searchHint="⌘K"
      footer={<>
        <span className="live-status" data-tone={statusTone}>{status.env ? `${status.env} · ` : ''}{status.line}</span>
        <RoundButton label="Refresh" onClick={status.onRefresh}><RefreshCw aria-hidden /></RoundButton>
        <RoundButton label={side.at === 'left' ? 'Move sidebar right' : 'Move sidebar left'} onClick={() => edit(l => setSide(l, { at: l.side.at === 'left' ? 'right' : 'left' }))}><PanelLeft aria-hidden className={side.at === 'left' ? 'live-flip' : undefined} /></RoundButton>
      </>}
    >
      {elsewhere > 0 ? <p className="live-elsewhere">+{elsewhere} elsewhere</p> : null}
      <Sections filled={filled} scope={scope} hash={hash} now={now} pins={layout.pins} edit={edit} beside={room ? open : undefined} />
      {notes ? <p className="live-empty">{notes}</p> : null}
    </FrameSidebar>
  ) : null
  const gutter = side.open ? <Gutter width={side.width} side={side.at} onWidth={w => edit(l => setSide(l, { width: w }))} onFold={() => edit(l => setSide(l, { open: false }))} /> : null
  const besides = room ? layout.panes.flatMap(p => ('href' in p ? [p.href] : [])) : []
  const split = besides.length > 0
  const shares = layout.shares
  const pane = (
    <div className="live-panes" data-dragging={dragging ? '' : undefined}>
      <FramePane
        title={title} split={split} focused={split} style={split ? { flex: shares[0] } : undefined}
        leading={side.open ? null : <RoundButton label="Show sidebar (⌘\)" badge={waits.length || undefined} onClick={() => edit(l => setSide(l, { open: true }))}><PanelLeft aria-hidden /></RoundButton>}
      >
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
  return (
    <div className="live-frame" data-live="wide" data-side={side.at}>
      {side.at === 'left' ? <>{sidebar}{gutter}{pane}</> : <>{pane}{gutter}{sidebar}</>}
    </div>
  )
}

export default LiveFrame
