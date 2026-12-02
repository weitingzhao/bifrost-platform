import { Button } from '@bifrost/ui'
import type { ClusterEvent, ClusterWorkload } from '@/api/clusterTypes'
import { StaticLogConsole } from '@/components/log/StaticLogConsole'
import { StatusLamp } from '@/components/StatusLamp'
import { podReachability } from '@/lib/cluster/clusterHealth'
import { operatorTime } from '@/lib/shell/operatorClock'

interface ClusterDrawerProps {
  open: boolean
  namespace: string | null
  podName: string | null
  workload: ClusterWorkload | undefined
  events: ClusterEvent[]
  eventsLoading: boolean
  logs: string | undefined
  logsLoading: boolean
  logsError: string | null
  onClose: () => void
}

export function ClusterDrawer({
  open,
  namespace,
  podName,
  workload,
  events,
  eventsLoading,
  logs,
  logsLoading,
  logsError,
  onClose,
}: ClusterDrawerProps) {
  if (!open || namespace == null || podName == null) return null

  const reach = workload != null ? workload.reachability : podReachability('Unknown')

  return (
    <aside
      className="bay-detail-drawer panel-elevated cluster-drawer"
      role="dialog"
      aria-label="Pod detail"
    >
      <header className="bay-detail-drawer-header">
        <div>
          <h3 className="m-0 text-sm font-semibold font-mono-tabular">{podName}</h3>
          <p className="m-0 mt-1 text-[var(--text-dense-meta)] text-[var(--muted-foreground)]">
            {namespace} · Pod
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onClose}>
          Close
        </Button>
      </header>
      <div className="bay-detail-drawer-body flex flex-col gap-4">
        <section>
          <h4 className="m-0 mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
            Status
          </h4>
          {workload != null ? (
            <ul className="m-0 list-none space-y-1 text-[var(--text-dense)]">
              <li>
                <StatusLamp value={reach} kind="reach" /> Phase{' '}
                <code className="font-mono-tabular">{workload.status}</code>
              </li>
              <li>
                Ready <code className="font-mono-tabular">{workload.ready}</code>
              </li>
              <li>
                Restarts <code className="font-mono-tabular">{workload.restarts}</code>
              </li>
              <li>
                Age <code className="font-mono-tabular">{workload.age}</code>
              </li>
            </ul>
          ) : (
            <p className="m-0 text-[var(--muted-foreground)]">Pod details unavailable</p>
          )}
        </section>

        <section className="min-w-0">
          <h4 className="m-0 mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
            Pod logs
          </h4>
          <StaticLogConsole
            logs={logs}
            loading={logsLoading}
            error={logsError}
            emptyMessage="No log lines returned"
            defaultHeight={320}
          />
        </section>

        <section>
          <h4 className="m-0 mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
            Recent events
          </h4>
          {eventsLoading ? (
            <p className="m-0 text-[var(--muted-foreground)]">Loading events…</p>
          ) : events.length === 0 ? (
            <p className="m-0 text-[var(--muted-foreground)]">No recent events</p>
          ) : (
            <ul className="m-0 list-none space-y-2 text-[var(--text-dense-meta)]">
              {events.slice(0, 10).map((e, i) => (
                <li key={`${e.reason}-${e.last_seen}-${i}`} className="border-b border-[var(--table-rule)] pb-2">
                  <div className="font-mono-tabular text-[var(--text-dense)]">
                    {e.type} · {e.reason}
                  </div>
                  <div className="text-[var(--muted-foreground)]">{e.message}</div>
                  <div className="text-[var(--muted-foreground)]">
                    {e.object} · {operatorTime(e.last_seen, { seconds: true })}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="m-0 text-[var(--text-dense-meta)] text-[var(--muted-foreground)]">
          P1 actions are available in the workloads table and audited by platform-api.
        </p>
      </div>
    </aside>
  )
}
