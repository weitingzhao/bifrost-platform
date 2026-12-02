import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, DenseTag, cn } from '@bifrost/ui'
import { fetchContext } from '@/api/core'
import type { ClusterWorkload } from '@/api/clusterTypes'
import { isActivityInFlight } from '@/lib/activity/activityPageFocus'
import { useActivityFeed } from '@/lib/activity/activityStore'
import { OpsFeedback } from '@/components/feedback/OpsFeedback'
import {
  RequestRestartDeployment,
  RequestScaleDeployment,
} from '@/components/shell/clusterActionRequests'
import { OpsSection } from '@/components/layout/OpsSection'
import { formatWorkloadRollout } from '@/lib/cluster/workloadRollout'
import type { TradeEnv } from '@/pages/satellite-bus/useSatelliteBusQueries'
import { daemonDeclared, environmentRegistryLoaded, useEnvironmentRegistry } from '@/api/environmentRegistry'

function parseDesiredReplicas(ready: string | undefined): number | null {
  if (ready == null || ready === '—' || ready === '') return null
  const parts = ready.split('/')
  if (parts.length !== 2) return null
  const desired = Number(parts[1])
  return Number.isFinite(desired) ? desired : null
}

function findWorkload(workloads: ClusterWorkload[], name: string): ClusterWorkload | undefined {
  return workloads.find(w => w.name === name && w.kind.toLowerCase().includes('deploy'))
}

/** Display only: decisions[id=D10].status (config/d10.yaml) as GET /api/v1/context reports it; anything unread is unknown. */
function useD10Status(): string {
  const q = useQuery({ queryKey: ['ops-context'], queryFn: fetchContext, staleTime: 60_000 })
  const status = q.isError ? undefined : q.data?.decisions?.find(d => d.id === 'D10')?.status?.trim()
  return status ? status.toUpperCase() : 'unknown'
}

function DeclaredRollout({ env, name, workloads, loading }: { env: string; name: string; workloads: ClusterWorkload[]; loading: boolean }) {
  const registry = useEnvironmentRegistry()
  const d = daemonDeclared(env, name, registry, environmentRegistryLoaded())
  if (!d.declared) return <span className="text-[var(--text-dense-caption)] text-muted-foreground" data-daemon-declared="no" title="GET /api/v1/environments daemon_workloads">{d.why}</span>
  return <WorkloadRolloutMeta workload={findWorkload(workloads, name)} loading={loading} />
}

function WorkloadRolloutMeta({
  workload,
  loading,
}: {
  workload: ClusterWorkload | undefined
  loading: boolean
}) {
  if (loading) {
    return <span className="font-mono text-[var(--text-dense-meta)] text-muted-foreground">…</span>
  }
  const ready = workload?.ready ?? '—'
  const rollout = formatWorkloadRollout(workload)
  const progressing = workload?.status === 'Progressing' || workload?.status === 'Unavailable'
  return (
    <>
      <span className="font-mono text-[var(--text-dense-meta)] text-muted-foreground" title="Ready/desired replicas">
        {ready}
      </span>
      {progressing && workload?.status != null && (
        <DenseTag variant="warning" className="text-[9px] uppercase tracking-wide">
          {workload.status}
        </DenseTag>
      )}
      {rollout != null && (
        <span
          className="font-mono text-[var(--text-dense-caption)] text-muted-foreground"
          title="K8s Deployment rollout (updated · ready · available)"
        >
          {rollout}
        </span>
      )}
    </>
  )
}

export function TradeDaemonOperatePanel({
  tradeEnv,
  namespace,
  canOperate,
  workloads,
  workloadsLoading,
  highlightWorkload = null,
}: {
  tradeEnv: TradeEnv
  namespace: string
  canOperate: boolean
  workloads: ClusterWorkload[]
  workloadsLoading: boolean
  /** Activity / in-flight actuation workload to emphasize (account-sync | daemon). */
  highlightWorkload?: string | null
}) {
  const { events } = useActivityFeed()
  const d10Status = useD10Status()

  const applyingRestart = useMemo(() => {
    const prefix = `actuation:daemon-restart:${namespace}/`
    return events.find(e => e.id.startsWith(prefix) && isActivityInFlight(e)) ?? null
  }, [events, namespace])

  const daemon = useMemo(() => findWorkload(workloads, 'daemon'), [workloads])
  const accountSync = useMemo(() => findWorkload(workloads, 'account-sync'), [workloads])
  const daemonReplicas = parseDesiredReplicas(daemon?.ready)
  const syncReplicas = parseDesiredReplicas(accountSync?.ready)
  const daemonRunning = daemonReplicas == null ? true : daemonReplicas > 0
  const syncRunning = syncReplicas != null && syncReplicas > 0

  return (
    <OpsSection
      variant="flat"
      title="Trade daemon operate"
      bodyPadding="none"
      overflow="hidden"
      description={`${namespace} · co-scaled pair (daemon ↔ account-sync). Daemon Start is disabled here · D10 ${d10Status}.`}
    >
      <div className="flex flex-col gap-2 px-2.5 py-2">
        {!canOperate && (
          <p className="m-0 text-[var(--text-dense-caption)] text-muted-foreground">
            Authenticate with operator token to scale or restart workloads.
          </p>
        )}

        <div
          className={cn(
            'flex flex-wrap items-center gap-2 rounded-md px-1.5 py-1 -mx-1.5',
            highlightWorkload === 'account-sync' &&
              'bg-[color-mix(in_oklab,var(--color-info,#38bdf8)_12%,transparent)] ring-1 ring-[color-mix(in_oklab,var(--color-info,#38bdf8)_50%,var(--border))]',
          )}
        >
          <DenseTag variant="neutral" className="shrink-0 text-[10px] uppercase tracking-wide">
            account-sync
          </DenseTag>
          <DeclaredRollout env={tradeEnv} name="account-sync" workloads={workloads} loading={workloadsLoading} />
          {highlightWorkload === 'account-sync' && (
            <DenseTag variant="info" className="text-[9px] uppercase tracking-wide">
              Actuation target
            </DenseTag>
          )}
          <RequestScaleDeployment
            namespace={namespace}
            name="account-sync"
            replicas={1}
            label="Request start"
            disabled={!canOperate || syncRunning}
          />
          <RequestScaleDeployment
            namespace={namespace}
            name="account-sync"
            replicas={0}
            label="Request stop"
            disabled={!canOperate || !syncRunning}
          />
          <RequestRestartDeployment
            namespace={namespace}
            name="account-sync"
            disabled={!canOperate}
          />
        </div>

        <div
          className={cn(
            'flex flex-wrap items-center gap-2 rounded-md px-1.5 py-1 -mx-1.5',
            highlightWorkload === 'daemon' &&
              'bg-[color-mix(in_oklab,var(--color-info,#38bdf8)_12%,transparent)] ring-1 ring-[color-mix(in_oklab,var(--color-info,#38bdf8)_50%,var(--border))]',
          )}
        >
          <DenseTag variant="neutral" className="shrink-0 text-[10px] uppercase tracking-wide">
            daemon
          </DenseTag>
          {highlightWorkload === 'daemon' && (
            <DenseTag variant="info" className="text-[9px] uppercase tracking-wide">
              Actuation target
            </DenseTag>
          )}
          <DeclaredRollout env={tradeEnv} name="daemon" workloads={workloads} loading={workloadsLoading} />
          <Button
            size="sm"
            variant="outline"
            disabled
            title={`D10 ${d10Status} (config/d10.yaml, GET /api/v1/context). Daemon scale-up requires Owner unlock.`}
          >
            Start
          </Button>
          <RequestScaleDeployment
            namespace={namespace}
            name="daemon"
            replicas={0}
            label="Request stop"
            disabled={!canOperate || daemonReplicas === 0}
          />
          <RequestRestartDeployment
            namespace={namespace}
            name="daemon"
            disabled={!canOperate || !daemonRunning}
          />
          <span className="text-[var(--text-dense-caption)] text-muted-foreground">
            D10 {d10Status} · {tradeEnv.toUpperCase()} Start disabled
          </span>
        </div>

        {applyingRestart != null && (
          <OpsFeedback variant="info" title="Rollout in progress">
            {applyingRestart.detail ?? applyingRestart.title}
          </OpsFeedback>
        )}
      </div>
    </OpsSection>
  )
}
