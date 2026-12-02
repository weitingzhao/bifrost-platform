import { NowClock, useNow } from '../progress/progressClock'
import { WORK_GROUP, cleanupBreakdown, cleanupWords, groupCount, type CleanupGroup, type NeedsCleanup } from './needsCleanupModel'
import { WorkRow } from './PlanLiveWork'
import { roundLabel } from '@/domains/plan/readings/rounds'
import { needsCleanupHref, useNeedsCleanup } from './useNeedsCleanup'
import { usePlanSnapshot } from '@/domains/plan/readings/usePlanSnapshot'
import { usePlanAddress, type PlanAddress } from './usePlanSnapshot'
import { SectionBand } from '@bifrost/ui'
import { GroupFold, GroupHead, Lamp, Panel, ShowMore, StateRow } from '@/components/layout/consoleLayoutV0'
import { useShowMore } from '@/components/layout/consoleLayoutV0Model'
import { ACTIVITY_FOLD_KEY } from '../status/linesNowModel'

/**
 * The summary's one way to the list (R5:5.5-4): each group's count with its reach, the list's own words (the same
 * needsCleanup() from the same reads), or what of it is Unknown; no "all clean". The list is a step away, on Work →
 * Activity; how each group is counted is in the summary's "How this is read".
 */
export function NeedsCleanupEntry({ plan, cleanup }: { plan: PlanAddress; cleanup: NeedsCleanup }) {
  return <a href={needsCleanupHref(plan)} data-summary-cleanup className="inline-flex items-center text-inherit underline-offset-2 hover:underline pointer-coarse:min-h-11" title={cleanupBreakdown(cleanup).join('\n')}>
    Needs cleanup: {cleanupWords(cleanup)} ›</a>
}

const note = 'm-0 max-w-[72ch] text-[12px] text-muted-foreground'
/** Rows shown before "Show N more". */
const ROWS_SHOWN = 5

function GroupState({ group, none }: { group: CleanupGroup<unknown>; none: string }) {
  if (group.state === 'reading') return <p role="status" className="m-0 text-[13px] text-muted-foreground">Reading…</p>
  if (group.state === 'unknown') return <p role="alert" className="m-0 flex items-start gap-2 text-[13px]"><Lamp health="unknown" size="sm" className="mt-1.5" /><span>Unknown · {group.reason}.{group.items.length > 0 && (group.lastRead ? ' As last read:' : ' Named so far:')}</span></p>
  return group.items.length === 0 ? <StateRow kind="empty" title={none} /> : null
}

function NeedsCleanupList({ folded }: { folded: boolean }) {
  const now = useNow()
  const plan = usePlanAddress()
  const query = usePlanSnapshot(plan.root)
  const cleanup = useNeedsCleanup(plan, query, now)
  const { work } = cleanup
  const view = query.data
  const round = plan.root ? roundLabel(plan.root) : 'the round'
  const more = useShowMore(work.state === 'reading' ? [] : work.items, ROWS_SHOWN)
  return <section id="needs-cleanup" aria-label="Needs cleanup" data-needs-cleanup className="flex min-w-0 scroll-mt-4 flex-col gap-3 [overflow-wrap:anywhere]">
    <SectionBand id="needs-cleanup" title={<span className="whitespace-nowrap">Needs cleanup</span>} summary={work.state === 'reading' ? undefined : work.state === 'unknown' ? 'unknown' : `${work.items.length} ${work.items.length === 1 ? 'record' : 'records'}`} summaryWhenFolded note={cleanupBreakdown(cleanup).join('\n')} defaultOpen={!folded} persistKey={ACTIVITY_FOLD_KEY} />
    <Panel>
      {/* Unknown says its reason once, in the group's state line below. */}
      {work.state !== 'unknown' && <p className="m-0 text-[13px] font-semibold text-foreground" title={cleanupBreakdown(cleanup).join('\n')}>Needs cleanup · {cleanupWords(cleanup)}</p>}
      <GroupHead
        as="h4"
        title={<span data-cleanup-group="work">{WORK_GROUP} · {groupCount(work)} · {round} only</span>}
        actions={<span className="font-mono text-[12px] text-muted-foreground">plan-view {plan.root ?? '—'}</span>}
      />
      <p className={note}>What was left stale, moved here from the top of Work. Listed, not changed: nothing on this page deletes or stops anything.</p>
      <GroupState group={work} none={`None in ${round}'s plan view.`} />
      {view && work.state !== 'reading' && work.items.length > 0 && <>
        <ul aria-label="Registered external work with no heartbeat" className="m-0 flex list-none flex-col gap-2 p-0">
          {more.shown.map(w => <WorkRow key={w.external_work_id} work={w} view={view} stale={work.state === 'unknown'} />)}</ul>
        <ShowMore hidden={more.hidden} all={more.all} onToggle={more.toggle} noun={more.hidden === 1 ? 'more record' : 'more records'} />
      </>}
      <GroupFold title="How this list is read">
        <p className={note}>Every record of {round}&apos;s plan view (external_work) still Running or Registered and Unconfirmed, as Live says it: the server&apos;s word for work whose heartbeat stopped, or the heartbeat age it gave plus the time since. That includes records on a task a runtime attempt now runs, which Live shows under the attempt. Each other round&apos;s registered work is on its own Live tab, not read here. Runtime attempts are not listed: the controller takes them back itself, and Now and Crew say which are not confirmed running.</p>
      </GroupFold>
    </Panel>
  </section>
}

/** Work → Activity's cleanup block, read on its own clock; folded where the page puts it last. */
export function NeedsCleanupSection({ folded = false }: { folded?: boolean }) {
  return <NowClock><NeedsCleanupList folded={folded} /></NowClock>
}
