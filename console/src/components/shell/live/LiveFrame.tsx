import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  BottomSheet, FramePane, FrameSection, FrameSidebar, LiveRow, PhoneDock, Popover, PopoverContent, PopoverTrigger,
  RoundButton, ScopeButton, ShortcutEditor, ShortcutGrid, type FrameTone, type ShortcutItem,
} from '@bifrost/ui'
import { Activity, Inbox, MoreHorizontal, PanelLeft, RefreshCw, Search, Star } from 'lucide-react'
import '@bifrost/ui/styles/frame'
import './liveFrame.css'
import { LOOP_MENU, loopPlaceOf } from '@/lib/shell/loopFrame'
import type { VerdictTone } from '@/lib/shell/shellStatusLine'
import {
  NOW, SECTION_CAP, SOURCES, fillStack, scopeName, sourcesLeft, waitsIn, type FilledSection, type InboxItem, type Scope, type Tone,
} from '@/lib/shell/inbox/inboxModel'
import { useInbox, useViewerLayout } from '@/lib/shell/inbox/useInbox'
import {
  addSection, editSection, moveSection, removeSection, resetStack, setShortcuts, setSide, stackOf, SIDE_MAX, SIDE_MIN, togglePin,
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

function useWide(): boolean {
  const q = '(min-width: 768px)'
  const [wide, setWide] = useState(() => typeof window === 'undefined' || !window.matchMedia || window.matchMedia(q).matches)
  useEffect(() => {
    if (!window.matchMedia) return
    const m = window.matchMedia(q)
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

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

function Sections({ filled, scope, hash, now, pins, edit, onOpen }: { filled: FilledSection[]; scope: Scope; hash: string; now: number; pins: string[]; edit: Edit; onOpen?: () => void }) {
  const [more, setMore] = useState<Set<string>>(new Set())
  const left = sourcesLeft(filled.map(f => f.section))
  return (
    <>
      {filled.map((f, i) => {
        const key = `${scope}:${f.section.id}`
        const all = more.has(key)
        const rows: ReactNode[] = f.section.src === 'pages'
          ? f.pages.map(t => <LiveRow key={t.href} title={t.label} selected={hash === t.href} onClick={() => { go(t.href); onOpen?.() }} />)
          : (all ? f.items : f.items.slice(0, SECTION_CAP)).map(t => (
            <LiveRow
              key={t.id} title={t.title} sub={t.sub} tone={toneOf(t.tone)} face={t.initials}
              trailing={ago(t.at, now)} trailingTone={t.stage === 'need' ? toneOf(t.tone) : undefined}
              selected={t.href != null && hash === t.href}
              aria-description={pins.includes(t.id) ? 'Pinned' : undefined}
              onClick={() => { if (t.href) { go(t.href); onOpen?.() } }}
              onContextMenu={e => { e.preventDefault(); edit(l => togglePin(l, t.id)) }}
            />
          ))
        const rest = f.section.src === 'pages' || all ? 0 : f.items.length - SECTION_CAP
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

export function LiveFrame({ status, children }: { status: LiveFrameStatus; children: ReactNode }) {
  const hash = useHash()
  const wide = useWide()
  const inbox = useInbox()
  const [layout, edit] = useViewerLayout()
  const place = loopPlaceOf(hash)
  const scope = place.menu.id
  const now = inbox.readAt || Date.now()
  const pinned = useMemo(() => new Set(layout.pins), [layout.pins])
  const archived = useMemo(() => new Set(layout.archived), [layout.archived])
  const filled = useMemo(() => fillStack(stackOf(layout, scope), inbox.items, scope, { pinned, archived }), [layout, scope, inbox.items, pinned, archived])
  const waits = waitsIn(inbox.items, scope)
  const elsewhere = scope === NOW ? 0 : waitsIn(inbox.items, NOW).length - waits.length
  const [sheet, setSheet] = useState<null | 'list' | 'quick' | 'edit'>(null)
  const title = place.tab?.label ?? place.menu.label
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
        <BottomSheet open={sheet === 'list'} onOpenChange={o => setSheet(o ? 'list' : null)} title={scopeName(scope)} label="Live list" flush>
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
      <Sections filled={filled} scope={scope} hash={hash} now={now} pins={layout.pins} edit={edit} />
      {notes ? <p className="live-empty">{notes}</p> : null}
    </FrameSidebar>
  ) : null
  const gutter = side.open ? <Gutter width={side.width} side={side.at} onWidth={w => edit(l => setSide(l, { width: w }))} onFold={() => edit(l => setSide(l, { open: false }))} /> : null
  const pane = (
    <FramePane
      title={title}
      leading={side.open ? null : <RoundButton label="Show sidebar (⌘\)" badge={waits.length || undefined} onClick={() => edit(l => setSide(l, { open: true }))}><PanelLeft aria-hidden /></RoundButton>}
    >
      {children}
    </FramePane>
  )
  return (
    <div className="live-frame" data-live="wide" data-side={side.at}>
      {side.at === 'left' ? <>{sidebar}{gutter}{pane}</> : <>{pane}{gutter}{sidebar}</>}
    </div>
  )
}

export default LiveFrame
