import { cn } from '@bifrost/ui'
import { Activity, BookOpen, ChevronDown, Eye, Gauge, Infinity as InfinityIcon, ListChecks, Package, Rocket, Search, ShieldCheck, Users } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { AppearanceMenu } from '@/components/shell/AppearanceMenu'
import { ToolsMenu } from '@/components/ToolsMenu'
import { UserMenu } from '@/components/UserMenu'
import { ConsoleNavBadgeMark, type ConsoleNavBadge } from '@/components/shell/ConsoleNavSlotItem'
import { VERDICT_DOT_COLOR, type VerdictTone } from '@/lib/shell/shellStatusLine'
import { LOOP_MENU, loopMenu, type LoopMenu, type LoopTab } from '@/lib/shell/loopFrame'
import { useJourneyBack } from '@/components/shell/world-journey/journeyTrail'
import { worldLocation } from '@/components/shell/world-journey/location'
import type { ShellLayout } from '@/lib/shell/useShellLayout'
import { useScrolled } from '@/lib/shell/useScrolled'

/*
 * The Loop frame's chrome. Three layers, each in one place: the view (Console, City, Signals,
 * Agents) is the top bar's menu; the menus are the bottom bar on a phone and the side on wider screens; a menu's
 * tabs are one row under the top bar that scrolls sideways and never wraps. On a phone the top bar and the tabs
 * slide away while reading down and come back on the way up.
 */

const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  loop: InfinityIcon, laws: BookOpen, plan: ListChecks, audit: ShieldCheck, crew: Users, work: Rocket, payload: Package, platform: Gauge,
}

const VIEWS = [
  { id: 'console', label: 'Console', href: '#command', note: 'You, on the loop' },
  { id: 'city', label: 'City', href: '#city?look=city', note: 'The system as a city' },
  { id: 'signals', label: 'Signals', href: '#observation', note: 'Readings as they come' },
  { id: 'agents', label: 'Agents', href: '#collaboration', note: 'Who is talking' },
] as const

export type LoopFrameStatus = {
  line: string
  tone: VerdictTone
  env: string | null
  waiting?: ConsoleNavBadge
  healthy?: boolean
  onRefresh: () => void
}

function Sheet({ open, onClose, side, children, label }: { open: boolean; onClose: () => void; side: 'top' | 'bottom'; children: ReactNode; label: string }) {
  // Closes when the place changes or on Escape. The listener is subscribed once per opening and reads the latest
  // onClose from a ref: keyed on onClose (a new function each render), another hashchange listener re-rendering the
  // page mid-dispatch swapped it out, and the swapped-in listener never saw that event.
  const close = useRef(onClose)
  useLayoutEffect(() => { close.current = onClose })
  useEffect(() => {
    if (!open) return
    const shut = () => close.current()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') shut() }
    window.addEventListener('hashchange', shut)
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('hashchange', shut); window.removeEventListener('keydown', key) }
  }, [open])
  if (!open) return null
  return <div className="fixed inset-0 z-40" role="dialog" aria-label={label}>
    <button type="button" aria-label="Close" className="absolute inset-0 border-0 bg-black/30" onClick={onClose} />
    <div className={cn('absolute inset-x-2 rounded-xl border border-[var(--card-border)] bg-card p-2 shadow-lg',
      side === 'top' ? 'top-14' : 'bottom-[calc(5rem+env(safe-area-inset-bottom))]')}>{children}</div>
  </div>
}

const go = (href: string) => { window.location.hash = href }

/**
 * Up while reading down, back on the way up (phone only). Only the reader's own scrolling counts: a scroll the page
 * makes itself (opening a tab, jumping to a row) does not hide the bar.
 */
function useHideOnScroll(enabled: boolean): boolean {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    if (!enabled) { setHidden(false); return }
    let last = window.scrollY
    let touchedAt = 0
    const touched = () => { touchedAt = Date.now() }
    const onScroll = () => {
      const y = window.scrollY
      const byReader = Date.now() - touchedAt < 800
      if (!byReader || y < 120) { setHidden(false); last = y; return }
      if (Math.abs(y - last) < 8) return
      setHidden(y > last)
      last = y
    }
    const show = () => setHidden(false)
    const events = ['touchmove', 'wheel', 'keydown'] as const
    events.forEach(e => window.addEventListener(e, touched, { passive: true }))
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('hashchange', show)
    return () => {
      events.forEach(e => window.removeEventListener(e, touched))
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('hashchange', show)
    }
  }, [enabled])
  return hidden
}

export function LoopTopBar({ menu, tab, status, layout }: { menu: LoopMenu; tab: LoopTab | null; status: LoopFrameStatus; layout: ShellLayout }) {
  const [views, setViews] = useState(false)
  const [more, setMore] = useState(false)
  const hidden = useHideOnScroll(layout === 'tabs')
  const scrolled = useScrolled()
  // The way back, only when you came from another view (the City, Signals, the Agents scene).
  const back = useJourneyBack()
  const backPlace = back ? worldLocation(back.href).place : null
  const showBack = back != null && backPlace != null && backPlace !== 'Console' && backPlace !== 'Communication ledger'
  // The bar and tabs sit on the page's own ground; once the page scrolls, an edge across the whole window (behind the
  // side nav too) dims and blurs what passes under them, fading downwards (opsShell.css, [data-loop-edge]).
  return <div data-loop-chrome data-scrolled={scrolled || undefined} className={cn('sticky top-0 z-30 transition-transform duration-200', hidden && '-translate-y-full')}>
    <div aria-hidden data-loop-edge />
    <div data-loop-bar className="flex h-12 items-center gap-2 px-3">
      {showBack && <a href={back.href} aria-label={`Return to ${backPlace}`} className="inline-flex min-h-11 shrink-0 items-center rounded-[var(--control-radius)] px-1 text-sm text-[var(--primary)] no-underline">‹<span className="ml-1 hidden sm:inline">{backPlace}</span></a>}
      <button type="button" aria-haspopup="dialog" aria-expanded={views} onClick={() => setViews(v => !v)}
        className="inline-flex min-h-11 items-center gap-1 rounded-[var(--control-radius)] border-0 bg-transparent px-1 text-[15px] font-semibold">
        Console <ChevronDown className="size-4" aria-hidden />
      </button>
      {/* On a phone the tabs below already say where you are. */}
      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground"><span className="hidden sm:inline">{tab ? `${menu.label} · ${tab.label}` : menu.label}</span></span>
      <a href="#loop-search" aria-label="Search" className="inline-flex size-11 items-center justify-center rounded-[var(--control-radius)] text-foreground"><Search className="size-5" aria-hidden /></a>
      <button type="button" aria-haspopup="dialog" aria-expanded={more} onClick={() => setMore(v => !v)} title={status.line}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--card-border)] bg-transparent px-2.5 text-xs font-semibold">
        <span className="uppercase">{status.env ?? '…'}</span>
        <span className="size-2 rounded-full" style={{ backgroundColor: VERDICT_DOT_COLOR[status.tone] }} aria-hidden />
        {status.waiting && <ConsoleNavBadgeMark badge={status.waiting} />}
      </button>
      {/* Who you are and signing in: always on the bar, never inside a menu. */}
      <UserMenu opsApiHealthy={status.healthy} onRefresh={status.onRefresh} signIn className="min-h-10" />
    </div>
    <LoopTabsRow menu={menu} tab={tab} />
    <Sheet open={views} onClose={() => setViews(false)} side="top" label="Views">
      <ul className="m-0 flex list-none flex-col p-0">
        {VIEWS.map(v => <li key={v.id}><a href={v.href} onClick={() => setViews(false)} aria-current={v.id === 'console' ? 'page' : undefined}
          className="flex min-h-12 items-center justify-between gap-3 rounded-lg px-3 text-foreground no-underline aria-[current=page]:bg-secondary">
          <span className="font-semibold">{v.label}{v.id === 'console' ? ' ✓' : ''}</span>
          <span className="text-xs text-muted-foreground">{v.id === 'console' && status.waiting ? `${status.waiting.title}` : v.note}</span>
        </a></li>)}
      </ul>
    </Sheet>
    <Sheet open={more} onClose={() => setMore(false)} side="top" label="Status and settings">
      <div className="flex flex-col gap-2 p-2 text-sm">
        <p className="m-0"><span className="font-semibold uppercase">{status.env ?? 'Environment not read yet'}</span> · {status.line}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => { status.onRefresh(); setMore(false) }} className="min-h-11 rounded-[var(--control-radius)] border border-[var(--card-border)] bg-transparent px-3 text-sm">Refresh</button>
          <AppearanceMenu />
          <ToolsMenu />
          <a href="?frame=classic" className="inline-flex min-h-11 items-center px-2 text-sm">Classic frame</a>
        </div>
      </div>
    </Sheet>
  </div>
}

export function LoopTabsRow({ menu, tab }: { menu: LoopMenu; tab: LoopTab | null }) {
  // The open tab is always in view, and an edge fades where more tabs are off screen.
  const ref = useRef<HTMLElement>(null)
  const [more, setMore] = useState({ left: false, right: false })
  useEffect(() => {
    const nav = ref.current
    if (!nav) return
    nav.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
    const sync = () => setMore({ left: nav.scrollLeft > 4, right: nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4 })
    sync()
    nav.addEventListener('scroll', sync, { passive: true })
    // The row's own size, not the window's: fonts loading and the side nav change it too.
    const seen = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null
    seen?.observe(nav)
    return () => { nav.removeEventListener('scroll', sync); seen?.disconnect() }
  }, [menu.id, tab?.href])
  return <div className="relative border-b border-[var(--table-rule)]">
    <nav ref={ref} data-loop-tabs aria-label={`${menu.label} tabs`} className="flex min-w-0 gap-1 overflow-x-auto px-2 [scrollbar-width:none]">
      {menu.tabs.map(t => <a key={t.href} href={t.href} aria-current={tab?.href === t.href ? 'page' : undefined}
        className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 border-transparent px-3 text-sm text-muted-foreground no-underline aria-[current=page]:border-[var(--primary)] aria-[current=page]:font-semibold aria-[current=page]:text-foreground">{t.label}</a>)}
    </nav>
    {more.left && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-[var(--background)] to-transparent" />}
    {more.right && <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 flex w-10 items-center justify-end bg-gradient-to-l from-[var(--background)] to-transparent pr-1 text-muted-foreground">›</span>}
  </div>
}

function MenuButton({ m, on, badge, onClick, wide }: { m: { id: string; label: string }; on: boolean; badge?: ConsoleNavBadge; onClick: () => void; wide?: boolean }) {
  const Icon = m.id === 'observe' ? Eye : ICONS[m.id] ?? Activity
  return <button type="button" onClick={onClick} aria-current={on ? 'page' : undefined} data-loop-menu={m.id}
    className={cn('relative flex items-center rounded-xl border-0 bg-transparent font-semibold',
      // wide: the side nav. A narrow rail (icon over label) on a tablet, icon beside label from 1280.
      wide ? 'min-h-[56px] w-full flex-col justify-center gap-1 px-1 text-[11px] xl:min-h-11 xl:flex-row xl:justify-start xl:gap-3 xl:px-3 xl:text-sm' : 'min-h-[54px] min-w-0 flex-col justify-center gap-1 text-[11px]',
      on ? 'text-primary' : 'text-muted-foreground', on && wide && 'bg-[var(--control-fill)]')}>
    <Icon className={wide ? 'size-5' : 'size-6'} aria-hidden />
    <span className="truncate">{m.label}</span>
    {badge && <span className={wide ? 'absolute right-2 top-1 xl:static xl:ml-auto' : 'absolute left-[calc(50%+6px)] top-1'}><ConsoleNavBadgeMark badge={badge} /></span>}
  </button>
}

const WATCH = LOOP_MENU.filter(m => m.group === 'watch')

/** Phone: Loop, the three menus that take part, and Observe for the four that watch. */
export function LoopBottomBar({ active, waiting }: { active: LoopMenu; waiting?: ConsoleNavBadge }) {
  const [observe, setObserve] = useState(false)
  const [laws, plan, audit, loop] = ['laws', 'plan', 'audit', 'loop'].map(loopMenu)
  const onLoop = active.id === 'loop'
  return <>
    <Sheet open={observe} onClose={() => setObserve(false)} side="bottom" label="Observe">
      <ul className="m-0 flex list-none flex-col p-0">
        {WATCH.map(m => { const Icon = ICONS[m.id]; return <li key={m.id}><a href={m.tabs[0].href} onClick={() => setObserve(false)} aria-current={m.id === active.id ? 'page' : undefined}
          className="flex min-h-12 items-center gap-3 rounded-lg px-3 text-foreground no-underline aria-[current=page]:bg-secondary">
          <Icon className="size-5" /><span className="font-semibold">{m.label}</span><span className="ml-auto truncate text-xs text-muted-foreground">{m.segment}</span>
        </a></li> })}
      </ul>
    </Sheet>
    {/* Floats like the side nav (a glass panel on the page's ground), its left and right edges on the page's gutter,
        so the bar, the tabs, the cards and this bar share one edge (ISSUE-117). */}
    <nav aria-label="Main" data-loop-nav="tabs" className="fixed inset-x-[var(--ops-gutter,16px)] bottom-[max(8px,env(safe-area-inset-bottom))] z-30 grid grid-cols-5 gap-1 rounded-2xl border border-[var(--card-border)] bg-[color-mix(in_srgb,var(--card)_92%,transparent)] px-1 py-1.5 backdrop-blur-xl">
      <MenuButton m={laws} on={active.id === 'laws'} onClick={() => go(laws.tabs[0].href)} />
      <MenuButton m={plan} on={active.id === 'plan'} onClick={() => go(plan.tabs[0].href)} />
      {/* Loop, the whole of the Console, sits in the middle: a round button rising a little out of the bar. */}
      <button type="button" data-loop-menu="loop" aria-current={onLoop ? 'page' : undefined} aria-label={waiting ? `Loop, ${waiting.title}` : 'Loop'} onClick={() => go(loop.tabs[0].href)}
        className="relative -mt-3 flex flex-col items-center justify-start gap-0.5 border-0 bg-transparent p-0 text-[11px] font-semibold text-foreground">
        <span className={cn('flex size-12 items-center justify-center rounded-full shadow-md ring-1 ring-[var(--table-rule)] transition-colors',
          onLoop ? 'bg-[var(--primary)] text-[var(--primary-foreground)]' : 'bg-[color-mix(in_srgb,var(--primary)_22%,var(--card))] text-[var(--primary)]')}>
          <InfinityIcon className="size-6" aria-hidden />
        </span>
        <span className={onLoop ? 'text-primary' : 'text-muted-foreground'}>Loop</span>
        {/* Clear of the 48 px circle (radius 24): at 18 px right of centre its edge is 8 px down, the mark ends above it. */}
        {waiting && <span data-loop-badge className="absolute left-[calc(50%+18px)] -top-2.5"><ConsoleNavBadgeMark badge={waiting} /></span>}
      </button>
      <MenuButton m={audit} on={active.id === 'audit'} onClick={() => go(audit.tabs[0].href)} />
      <MenuButton m={{ id: 'observe', label: 'Observe' }} on={active.group === 'watch'} onClick={() => setObserve(v => !v)} />
    </nav>
  </>
}

/** Tablet and desktop: the menus down the side, in two groups. */
export function LoopSideNav({ active, waiting }: { active: LoopMenu; waiting?: ConsoleNavBadge }) {
  const group = (g: 'take-part' | 'watch', title: string) => <div className="flex flex-col gap-1">
    <p className="m-0 hidden px-3 pt-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground xl:block">{title}</p>
    <hr className="mx-2 my-1 border-[var(--table-rule)] xl:hidden" />
    {LOOP_MENU.filter(m => m.group === g).map(m => <MenuButton key={m.id} wide m={m} on={m.id === active.id} onClick={() => go(m.tabs[0].href)} />)}
  </div>
  // Floats on the same ground as the content (a glass panel, held off the window's edges), above the scroll edge.
  return <nav aria-label="Main" data-loop-nav="side" className="sticky top-2 z-[35] m-2 mr-0 flex h-[calc(100svh-16px)] w-[88px] shrink-0 flex-col gap-1 overflow-y-auto rounded-2xl border border-[var(--card-border)] bg-[color-mix(in_srgb,var(--card)_72%,transparent)] px-2 py-3 backdrop-blur-xl xl:w-[200px]">
    {/* Loop leads the side nav as its own block: the round mark of the phone's bar, the whole Console behind it. */}
    <button type="button" data-loop-menu="loop" aria-current={active.id === 'loop' ? 'page' : undefined} aria-label={waiting ? `Loop, ${waiting.title}` : 'Loop'} onClick={() => go('#command')}
      // Wide: the orb sits in the symbols' column and the words in theirs (orb 24 centred on the 20 px icons at 12 px).
      className={cn('relative flex w-full flex-col items-center gap-1 rounded-2xl border-0 px-1 py-2 text-[11px] font-semibold xl:flex-row xl:gap-[10px] xl:pl-[10px] xl:pr-3 xl:text-sm',
        active.id === 'loop' ? 'bg-[color-mix(in_srgb,var(--primary)_22%,transparent)] text-foreground' : 'bg-[color-mix(in_srgb,var(--primary)_9%,transparent)] text-foreground hover:bg-[color-mix(in_srgb,var(--primary)_16%,transparent)]')}>
      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full shadow-sm xl:size-6', active.id === 'loop' ? 'bg-[var(--primary)] text-[var(--primary-foreground)]' : 'bg-[color-mix(in_srgb,var(--primary)_30%,var(--card))] text-[var(--primary)]')}>
        <InfinityIcon className="size-5 xl:size-4" aria-hidden />
      </span>
      <span className="flex flex-col items-center xl:items-start xl:text-left"><span>Loop</span><span className="hidden text-[11px] font-normal text-muted-foreground xl:inline">The whole loop</span></span>
      {waiting && <span className="absolute right-1.5 top-1.5 xl:static xl:ml-auto"><ConsoleNavBadgeMark badge={waiting} /></span>}
    </button>
    {group('take-part', 'Take part')}
    {group('watch', 'Watch')}
  </nav>
}
