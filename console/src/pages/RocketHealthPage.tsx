/**
 * Rocket → Rocket Health (tab id: rocket-health).
 *
 * Control-plane probes for Platform (API / Console / Argo) across STG & PROD.
 * Runtime golden signals deferred until platform NS metrics are stable —
 * deep evidence stays on Cluster (Layer B) and Observability.
 */

import { useMemo, useState } from 'react'
import { Button, SegmentControl } from '@bifrost/ui'
import { probesForViewer } from '@/lib/shell/shellStatusLine'
import { normalizeViewerEnv } from '@/lib/control-room/fleetSnapshot'
import { SelfHealthPanel } from '@/components/architecture/SelfHealthPanel'
import { PageToolbar } from '@/components/layout/PageToolbar'
import { Chip, GroupHead, Lamp } from '@/components/layout/consoleLayoutV0'
import { healthOf, type Health } from '@/components/layout/consoleLayoutV0Model'
import { useQuery } from '@tanstack/react-query'
import { fetchSelfHealth } from '@/api/core'

const ENV_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'stg', label: 'Stg' },
  { value: 'prod', label: 'Prod' },
] as const

type EnvFilter = (typeof ENV_OPTIONS)[number]['value']

interface RocketHealthPageProps {
  onOpenCluster?: () => void
  onOpenObservability?: () => void
  onOpenLaunchRocket?: () => void
  /** Status card: no All/Stg/Prod selector. Probes follow self-health viewer_env. */
  lockToViewer?: boolean
}

export function RocketHealthPage({
  onOpenCluster,
  onOpenObservability,
  onOpenLaunchRocket,
  lockToViewer = false,
}: RocketHealthPageProps) {
  const [env, setEnv] = useState<EnvFilter>('all')

  const selfHealthQuery = useQuery({
    queryKey: ['platform', 'self-health'],
    queryFn: fetchSelfHealth,
    refetchInterval: 30_000,
  })

  const overall = selfHealthQuery.data?.overall ?? 'unknown'
  const probes = useMemo(
    () => selfHealthQuery.data?.probes ?? [],
    [selfHealthQuery.data?.probes],
  )
  const viewerProbes = useMemo(
    () => (selfHealthQuery.data != null ? probesForViewer(selfHealthQuery.data) : []),
    [selfHealthQuery.data],
  )
  const shownProbes = lockToViewer ? viewerProbes : probes
  const viewerLabel =
    selfHealthQuery.data?.viewer_env != null && selfHealthQuery.data.viewer_env !== ''
      ? normalizeViewerEnv(selfHealthQuery.data.viewer_env).toUpperCase()
      : '…'
  const filteredCount = useMemo(() => {
    if (lockToViewer) return shownProbes.length
    if (env === 'all') return probes.length
    return probes.filter(p => p.env === env).length
  }, [env, lockToViewer, probes, shownProbes.length])

  let verdictHealth: Health
  let verdictSummary: string

  if (selfHealthQuery.isLoading) {
    verdictHealth = 'unknown'
    verdictSummary = 'Loading control-plane self-health…'
  } else if (selfHealthQuery.isError) {
    // Our read failed, so nothing can be judged.
    verdictHealth = 'unknown'
    verdictSummary =
      selfHealthQuery.error instanceof Error
        ? selfHealthQuery.error.message
        : 'Self-health request failed.'
  } else {
    verdictHealth = healthOf(overall)
    const stgN = probes.filter(p => p.env === 'stg').length
    const prodN = probes.filter(p => p.env === 'prod').length
    verdictSummary = lockToViewer
      ? `${filteredCount} ${viewerLabel} probe${filteredCount === 1 ? '' : 's'}`
      : env === 'all'
        ? `${probes.length} probes · STG ${stgN} · PROD ${prodN} · overall ${verdictHealth}`
        : `${filteredCount} ${env.toUpperCase()} probe${filteredCount === 1 ? '' : 's'} · overall ${verdictHealth}`
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <div role="group" aria-label="Rocket health probe freshness" className="flex min-w-0 flex-col gap-1">
        <GroupHead
          title={`Rocket health · ${lockToViewer ? viewerLabel : env === 'all' ? 'all envs' : env.toUpperCase()}`}
          leading={<Lamp health={verdictHealth} />}
          after={<span className="text-[12px] font-medium text-foreground" data-health={verdictHealth}>{verdictHealth}</span>}
          actions={
            !lockToViewer && onOpenLaunchRocket != null ? (
              <Button size="sm" variant="outline" onClick={onOpenLaunchRocket}>
                Launch Rocket
              </Button>
            ) : undefined
          }
        />
        <p className="m-0 flex min-w-0 flex-wrap gap-x-3 text-[13px] text-foreground">
          <span className="min-w-0 break-words">{verdictSummary}</span>
          {selfHealthQuery.data?.generated_at != null ? (
            <span className="text-[12px] text-muted-foreground">Probed {new Date(selfHealthQuery.data.generated_at).toLocaleString()}</span>
          ) : null}
        </p>
      </div>

      {!lockToViewer && (
      <PageToolbar align="between">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-medium text-muted-foreground shrink-0">Environment:</span>
          <SegmentControl
            value={env}
            options={[...ENV_OPTIONS]}
            onChange={v => setEnv(v as EnvFilter)}
          />
          <Chip>View: Probes</Chip>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenCluster != null && (
            <button
              type="button"
              className="focus-strip-link text-[var(--text-dense-caption)]"
              onClick={onOpenCluster}
            >
              Cluster / monitoring stack
            </button>
          )}
          {onOpenObservability != null && (
            <button
              type="button"
              className="focus-strip-link text-[var(--text-dense-caption)]"
              onClick={onOpenObservability}
            >
              View Observability
            </button>
          )}
        </div>
      </PageToolbar>
      )}

      <SelfHealthPanel
        envFilter={lockToViewer || env === 'all' ? undefined : env}
        viewerOnly={lockToViewer}
      />

    </div>
  )
}
