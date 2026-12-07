import { isBriefHash } from '@/pages/brief/briefSpec'
import { WorldJourney } from '@/components/shell/world-journey/WorldJourney'
import { worldLocation } from '@/components/shell/world-journey/location'
import { usePublishFrameWaiting } from '@/lib/shell/frameWaiting'
import { useEngineEpochReset } from '@/lib/shell/engineEpoch'
import { registerContextAdapters } from '@/lib/shell/contextAdapters'
import { useIdleReloadWhenStale } from '@/lib/shell/newVersion'
import { PageShell, SidebarInset, SidebarProvider, TooltipProvider, cn } from '@bifrost/ui'
import { Suspense, lazy, useCallback, useEffect, useState, type ComponentType } from 'react'
import { ConsoleHeader, type HeaderBack, type HeaderLooks } from '@/components/ConsoleHeader'
import { cityHref, ledgerHref, readCityQuery } from '@/domains/owner/city/gen2/content/looks'
import { ConsoleSidebar } from '@/components/ConsoleSidebar'
import { EntryRail, EntryTabBar, type EntryNavProps } from '@/components/shell/EntryNav'
import { DomainNav } from '@/components/shell/DomainNav'
import { MorePage } from '@/components/shell/MorePage'
import { useShellStatusLine } from '@/domains/foundation/shell/useShellStatusLine'
import { ApprovalsPage } from '@/pages/ApprovalsPage'
import { QuestionPage } from '@/pages/QuestionPage'
import {
  DataPage,
  IbPage,
  InfrastructurePage,
  OwnerConsolePage,
  RecordsPage,
  ReleasesPage,
  StatusPage,
} from '@/pages/shell/shellPages'
import { yoursNavBadge } from '@/pages/shell/owner/ownerModel'
import { useOwnerYours } from '@/pages/shell/owner/useOwnerYours'
import { syncAppBadge } from '@/pwa/appBadge'
import { RouteLoading } from '@/pwa/ConsoleCrashScreen'
import {
  CONSOLE_ADDRESS_EVENT,
  HOME_ROUTE,
  MORE_ROUTE,
  NEEDS_YOU_HREF,
  NEEDS_YOU_ROUTE,
  entryOf,
  formatShellHash,
  isEntryRoute,
  lineagePick,
  isShellRouteId,
  locationId,
  resolveConsoleHash,
  resolveHashTab,
  shellNavEntry,
  type ConsoleLocation,
  type EntryRouteId,
  type ShellRouteId,
} from '@/lib/shell/consoleRoutes'
import { isSignalsHash } from '@/domains/foundation/runtime-observation/signalsContext'
import { useShellLayout } from '@/lib/shell/useShellLayout'
import { liveFrameOn, loopFrameOn, paneFrameOn, loopOnlyRoute, loopPlaceOf, noteRecent, type LoopOnlyRoute } from '@/lib/shell/loopFrame'
import { LoopBottomBar, LoopSideNav, LoopTopBar } from '@/components/shell/loop/LoopFrame'
// The live frame and its parts' styles load only for a browser that asked for it (?frame=live).
const LiveFrame = lazy(() => import('@/components/shell/live/LiveFrame'))
import { LoopIssues, LoopOverview, LoopSearch, LoopSoon } from '@/pages/shell/loop/LoopPages'
import { LoopMap } from '@/pages/shell/loop/LoopMap'

import { fullScreenOf } from '@/pages/consoleFullScreen'

type DetailRouteId = Exclude<ShellRouteId, EntryRouteId>

// Its own chunk, with Phaser behind it: nothing of the city loads until this page opens.
const CityScreen = lazy(() => import('@/pages/shell/city/CityScreen'))
// The Console's ledger of the same places: rows, no Phaser.
const CityLedger = lazy(() => import('@/pages/shell/city/CityLedger'))
const CityRoute = () => <Suspense fallback={<RouteLoading place="the ledger" />}><CityLedger /></Suspense>

const AgentScreen = lazy(() => import('@/domains/coordination/communication/AgentScreen'))
const Collaboration = lazy(() => import('@/domains/coordination/communication/CommunicationPage'))
const CollaborationRoute = () => <Suspense fallback={<RouteLoading place="Agents" />}><Collaboration /></Suspense>

const Observation = lazy(() => import('@/domains/foundation/runtime-observation/RuntimeObservation'))
const CityLedgerHeader = lazy(() => import('@/pages/shell/city/CityLedgerHeader'))
const SharedObservationHost = lazy(() => import('@/domains/foundation/runtime-observation/sharedObservationHost'))
const ObservationRoute = () => <Suspense fallback={<RouteLoading place="Signals" />}><Observation /></Suspense>

const DETAIL_PAGES: Record<DetailRouteId, ComponentType> = {
  observation: ObservationRoute,
  status: StatusPage,
  data: DataPage,
  ib: IbPage,
  releases: ReleasesPage,
  infrastructure: InfrastructurePage,
  city: CityRoute,
  collaboration: CollaborationRoute,
  records: RecordsPage,
}

function readLocation(): ConsoleLocation {
  if (typeof window === 'undefined') return { kind: 'shell', id: HOME_ROUTE }
  return resolveConsoleHash(window.location.hash.replace(/^#/, '')).location
}

function locationTitle(location: ConsoleLocation): { title: string; description: string } {
  if (location.kind === 'approval') {
    return { title: 'Request', description: 'Approve or reject one request.' }
  }
  if (location.kind === 'question') {
    return { title: 'Question', description: 'Answer one question. Answering approves nothing.' }
  }
  if (location.kind === 'more') {
    return { title: 'More', description: 'Every detail page, with the question it answers.' }
  }
  const entry = shellNavEntry(location.id)
  return { title: entry.label, description: entry.question }
}

/**
 * Where the header's back link goes on a phone or a tablet: a request or a question back to For
 * you's waiting items, a detail page back to its entry. The entries and More have none (More takes
 * its place).
 */
function backFor(location: ConsoleLocation): HeaderBack | undefined {
  if (location.kind === 'approval' || location.kind === 'question') {
    return { label: shellNavEntry(NEEDS_YOU_ROUTE).label, href: NEEDS_YOU_HREF }
  }
  if (location.kind !== 'shell' || isEntryRoute(location.id)) return undefined
  const entry = entryOf(location, window.location.hash.split('?')[1])
  return entry == null ? undefined : { label: shellNavEntry(entry).label, href: formatShellHash(entry) }
}

/**
 * The looks of the place a Console page shows (ISSUE-9: the city and the Console are peers).
 * Every Console page is a place in the city: an entry is a district, a detail page a building in its
 * entry's district. On the `#city` route the Console shows the ledger of the place in the address.
 */
function looksFor(location: ConsoleLocation): HeaderLooks | undefined {
  if (location.kind !== 'shell' || location.id === 'observation') return undefined
  if (location.id === 'collaboration') return { on: 'ledger', city: '#city', ledger: window.location.hash, page: null }
  const query = window.location.hash.split('?')[1] ?? ''
  if (location.id === 'city') {
    const { path, sel } = readCityQuery(query)
    const last = path.at(-1)
    return { on: 'ledger', city: cityHref(path, sel), ledger: ledgerHref(path, sel), page: last != null && isShellRouteId(last) && last !== 'city' ? formatShellHash(last) : null }
  }
  const path = isEntryRoute(location.id) ? [location.id] : [entryOf({ kind: 'shell', id: location.id }) ?? 'system', location.id]
  // A line picked on Commit lineage goes to the City as sel=<session>: the City level's Lines card
  // puts that line first (brief 2026-11-22, item 3). The page link keeps the whole address.
  const thread = lineagePick(query)
  if (thread != null) return { on: 'page', city: cityHref([], thread), ledger: ledgerHref(path), page: formatShellHash(location.id, query) }
  return { on: 'page', city: cityHref(path), ledger: ledgerHref(path), page: formatShellHash(location.id) }
}


function ConsolePageInner() {
  const status = useShellStatusLine()
  const layout = useShellLayout()
  const { yours } = useOwnerYours(Date.now())
  const [location, setLocation] = useState<ConsoleLocation>(readLocation)
  // The Loop frame (a skeleton behind ?frame=loop): its own pages are not classic routes.
  const [loop] = useState(loopFrameOn)
  const [live] = useState(liveFrameOn)
  const [pane] = useState(paneFrameOn)
  const [loopOnly, setLoopOnly] = useState<LoopOnlyRoute | null>(() => loop ? loopOnlyRoute(window.location.hash) : null)

  const applyHash = useCallback(() => {
    // A #brief address is App's to open (BriefPage, without this shell): never resolved here into a Console route.
    // This listener runs before App's, so rewriting it would send a link to a brief (Ledgers → a line's delivery
    // page, 10-cockpit/I38) to #command instead (PROD 2026-12-06 21:05 CT).
    if (isBriefHash(window.location.hash)) return
    const raw = window.location.hash.replace(/^#/, '')
    if (loop) {
      // Home is Overview (#command); the old #loop address opens it too.
      if (raw === '' || raw === 'loop') window.history.replaceState(null, '', '#command')
      const own = loopOnlyRoute(raw === 'loop' ? '' : raw)
      setLoopOnly(own)
      noteRecent(window.location.hash)
      // A tab is a page of its own: it opens at its top.
      document.scrollingElement?.scrollTo?.({ top: 0 })
      if (own) return
    }
    const resolved = resolveConsoleHash(raw)
    setLocation(resolved.location)
    if (window.location.hash !== resolved.canonical) {
      window.history.replaceState(null, '', resolved.canonical)
    }
  }, [loop])

  // A newer build live: the frame says so, an idle page reloads itself (lib/shell/newVersion).
  useIdleReloadWhenStale()
  // Laws and actions waiting, worked out once here and read by every view's frame (lib/shell/frameWaiting).
  usePublishFrameWaiting()
  useEngineEpochReset()
  registerContextAdapters()

  useEffect(() => {
    applyHash()
    window.addEventListener('hashchange', applyHash)
    return () => window.removeEventListener('hashchange', applyHash)
  }, [applyHash])

  // A page that rewrites its own query (replaceState, no hash change) asks the header to re-read it.
  const [, setAddressTick] = useState(0)
  useEffect(() => {
    const reread = () => setAddressTick(n => n + 1)
    window.addEventListener(CONSOLE_ADDRESS_EVENT, reread)
    return () => window.removeEventListener(CONSOLE_ADDRESS_EVENT, reread)
  }, [])

  // Another place starts at its top: the entries share one scroll, so the old position would carry over.
  const here = locationId(location)
  useEffect(() => {
    document.scrollingElement?.scrollTo?.({ top: 0 })
  }, [here])

  const knownCount = yours.state === 'known' ? yours.count : null
  useEffect(() => {
    syncAppBadge(knownCount)
  }, [knownCount])

  const select = useCallback((id: string) => {
    const next = locationId(resolveHashTab(id).location)
    window.location.hash = formatShellHash(isShellRouteId(next) || next === MORE_ROUTE ? next : HOME_ROUTE)
  }, [])

  const entry = location.kind === 'shell' && isEntryRoute(location.id) ? location.id : null
  const Page = location.kind === 'shell' && entry == null ? DETAIL_PAGES[location.id as DetailRouteId] : null
  const { title, description } = locationTitle(location)
  const activeTab =
    location.kind === 'approval' || location.kind === 'question'
      ? NEEDS_YOU_ROUTE
      : locationId(location)
  const yoursBadge = yoursNavBadge(yours)
  // The Loop frame counts what Overview lists: approvals and hands.
  const loopBadge = yoursBadge
  // The entry this page sits under: the frame's crumb on every layout (on a phone, the way back).
  const back = backFor(location)
  const domain = entryOf(location, window.location.hash.split('?')[1])
  const nav: EntryNavProps = {
    active: domain,
    onSelect: select,
    yoursBadge,
    systemTone: status.statusTone,
    systemLine: status.statusLine,
  }

  const headerProps = {
    pageTitle: title,
    pageDescription: description,
    statusLine: status.statusLine,
    statusTone: status.statusTone,
    healthy: status.healthy,
    onRefresh: () => {
      void status.refetch()
    },
    viewerEnv: status.viewerEnv,
    viewerEnvLoading: status.viewerEnvLoading,
    layout,
    back,
    moreHref: undefined,
    looks: looksFor(location),
    alerts: status.frameAlerts,
    time: status.frameTime,
  }
  // The City's table inside the Console: the frame names it as the City's (World's gap table item 3).
  const cityLedger = location.kind === 'shell' && location.id === 'city' && readCityQuery(window.location.hash.split('?')[1] ?? '').look === 'ledger'
  const full = fullScreenOf(location, window.location.hash, loopOnly, loop)
  if (full === 'signals') return <Suspense fallback={<RouteLoading full place="Signals" />}><Observation hosted /></Suspense>
  // Agents wears the world frame, whose four places include Signals: no floating link over it (gap table item 2).
  if (full === 'agents') return <Suspense fallback={<RouteLoading full place="Agents" />}><AgentScreen /></Suspense>
  // The City wears the world frame, whose four places include Signals: no floating link over it.
  // The City's screen holds the Map look, and in the Loop frame the Table look too (cityScreenHolds).
  if (full === 'city') return <Suspense fallback={<RouteLoading full place="the City" />}><CityScreen /></Suspense>
  if (loop) {
    const place = loopPlaceOf(window.location.hash)
    const loopStatus = { line: status.statusLine, tone: status.statusTone, env: status.viewerEnv ?? null, waiting: loopBadge, healthy: status.healthy, onRefresh: () => { void status.refetch() } }
    // The same pages, drawn in the live frame: no fixed menu, no tab row (LANE-UIDESIGN shell v5).
    const pages = (
      <>
        {loopOnly === 'loop' ? <LoopOverview /> : null}
        {loopOnly === 'loop-issues' ? <LoopIssues /> : null}
        {loopOnly === 'loop-soon' ? <LoopSoon /> : null}
        {loopOnly === 'loop-search' ? <LoopSearch /> : null}
        {loopOnly === 'loop-map' ? <LoopMap /> : null}
        {loopOnly == null && location.kind === 'approval' ? <ApprovalsPage /> : null}
        {loopOnly == null && location.kind === 'question' ? <QuestionPage /> : null}
        {loopOnly == null && location.kind === 'more' ? <MorePage viewerEnv={status.viewerEnv} viewerEnvLoading={status.viewerEnvLoading} /> : null}
        <div hidden={loopOnly != null || entry == null}><OwnerConsolePage entry={entry} /></div>
        {loopOnly == null && Page != null ? <Page /> : null}
      </>
    )
    // Beside another page in the live frame: the page alone, the frame around it is the parent's.
    if (pane) {
      return (
        <TooltipProvider>
          <div data-live-pane className="ops-page-content ops-workspace flex w-full min-w-0 flex-col gap-4">{pages}</div>
        </TooltipProvider>
      )
    }
    if (live) {
      return (
        <TooltipProvider>
          <Suspense fallback={<RouteLoading full place="the live frame" />}>
            <LiveFrame status={{ line: status.statusLine, tone: status.statusTone, env: status.viewerEnv ?? null, healthy: status.healthy, onRefresh: loopStatus.onRefresh }}>
              <div className="ops-page-content ops-workspace flex w-full min-w-0 flex-col gap-4">{pages}</div>
            </LiveFrame>
          </Suspense>
        </TooltipProvider>
      )
    }
    return (
      <TooltipProvider>
        <SidebarProvider>
          {layout !== 'tabs' ? <LoopSideNav active={place.menu} waiting={loopBadge} /> : null}
          <SidebarInset data-shell-layout={layout} data-frame="loop" className={cn('ops-console-main min-w-0 overflow-x-clip', layout === 'tabs' && 'pb-[calc(5rem+env(safe-area-inset-bottom))]')}>
            <LoopTopBar menu={place.menu} tab={place.tab} status={loopStatus} layout={layout} />
            {/* The page fills what is left under the top bar (not the whole height again), so a short page does not scroll the side nav away. */}
            {/* The page lies on the window's own ground, the same one the side nav floats on (no card plane of its own). */}
            <PageShell padding="compact" className="ops-page-content ops-workspace flex min-h-0 w-full min-w-0 shrink-0 grow flex-col gap-4 bg-transparent">
              {pages}
            </PageShell>
          </SidebarInset>
          {layout === 'tabs' ? <LoopBottomBar active={place.menu} waiting={loopBadge} /> : null}
        </SidebarProvider>
      </TooltipProvider>
    )
  }
  return (
    <TooltipProvider>
      <SidebarProvider>
        {layout === 'side' ? (
          <ConsoleSidebar
            activeTab={activeTab}
            onSelect={select}
            viewerEnv={status.viewerEnv}
            viewerEnvLoading={status.viewerEnvLoading}
            badges={yoursBadge != null ? { command: yoursBadge } : undefined}
          />
        ) : null}
        {layout === 'rail' ? <EntryRail {...nav} /> : null}
        <SidebarInset
          data-shell-layout={layout}
          className={cn(
            'ops-console-main min-w-0 overflow-x-clip',
            layout === 'tabs' && 'pb-[calc(4.5rem+env(safe-area-inset-bottom))]',
          )}
        >
          <div className="console-shell-chrome sticky top-0 z-20 shrink-0 bg-card">
            {cityLedger ? (
              <Suspense fallback={<ConsoleHeader {...headerProps} />}>
                <CityLedgerHeader {...headerProps} />
              </Suspense>
            ) : (
              <ConsoleHeader {...headerProps} />
            )}
            {layout !== 'side' && domain && <DomainNav entry={domain} />}
          </div>
          <PageShell padding="compact" className={cn('ops-page-content flex w-full min-w-0 flex-col gap-4', entry !== 'command' && location.kind !== 'approval' && location.kind !== 'question' && 'ops-workspace')}>
            {location.kind === 'approval' ? <ApprovalsPage /> : null}
            {location.kind === 'question' ? <QuestionPage /> : null}
            {location.kind === 'more' ? <MorePage viewerEnv={status.viewerEnv} viewerEnvLoading={status.viewerEnvLoading} /> : null}
            {/* Keep the Owner Console mounted across domains and details so Command drafts survive. */}
            <div hidden={entry == null}><OwnerConsolePage entry={entry} /></div>
            {Page != null ? <Page /> : null}
          </PageShell>
        </SidebarInset>
        {layout === 'tabs' ? <EntryTabBar {...nav} /> : null}
      </SidebarProvider>
    </TooltipProvider>
  )
}

const isSignalsAddress = () => isSignalsHash(window.location.hash)

/** True from the first time Signals is opened in this tab: the readers start then and stay (a pin must survive). */
function useSignalsOpened(): boolean {
  const [opened, setOpened] = useState(isSignalsAddress)
  useEffect(() => {
    if (opened) return
    const check = () => { if (isSignalsAddress()) setOpened(true) }
    window.addEventListener('hashchange', check)
    return () => window.removeEventListener('hashchange', check)
  }, [opened])
  return opened
}

/** Whether the address is a page inside the Console (not the City, Signals or the Agents scene). */
function useInsideConsole(): boolean {
  const read = () => { const p = worldLocation(window.location.hash).place; return p === 'Console' || p === 'Communication ledger' }
  const [inside, setInside] = useState(read)
  useEffect(() => { const sync = () => setInside(read()); window.addEventListener('hashchange', sync); return () => window.removeEventListener('hashchange', sync) }, [])
  return inside
}

export function ConsolePage() {
  const insideConsole = useInsideConsole()
  const [loopOn] = useState(loopFrameOn)
  const showJourney = !(loopOn && insideConsole)
  // The shared observation context sits here, above every route (World's gap table item 9, 2026-11-23): a Signals
  // pin, selection and time carry over to the City, Agents and the Console. Started by the first visit to Signals,
  // so the Console does not run the composite reads for someone who never opens it.
  const signalsOpened = useSignalsOpened()
  return (
    <>
      <ConsolePageInner />
      {/* The Loop frame's top bar holds the views and the way back; the Places panel is the classic frame's. */}
      {showJourney && <WorldJourney />}
      {signalsOpened ? <Suspense fallback={null}><SharedObservationHost /></Suspense> : null}
    </>
  )
}
