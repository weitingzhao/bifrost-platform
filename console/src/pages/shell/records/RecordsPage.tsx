import { loopFrameOn } from '@/lib/shell/loopFrame'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { SegmentControl, ViewState } from '@bifrost/ui'
import { GroupHead, Panel, ShowMore, StateRow } from '@/components/layout/consoleLayoutV0'
import { LAYOUT_V0, isSignedOutError, useShowMore } from '@/components/layout/consoleLayoutV0Model'
import { fetchApprovalList, recentClosed } from '@/api/approvals'
import { fetchAudit } from '@/api/cluster'
import { formatShellHash } from '@/lib/shell/consoleRoutes'
import { AuditPage } from '@/pages/AuditPage'
import { AutonomousSkillsPage } from '@/pages/AutonomousSkillsPage'
import { ApprovalRow } from '@/pages/shell/needs-you/ApprovalRow'
import { ProgressHistory } from '@/pages/shell/progress/ProgressHistory'
import { RECORDS_TABS, recordsTabFromHash, type RecordsTab } from '@/pages/shell/records/recordsTabs'
import { DECIDED_SHOWN, decidedSummary } from '@/pages/shell/records/recordsView'


/** Loop › Decided: the requests that are no longer waiting, newest first, each linking to its page. */
function ClosedRequests() {
  const q = useQuery({
    queryKey: ['approvals', 'all'],
    queryFn: () => fetchApprovalList('all'),
    retry: false,
  })
  const closed = recentClosed(q.data ?? [])
  const more = useShowMore(closed, DECIDED_SHOWN)
  let body
  if (q.isPaused) body = <StateRow kind="failed" title="Closed requests could not be read" detail="Offline." />
  else if (q.isLoading) body = <ViewState kind="loading" title="Reading the closed requests" rows={4} cols={2} />
  else if (q.error != null) {
    body = isSignedOutError(q.error)
      ? <StateRow kind="signedout" title="Sign in to read the closed requests" detail="The approvals list is read as the signed-in viewer." />
      : <StateRow kind="failed" title="Closed requests could not be read" detail={q.error instanceof Error ? q.error.message : String(q.error)} />
  } else if (closed.length === 0) body = <StateRow kind="empty" title="No closed requests" />
  else {
    body = <>
      <ul aria-label="Closed requests" className="m-0 flex w-full min-w-0 flex-col gap-2 p-0">
        {more.shown.map(item => <ApprovalRow key={item.id} item={item} />)}
      </ul>
      <ShowMore hidden={more.hidden} all={more.all} onToggle={more.toggle} noun="older" />
    </>
  }
  const ready = !q.isLoading && q.error == null && !q.isPaused
  return (
    <Panel as="section" aria-label="Decided" className="w-full min-w-0 max-w-3xl">
      <GroupHead title={ready ? `Decided · ${closed.length}` : 'Decided'} />
      {ready && closed.length > 0 ? <p className="m-0 text-xs text-muted-foreground">{decidedSummary(closed.map(c => c.status))}, newest first</p> : null}
      {body}
    </Panel>
  )
}

function Audit() {
  const audit = useQuery({
    queryKey: ['audit', 'records'],
    queryFn: fetchAudit,
    retry: false,
  })
  const message = audit.isPaused ? 'Offline' : audit.error instanceof Error ? audit.error.message : null
  // Layout rules v0: a read that failed is one StateRow; signed out is not a failure. Either way the records are
  // unknown, never an empty history.
  if (message != null) {
    return isSignedOutError(audit.error)
      ? <StateRow kind="signedout" title="Sign in to read the audit log" detail="Records are unknown until then." />
      : <StateRow kind="failed" title="Audit could not be read" detail={`${message}. Records are unknown.`} />
  }
  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <AuditPage records={audit.data?.records ?? []} isLoading={audit.isLoading} />
    </div>
  )
}

/** Records: what has already happened. Not counted anywhere; the tab is in the address. */
export function RecordsPage() {
  const [tab, setTab] = useState<RecordsTab>(() => recordsTabFromHash(window.location.hash))

  useEffect(() => {
    const sync = () => setTab(recordsTabFromHash(window.location.hash))
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  const context = tab === 'closed' ? 'Command · Closed requests' : tab === 'work' ? 'Work · History' : tab === 'audit' ? 'System · Audit' : 'System · Patrol'
  const loop = loopFrameOn()
  return (
    <div {...LAYOUT_V0} className="flex w-full min-w-0 flex-col gap-4">
      {!loop && <p className="m-0 text-sm font-semibold">{context}</p>}
      {!loop && <SegmentControl
        ariaLabel="Records sections"
        value={tab}
        options={[...RECORDS_TABS]}
        onChange={value => {
          const next = value as RecordsTab
          setTab(next)
          const params = new URLSearchParams(window.location.hash.split('?')[1])
          params.set('tab', next)
          window.location.hash = formatShellHash('records', params.toString())
        }}
      />}
      {tab === 'closed' ? <ClosedRequests /> : null}
      {tab === 'work' ? <ProgressHistory /> : null}
      {tab === 'audit' ? <Audit /> : null}
      {tab === 'patrol' ? <AutonomousSkillsPage /> : null}
    </div>
  )
}
