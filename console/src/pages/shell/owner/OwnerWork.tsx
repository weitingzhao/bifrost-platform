import { ReleaseReport } from '@/pages/shell/release/ReleaseReport'
import { SectionBand } from '@bifrost/ui'
import { GroupHead, Panel, RelatedLinks, ActionLink, StateRow } from '@/components/layout/consoleLayoutV0'
import { LAYOUT_V0 } from '@/components/layout/consoleLayoutV0Model'
import { formatShellHash } from '@/lib/shell/consoleRoutes'
import { ACTIVITY_FOLD_KEY } from '../status/linesNowModel'
import { ActivityAnswer } from '../progress/ActivityAnswer'
import { loopFrameOn } from '@/lib/shell/loopFrame'
import { DeliveryLanePage } from '@/pages/shell/delivery/DeliveryLanePage'
import { useEffect, useRef } from 'react'
import { COORDINATOR_WINDOW } from '@/api/agentRuntimeBus'
import { canonicalQuery, hashNamesSection, scrollAfterShell } from '@/lib/shell/useHashSection'
import { NeedsCleanupSection } from '../agents/NeedsCleanup'
import { LOBBY, WORK_PAGE } from '@/lib/lobby'
import { WORK_SECTION_TITLES, useWorkView, type WorkSection } from '../agents/workViewModel'
import { DeliveryBoundaries } from '../agents/DeliveryBoundaries'
import { CiSection } from '../ci/CiSection'
import { ProgressPage } from '../progress/ProgressPage'
import { OwnerReleaseLane } from './OwnerReleaseLane'
import { ago } from './ownerModel'
import type { OwnerConsoleData } from './useOwnerConsole'

/** The coordinating thread's latest note to the Owner, from the mailbox (2.5 G3). */
function CoordinatorNote({ view, now }: { view: OwnerConsoleData['coordinator']; now: number }) {
  if (view.state === 'loading') return <span role="status" className="text-[13px] text-muted-foreground">Reading the mailbox…</span>
  if (view.state === 'error') return <StateRow kind={/token/i.test(String(view.error)) ? 'signedout' : 'failed'} title={`Coordinator note unavailable: ${view.error}`} plain />
  if (view.note == null) return <StateRow kind="empty" title={view.full ? `No note among the latest ${COORDINATOR_WINDOW} messages with the coordinator.` : 'No note from the coordinator.'} plain />
  return <>
    <span className="max-w-[72ch] whitespace-pre-line break-words text-[13px]">{view.note.body}</span>
    <span className="text-[12px] text-muted-foreground" title={view.note.at}>Note {ago(view.note.at, now)}</span>
  </>
}

/**
 * Work (R5:5.5-2, Design v3.6 WorkPage): a link to every line's plan in the Lobby (the round's tabs read the old plan
 * tree, 5-approvals/I5); or, a step away, one of the
 * pages that were further down the same page before: Goals (the goal cards), Activity (the runtime as a whole: what
 * needs cleanup (R5:5.5-4: offline hosts and registered work with no heartbeat, moved off Work's top), Now, open goals,
 * crew, quota, the release lane, threads in progress) and Commit lineage. Each is drawn, and read, only
 * while the address names it (`#work?section=…`, `#work?goal=…`).
 */
export function OwnerWork({ data }: { data: OwnerConsoleData }) {
  const view = useWorkView()
  const key = view.kind === 'tab' ? 'tabs' : view.section
  const last = useRef(key)
  // Back on the round from a page a step away starts at Work's top; an address naming the plan (`section=plan`, no
  // module) brings the plan into view, on arrival and on a later hash change, as it did when it was further down.
  useEffect(() => {
    const from = last.current
    last.current = key
    if (key !== 'tabs') return
    let cancel = () => {}
    const toPlan = () => {
      if (!hashNamesSection(window.location.hash, 'plan') || new URLSearchParams(canonicalQuery(window.location.hash)).has('node')) return
      cancel(); cancel = scrollAfterShell(() => document.getElementById('plan'))
    }
    if (from !== 'tabs') document.scrollingElement?.scrollTo?.({ top: 0 })
    toPlan()
    window.addEventListener('hashchange', toPlan)
    return () => { cancel(); window.removeEventListener('hashchange', toPlan) }
  }, [key])
  // The round and its tabs read the old plan tree; the Console sends those addresses to the Lobby (lib/lobby.ts), and
  // this link is all that is left where it cannot (a server with no Lobby).
  if (view.kind === 'tab') return <section aria-label="Work" className="flex min-w-0 flex-col gap-3">
    <h2 className="sr-only">Work</h2>
    <ActionLink href={`${LOBBY}${WORK_PAGE}`}>Every line's plan and progress · Lobby ›</ActionLink>
  </section>
  return <WorkSectionPage section={view.section} data={data} />
}

function WorkSectionPage({ section, data }: { section: WorkSection; data: OwnerConsoleData }) {
  // A page a step away starts at its top.
  useEffect(() => {
    return scrollAfterShell(() => document.getElementById(`work-${section}`))
  }, [section])
  return <section id={`work-${section}`} aria-label="Work" className="flex min-w-0 scroll-mt-4 flex-col gap-4">
    <h2 className="sr-only">Work</h2>
    {/* Not "Breadcrumb": the shell's header has a landmark of that name on the same page. */}
    {!loopFrameOn() && <nav aria-label="Work page" className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      <a href="#work" aria-label="Back to Work" className="inline-flex min-h-11 items-center font-semibold text-[var(--primary)] no-underline">‹ Work</a>
      <span aria-hidden className="text-muted-foreground">›</span>
      <span aria-current="page" className="font-semibold">{WORK_SECTION_TITLES[section]}</span>
    </nav>}
    {section === 'activity' ? <ActivityPage data={data} /> : section === 'delivery' ? <DeliveryLanePage /> : section === 'delivery-boundaries' ? <DeliveryBoundaries /> : section === 'ci' ? <CiSection /> : section === 'report' ? <ReleaseReport /> : <ProgressPage part={section} />}
  </section>
}

/**
 * Work → Activity under layout rules v0: the answer first, then where each line stands, the threads in progress,
 * the coordinator and the release lane, and what needs cleanup (folded in the Loop frame, first in the classic one).
 */
function ActivityPage({ data }: { data: OwnerConsoleData }) {
  const loop = loopFrameOn()
  return <div {...LAYOUT_V0} className="flex w-full min-w-0 max-w-[1280px] flex-col gap-4 sm:gap-6">
    <ActivityAnswer />
    {!loop && <NeedsCleanupSection />}
    <ProgressPage part="activity" />
    <section aria-label="Coordinator and release lane" className="flex min-w-0 flex-col gap-3">
      <SectionBand id="crew-desk" title="Coordinator and release lane" persistKey={ACTIVITY_FOLD_KEY} />
      <div className="grid min-w-0 grid-cols-1 items-start gap-3 lg:grid-cols-2">
        <OwnerRuntimeCards data={data} />
        <OwnerReleaseLane data={data} />
      </div>
    </section>
    {loop && <NeedsCleanupSection folded />}
    <section aria-label="History" className="min-w-0">
      <RelatedLinks>
        <ActionLink href={formatShellHash('records', 'tab=work')} title="The runtime's event timeline is in Records › Work history">Work history · Records ›</ActionLink>
        <ActionLink href="#infrastructure?section=hosts" title="Host health and capacity · System">Host health and capacity ›</ActionLink>
      </RelatedLinks>
    </section>
  </div>
}

/** Work → Activity: the coordinator's latest note, from its mailbox. */
function OwnerRuntimeCards({ data }: { data: OwnerConsoleData }) {
  return <Panel as="section" aria-label="Coordinator">
    <GroupHead title="Coordinator" />
    <CoordinatorNote view={data.coordinator} now={data.now} />
  </Panel>
}
