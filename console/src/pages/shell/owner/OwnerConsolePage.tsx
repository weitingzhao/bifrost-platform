import { DomainVerdictStrip } from '@/components/shell/DomainVerdictStrip'
import { CollapsibleSection } from '@/components/shell/CollapsibleSection'
import { LawRegister } from './LawRegister'
import { LawEffect } from './LawEffect'
import { LawWalls } from './LawWalls'
import { OwnerIssues } from './OwnerIssues'
import { AuditRecords } from './AuditRecords'
import { AuditConclusions } from './AuditConclusions'
import { OwnerTickets } from './OwnerTickets'
import { OwnerLedgers } from './OwnerLedgers'
import { DomainSection } from '@/components/shell/DomainSection'
import { CapabilityEvidence } from '../agents/CapabilityEvidence'
import { ServiceVersions } from '../services/ServiceVersions'
import { SatelliteHealthPage } from '@/pages/SatelliteHealthPage'
import { useEffect } from 'react'
import { GovernanceReferences } from '../progress/GovernanceReferences'
import { canonicalQuery, scrollAfterShell, useDomainSection } from '@/lib/shell/useHashSection'
import { loopFrameOn } from '@/lib/shell/loopFrame'
import { CrewPage } from '@/pages/shell/crew/CrewPage'
import { LoopWaiting, OverviewAnswer } from '@/pages/shell/loop/LoopWaiting'
import { LAYOUT_V0 } from '@/components/layout/consoleLayoutV0Model'
import { LawBook } from '@/pages/shell/loop/LawBook'
import { IssueDesk } from '@/pages/shell/loop/IssueDesk'
import { loopColors, loopCounts, loopWaitingRows } from '@/pages/shell/loop/loopWaitingModel'
import { LoopOverview } from '@/pages/shell/loop/LoopPages'
import { OverviewViews } from '@/pages/shell/loop/trace/OverviewViews'
import { OwnerStop } from './OwnerStop'
import { formatShellHash, type EntryRouteId } from '@/lib/shell/consoleRoutes'
import { useWorkView } from '@/pages/shell/agents/workViewModel'
import { CrewInstruments } from './CrewInstruments'
import { OwnerData } from './OwnerData'
import { HarnessPreview } from './HarnessPreview'
import { OwnerComputePower } from './OwnerGpuPower'
import { Dot } from './OwnerParts'
import { OwnerSystem } from './OwnerSystem'
import { RuntimeHealthNotice } from './RuntimeHealthNotice'
import { OwnerWaiting } from './OwnerWaiting'
import { OwnerWork } from './OwnerWork'
import { OwnerForYourInfo, OwnerYou } from './OwnerYou'
import { TONE_COLOR, ago, type Verdict } from './ownerModel'
import { useOwnerConsole } from './useOwnerConsole'
import { current } from './useOwnerYours'

/** Each entry mounts its own facts; shared Command drafts remain mounted across routes. */
function entryBlocks(entry: EntryRouteId | null) {
  return { you: entry === 'command', work: entry === 'work', system: entry === 'system', crew: entry === 'crew', services: entry === 'services' }
}

function VerdictBanner({ verdict, compact, updatedAt, now }: { verdict: Verdict; compact: boolean; updatedAt: number; now: number }) {
  const tinted = verdict.tone === 'attention'
  const box = tinted ? 'border-[var(--color-warning)] bg-[color-mix(in_srgb,var(--color-warning)_12%,transparent)]' : 'border-[var(--card-border)] bg-[var(--card-fill)]'
  if (compact) {
    return <a href={formatShellHash('command')} className={`flex min-h-11 items-center gap-2.5 rounded-[var(--card-radius)] border px-3 text-left text-foreground no-underline ${box}`}>
      <Dot tone={verdict.tone} /><span className="flex-1 font-semibold">{verdict.headline}</span><span className="text-sm font-semibold" style={{ color: TONE_COLOR[verdict.tone] }}>{tinted ? 'See them ›' : 'Command ›'}</span>
    </a>
  }
  return <section aria-label="Verdict" data-owner-verdict={verdict.tone} className={`flex items-center gap-3 rounded-[var(--card-radius)] border px-4 py-3 ${box}`}>
    <Dot tone={verdict.tone} size="size-3.5" />
    <div className="flex min-w-0 flex-col gap-0.5">
      <strong className="text-lg @xl:text-xl">{verdict.headline}</strong>
      <span className="break-words text-sm text-muted-foreground">{verdict.line}</span>
      {updatedAt > 0 && <span className="font-mono text-xs text-muted-foreground" title={new Date(updatedAt).toISOString()}>as of {ago(updatedAt, now)}</span>}
    </div>
  </section>
}

/** The Owner's console: one entry at a time, each mounting its own facts. */
export function OwnerConsolePage({ entry = 'command' }: { entry?: EntryRouteId | null }) {
  useEffect(() => {
    let cancel = () => {}
    const scroll = () => {
      const section = new URLSearchParams(canonicalQuery(window.location.hash)).get('section')
      if (!section || (entry !== 'command' && entry !== 'crew')) return
      cancel(); cancel = scrollAfterShell(() => document.getElementById(section))
    }
    scroll(); window.addEventListener('hashchange', scroll)
    return () => { cancel(); window.removeEventListener('hashchange', scroll) }
  }, [entry])
  const blocks = entryBlocks(entry)
  // Work's runtime-wide reads (release runs, the coordinator's note, the last result) only while its Activity page is open (R5:5.5-2).
  const workView = useWorkView()
  const activity = blocks.work && workView.kind === 'section' && workView.section === 'activity'
  const data = useOwnerConsole({ system: blocks.system, services: blocks.services, work: activity })
  const section = useDomainSection()
  const loop = loopFrameOn()
  if (entry === 'command' && loop) return <LoopCommandPart part={section} data={data} />
  // Crew's first tab is one page (people on the left, the chosen one's desk on the right); the older tabs stay until folded in.
  if (entry === 'crew' && loop && (section == null || section === 'people')) return <div id="owner-console" data-testid="owner-console" data-entry={entry} className="@container flex w-full min-w-0 flex-col gap-4 pb-8"><DomainVerdictStrip title="Crew" domain="crew" /><CrewPage /></div>
  // In the Loop frame a tab shows its one part; the classic frame shows them all and scrolls.
  const shows = (id: string) => !loop || section == null || section === id
  return <div id="owner-console" data-testid="owner-console" data-entry={entry} className="@container flex w-full min-w-0 flex-col gap-5 pb-8">
    {/* The Loop frame says what waits on Overview; a second verdict here would disagree with it. */}
    {!loop && <VerdictBanner verdict={data.verdict} compact={entry !== 'command'} updatedAt={data.updatedAt} now={data.now} />}
    {blocks.you && <HarnessPreview />}
    {blocks.you && <OwnerComputePower nodes={data.nodes} openApprovals={current(data.needsYou.query)} recentApprovals={current(data.needsYou.handledQuery)} now={data.now} />}
    {blocks.you && <OwnerYou data={data} />}
    {/* What reached the Owner today, by channel (law, six classes, daily: target 0), and the cards still open. */}
    {blocks.you && <CollapsibleSection id="tickets" label="Tickets"><OwnerTickets /></CollapsibleSection>}
    {/* (ISSUE-53) the laws up (right after what he approves), For your info down; every section folds, open by default. */}
    {blocks.you && <CollapsibleSection id="laws" label="Laws"><LawRegister /></CollapsibleSection>}
    {/* The walls under the laws, counted by the map line (LAW-1 九): read-only numbers beside the register. */}
    {blocks.you && <CollapsibleSection id="law-walls" label="Walls under the laws"><LawWalls /></CollapsibleSection>}
    {/* (ISSUE-79) laws and complaints apart, and a place of its own for whether a law eased the complaints under it. */}
    {blocks.you && <CollapsibleSection id="law-effect" label="Law effect"><LawEffect /></CollapsibleSection>}
    {blocks.you && <CollapsibleSection id="issues" label="Owner's issues"><OwnerIssues /></CollapsibleSection>}
    {blocks.you && <OwnerWaiting />}
    {/* The audit's conclusions on those laws' standards (箭10 2026-11-24): what the audit found, beside the laws. */}
    {blocks.you && <CollapsibleSection id="audit" label="Audit conclusions"><AuditConclusions /></CollapsibleSection>}
    {/* Every line's ledger, the states computed from evidence (the administration line's /ledger readouts). */}
    {blocks.you && <CollapsibleSection id="ledgers" label="Ledgers"><OwnerLedgers /></CollapsibleSection>}
    {blocks.you && <CollapsibleSection id="for-your-info" label="For your info"><OwnerForYourInfo data={data} /></CollapsibleSection>}
    {(blocks.work || blocks.system) && <RuntimeHealthNotice progress={data.runtime} now={data.now} />}
    {blocks.work && <OwnerWork data={data} />}
    {blocks.system && <><OwnerSystem data={data} /><OwnerData data={data} infrastructure /></>}
    {/* Each entry leads with its own verdict (箭10 2026-11-23): Services and Crew from their domain's lights. */}
    {blocks.services && <><DomainVerdictStrip title="Services" domain="payload" />{shows('overview') && <OwnerData data={data} />}<DomainSection active={shows('versions')} id="versions" label="Running versions"><ServiceVersions /></DomainSection><DomainSection active={shows('applications')} id="applications" label="Applications"><SatelliteHealthPage lockToViewer /></DomainSection></>}
    {blocks.crew && <>
      <DomainVerdictStrip title="Crew" domain="crew" />
      {!loop && <DomainSection active id="people" label="People"><CrewPage /></DomainSection>}
      <DomainSection active={shows('capability-evidence')} id="capability-evidence" label="Capability evidence"><CapabilityEvidence /></DomainSection>
      <DomainSection active={shows('instruments')} id="instruments" label="Laws, skills & tools"><CrewInstruments /></DomainSection>
      {shows('references') && <GovernanceReferences />}
    </>}
  </div>
}

/** Command in the Loop frame: each tab one part, from the top. */
function LoopCommandPart({ part, data }: { part: string | null; data: ReturnType<typeof useOwnerConsole> }) {
  const rows = loopWaitingRows(data)
  const body = part === 'laws' ? <LawBook />
    : part === 'law-framework' ? <LawRegister reference />
    : part === 'issues' ? <IssueDesk />
    : part === 'law-walls' ? <LawWalls />
    : part === 'law-effect' ? <LawEffect />
    : part === 'audit' ? <div className="flex flex-col gap-5"><AuditRecords /><AuditConclusions /></div>
    : part === 'tickets' ? <OwnerTickets />
    : part === 'ledgers' ? <OwnerLedgers />
    : part === 'amendments' ? <LoopWaiting data={data} only="laws" />
    : part === 'for-your-info' ? <OwnerForYourInfo data={data} only="info" />
    : part === 'done-for-you' ? <OwnerForYourInfo data={data} only="done" />
    : part === 'gpu-power' || part === 'controls' || part === 'work-control' ? <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
      <section aria-label="Stop and resume" className="flex flex-col gap-2"><p className="m-0 text-sm text-muted-foreground">The emergency brake: Stop all pauses every agent's work at once; Resume lets it go on. It works on STG first.</p><OwnerStop controls={data.controls ?? []} readable={data.controlsReadable === true} /></section>
      <section aria-label="Machine power" className="flex flex-col gap-2"><p className="m-0 text-sm text-muted-foreground">Machines the platform powers on demand stay on standby to save power: wake one before work that needs it, shut it down after.</p><OwnerComputePower nodes={data.nodes} openApprovals={current(data.needsYou.query)} recentApprovals={current(data.needsYou.handledQuery)} now={data.now} /></section>
    </div>
    // Overview (and the old waiting address) comes below.
    : null
  // Overview, layout rules v0: the one answer, then the whole loop, then everything waiting on the Owner.
  if (body == null) return <div {...LAYOUT_V0} id="owner-console" data-testid="owner-console" data-entry="command" data-part={part ?? 'you'} className="@container flex w-full min-w-0 flex-col gap-4 pb-8 sm:gap-5">
    <OverviewAnswer data={data} />
    <OverviewViews now={<><LoopOverview counts={loopCounts(rows)} colors={loopColors(rows, data.now)} /><LoopWaiting data={data} answered /></>} />
  </div>
  return <div id="owner-console" data-testid="owner-console" data-entry="command" data-part={part ?? 'you'} className="@container flex w-full min-w-0 flex-col gap-5 pb-8">{body}</div>
}
