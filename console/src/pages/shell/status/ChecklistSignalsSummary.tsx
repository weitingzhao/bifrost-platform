import { useQuery } from '@tanstack/react-query'
import { ViewState } from '@bifrost/ui'
import { fetchChecklistSignals } from '@/api/checklist'
import { checklistItemLabel } from '@/lib/shell/shellStatusLine'
import { GroupHead, HealthWord, Lamp, Panel, StateRow } from '@/components/layout/consoleLayoutV0'
import { healthOf, isSignedOutError } from '@/components/layout/consoleLayoutV0Model'

/** Status page summary of GET /checklist/signals. Labels come from the checklist catalog. */
export function ChecklistSignalsSummary() {
  const q = useQuery({
    queryKey: ['status', 'checklist-signals'],
    queryFn: fetchChecklistSignals,
    refetchInterval: 60_000,
    retry: false,
  })

  const signals = q.data?.signals ?? []
  const notOk = signals.filter(row => row.signal !== 'ok')
  const streak = q.data?.quiet_success_streak
  const worst = notOk.some(row => healthOf(row.signal) === 'failing') ? 'failing'
    : notOk.some(row => healthOf(row.signal) === 'degraded') ? 'degraded'
      : notOk.length > 0 ? 'unknown' : signals.length > 0 ? 'ok' : 'unknown'

  let body
  if (q.isLoading) {
    body = <ViewState kind="loading" title="Loading checklist signals…" rows={2} cols={3} />
  } else if (q.isError) {
    const message = q.error instanceof Error ? q.error.message : 'Checklist signals request failed.'
    body = isSignedOutError(q.error)
      ? <StateRow kind="signedout" title="Sign in to read the checklist" detail={message} />
      : <StateRow kind="failed" title="Checklist signals could not be read" detail={message} onAction={() => void q.refetch()} />
  } else {
    body = (
      <>
        <p className="m-0 text-[13px] text-muted-foreground">
          {signals.length} signal{signals.length === 1 ? '' : 's'}
          {notOk.length > 0 ? ` · ${notOk.length} not ok` : ' · all ok'}
          {streak != null ? ` · quiet streak ${streak}` : ''}
        </p>
        {notOk.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
            {notOk.slice(0, 5).map(row => (
              <li key={row.item_id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <HealthWord health={healthOf(row.signal)} className="sm:w-[88px]" />
                <span className="min-w-0 text-foreground">{checklistItemLabel(row.item_id, row.label)}</span>
                {row.detail != null && row.detail !== '' ? <span className="min-w-0 text-[12px] text-muted-foreground">{row.detail}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </>
    )
  }

  return (
    <Panel as="section" aria-label="Checklist signals" attention={q.isError ? undefined : worst}>
      <GroupHead as="h3" title="Checklist" leading={<Lamp health={q.isLoading || q.isError ? 'unknown' : worst} />} />
      {body}
    </Panel>
  )
}
