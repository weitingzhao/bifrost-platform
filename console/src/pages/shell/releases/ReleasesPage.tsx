import { actionCatalogQuery, actionDomainsOf } from '@/api/actions'
import { useQuery, useQueries } from '@tanstack/react-query'
import { DenseDataTable, DenseTableBody, DenseTableCell, DenseTableHead, DenseTableHeadRow, DenseTableHeader, DenseTableRow } from '@bifrost/ui'
import { fetchApprovalList } from '@/api/approvals'
import type { AuditResponse } from '@/api/auditTypes'
import { authedFetch, operatorToken } from '@/api/client'
import type { DeliveryPipelineRunsResponse, DeliveryPipelinesResponse, GitOpsAppsResponse, ReleaseWindowResponse, StgSmokeResponse } from '@/api/deliveryTypes'
import type { ReleaseListResponse, RunningImagesResponse } from '@/api/releases'
import { serverFetch } from '@/api/serverContact'
import { readThroughEngine } from '@/api/engineGroupRead'
import { RequestActionButton } from '@/components/shell/RequestActionButton'
import { StgSmokePanel } from '@/components/delivery/StgSmokePanel'
import { OpsSection } from '@/components/layout/OpsSection'
import { shellNavEntry } from '@/lib/shell/consoleRoutes'
import { ReleaseHistorySection } from '@/pages/shell/releases/ReleaseHistorySection'
import { ReleaseInProgressSection } from '@/pages/shell/releases/ReleaseInProgressSection'
import { OpsVerdictStrip } from '@/components/layout/OpsVerdictStrip'
import { TAG_VARIANT } from '@/lib/shell/stateWords'
import { releasesVerdict } from '@/pages/shell/releases/releaseView'

/** The seven words onto the strip's lamp. */
const VERDICT_LAMP = { ok: 'ok', warn: 'degraded', fail: 'fail', info: 'unknown', unknown: 'unknown' } as const
import { ReleaseLanesSection } from '@/pages/shell/releases/ReleaseLanesSection'
import { ReleaseNeedsYouSection } from '@/pages/shell/releases/ReleaseNeedsYouSection'
import { loopFrameOn } from '@/lib/shell/loopFrame'
import { ReleasePolicyDecisionsSection } from '@/pages/shell/releases/ReleasePolicyDecisionsSection'
import {
  RELEASE_RECORD_LIMIT,
  RELEASE_ROLLBACK_ACTION,
  REQUEST_ROLLBACK_LABEL,
  releasePipelines,
  pendingReleaseApprovals,
  prodRollbackApps,
  releaseWindowView,
  rollbackReason,
  rollbackUndo,
  shortSha,
  splitReleaseRuns,
} from '@/pages/shell/releases/releaseView'

function errorText(error: unknown): string | null {
  return error instanceof Error ? error.message : null
}

let reading = 0
const queued: Array<() => void> = []

/**
 * At most two of this page's reads in flight: with the release policy's and the action catalog's own reads, four at most
 * (PROD 2026-10-31: about 40 parallel Console reads ran platform-api out of memory). A finished read hands its slot on.
 */
function limited<T>(read: (signal: AbortSignal) => Promise<T>): (context: { signal: AbortSignal }) => Promise<T> {
  return async ({ signal }) => {
    if (reading < 2) reading++
    else await new Promise<void>(resolve => queued.push(resolve))
    try {
      // Cancelled while it waited (the page closed): no request.
      if (signal.aborted) throw signal.reason ?? new Error('read cancelled')
      return await read(signal)
    } finally {
      const next = queued.shift()
      if (next != null) next()
      else reading--
    }
  }
}

/** An engine `delivery` read: its name and the params the engine takes. */
type DeliveryRead = { read: string; params?: Record<string, string> }

/**
 * A GET that gives up after ten seconds or when React Query cancels it, so a hung read never keeps its slot. With
 * `engine`, through the engine's delivery group where it serves the read; else (and for reads it does not list) the platform route.
 */
async function get<T>(label: string, path: string, signal: AbortSignal, authed = false, engine?: DeliveryRead): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`${label}: no answer in 10 s`)), 10_000)
  signal.addEventListener('abort', () => controller.abort(signal.reason))
  const platformRead = async (): Promise<T> => {
    const r = authed ? await authedFetch(label, path, { signal: controller.signal }) : await serverFetch(path, { signal: controller.signal })
    if (!r.ok) throw new Error(`${label}: HTTP ${r.status}`)
    return (await r.json()) as T
  }
  try {
    return engine ? await readThroughEngine<T>('delivery', engine.read, engine.params ?? {}, platformRead, controller.signal) : await platformRead()
  } finally {
    clearTimeout(timer)
  }
}

export function ReleasesPage() {
  const releases = useQuery({
    queryKey: ['releases', 'records', RELEASE_RECORD_LIMIT],
    queryFn: limited(signal => get<ReleaseListResponse>('releases', `/api/v1/releases?limit=${RELEASE_RECORD_LIMIT}`, signal, false, { read: 'releases', params: { limit: String(RELEASE_RECORD_LIMIT) } })),
    refetchInterval: 30_000,
  })
  const gitops = useQuery({
    queryKey: ['gitops', 'apps'],
    queryFn: limited(signal => get<GitOpsAppsResponse>('gitops apps', '/api/v1/gitops/apps', signal, false, { read: 'gitops-apps' })),
    refetchInterval: 30_000,
  })
  const pipelines = useQuery({
    queryKey: ['delivery', 'pipelines'],
    queryFn: limited(signal => get<DeliveryPipelinesResponse>('delivery pipelines', '/api/v1/delivery/pipelines', signal, false, { read: 'pipelines' })),
    refetchInterval: 30_000,
  })
  const smoke = useQuery({
    queryKey: ['delivery', 'stg-smoke'],
    queryFn: limited(signal => get<StgSmokeResponse>('stg smoke', '/api/v1/delivery/stg/smoke', signal, false, { read: 'stg-smoke' })),
    refetchInterval: 30_000,
  })
  const images = useQuery({
    queryKey: ['releases', 'running-images'],
    queryFn: limited(signal => get<RunningImagesResponse>('running images', '/api/v1/releases/running-images', signal, false, { read: 'running-images' })),
    refetchInterval: 30_000,
  })
  // The whole audit list (the platform keeps the newest 500): the route takes no filter. Once a minute is enough for decisions made per release.
  const audit = useQuery({
    queryKey: ['audit', 'records', 'releases'],
    queryFn: limited(signal => get<AuditResponse>('audit', '/api/v1/audit', signal, false, { read: 'audit' })),
    refetchInterval: 60_000,
  })
  const hasToken = operatorToken() !== ''
  const releaseWindow = useQuery({
    queryKey: ['delivery', 'release-window'],
    queryFn: limited(signal => get<ReleaseWindowResponse>('release window', '/api/v1/delivery/release-window', signal, true, { read: 'release-window' })),
    enabled: hasToken,
    refetchInterval: 30_000,
  })
  const approvals = useQuery({
    queryKey: ['approvals', 'pending'],
    // fetchApprovalList aborts itself after 15 s (APPROVAL_READ_DEADLINE_MS).
    queryFn: limited(() => fetchApprovalList('pending')),
    enabled: hasToken,
    refetchInterval: 30_000,
  })

  const releaseNames = releasePipelines(releases.data?.status.rule_list)
  const releasePipelineList = (pipelines.data?.pipelines ?? [])
    .filter(pipeline => releaseNames?.has(pipeline.name) ?? false)
    .sort((a, b) => a.name.localeCompare(b.name))
  const pipelineNames = releasePipelineList.map(pipeline => pipeline.name)

  const runQueries = useQueries({
    queries: pipelineNames.map(name => ({
      queryKey: ['delivery', 'runs', name],
      queryFn: limited(signal => get<DeliveryPipelineRunsResponse>('pipeline runs', `/api/v1/delivery/pipelines/${encodeURIComponent(name)}/runs`, signal)),
      refetchInterval: 30_000,
    })),
  })

  const records = releases.data?.records ?? []
  const apps = gitops.data?.apps ?? []
  const prodApps = prodRollbackApps(apps)
  const { inProgress, superseded } = splitReleaseRuns(
    pipelineNames.map((pipeline, index) => ({
      pipeline,
      runs: runQueries[index]?.data?.runs ?? [],
    })),
    records,
  )
  const now = Date.now()
  const windowView = releaseWindowView({
    hasToken,
    isLoading: releaseWindow.isLoading,
    error: errorText(releaseWindow.error),
    data: releaseWindow.data,
    now,
  })
  const runError = runQueries.map(query => errorText(query.error)).find(message => message != null) ?? null
  const runsLoading = pipelines.isLoading || runQueries.some(query => query.isLoading)
  const runErrors = [errorText(pipelines.error), runError].filter((message): message is string => message != null)
  const actionCatalog = useQuery({ ...actionCatalogQuery, retry: false })
  const pending = pendingReleaseApprovals(approvals.data ?? [], actionDomainsOf(actionCatalog.data))
  // A 200 can still carry an unread list: records and images say so in `error`, pipelines and runs in `reachability`.
  const pipelinesUnreached = pipelines.data != null && pipelines.data.reachability !== 'ok' ? pipelines.data.detail || pipelines.data.reachability || null : null
  // The release lines come from release-rules.yaml as loaded; a rules error or a platform-api older than rule_list leaves them unknown.
  const rulesError = errorText(releases.error) ?? (releases.data?.status?.rules_error || null)
    ?? (releases.data != null && releases.data.status?.rule_list == null ? 'this platform-api sends no rule_list' : null)
  const verdict = releasesVerdict({
    window: windowView,
    records: releases.data?.error ? undefined : releases.data?.records,
    recordsError: errorText(releases.error) ?? (releases.data?.error || null),
    runs: inProgress,
    pending: pending.length,
    now,
  })
  const laneRuns = Object.fromEntries(pipelineNames.map((name, index) => {
    const q = runQueries[index]
    const unreached = q?.data != null && q.data.reachability !== 'ok' ? q.data.detail || q.data.reachability : null
    return [name, { data: unreached == null ? q?.data?.runs : undefined, error: errorText(q?.error) ?? unreached }]
  }))

  return (
    <div className="flex flex-col gap-3">
      {/* Verdict first (the design system; 箭10 2026-11-23): one sentence from the same reads as the sections below. */}
      <OpsVerdictStrip
        title="RELEASES"
        ariaLabel="Releases verdict"
        compact
        lamp={VERDICT_LAMP[verdict.word]}
        tagLabel={verdict.word}
        tagVariant={TAG_VARIANT[verdict.word]}
        summary={verdict.sentence}
      />
      <p className="m-0 max-w-3xl text-sm text-muted-foreground">{shellNavEntry('releases').question}</p>

      <a href="#services?section=versions">Running versions · Services</a>

      <ReleaseLanesSection
        now={now}
        hasToken={hasToken}
        window={windowView}
        records={{ data: releases.data?.error ? undefined : releases.data?.records, error: errorText(releases.error) ?? (releases.data?.error || null) }}
        rules={{ data: rulesError == null ? releases.data?.status?.rule_list : undefined, error: rulesError }}
        pipelines={{ data: pipelines.data == null || pipelinesUnreached != null ? undefined : releasePipelineList, error: errorText(pipelines.error) ?? pipelinesUnreached }}
        runs={laneRuns}
        images={{ data: images.data == null || images.data.error ? undefined : (images.data.cells ?? []), error: errorText(images.error) ?? (images.data?.error || null) }}
        approvals={pending}
      />

      {/* In the Loop frame every approval is in one place, Loop · Waiting. */}
      {!loopFrameOn() && <ReleaseNeedsYouSection
        hasToken={hasToken}
        isLoading={approvals.isLoading}
        error={errorText(approvals.error)}
        pending={pending}
        now={now}
      />}

      <ReleasePolicyDecisionsSection
        records={Array.isArray(audit.data?.records) ? audit.data.records : undefined}
        isLoading={audit.isLoading}
        error={errorText(audit.error) ?? (audit.data != null && !Array.isArray(audit.data.records) ? 'audit: no records list in the answer' : null)}
      />

      <ReleaseInProgressSection window={windowView} runs={inProgress} runsLoading={runsLoading} errors={runErrors} />

      <ReleaseHistorySection
        records={records}
        recordsLoading={releases.isLoading}
        recordsError={errorText(releases.error)}
        superseded={superseded}
      />

      <StgSmokePanel
        data={smoke.data}
        isLoading={smoke.isLoading}
        isFetching={smoke.isFetching}
        errorMessage={errorText(smoke.error)}
        onRefresh={() => void smoke.refetch()}
        title="STG smoke"
        description="HTTP probes the STG smoke check runs."
      />

      <OpsSection
        title="Request rollback"
        description="Ask to roll a PROD Argo CD application back to its previous revision. Approval runs the rollback; this page does not."
        bodyPadding="none"
        overflow="visible"
        bodyClassName="ops-section-body--table"
      >
        <DenseDataTable>
          <DenseTableHeader>
            <DenseTableHeadRow>
              <DenseTableHead>Application</DenseTableHead>
              <DenseTableHead>Revision</DenseTableHead>
              <DenseTableHead>Action</DenseTableHead>
            </DenseTableHeadRow>
          </DenseTableHeader>
          <DenseTableBody>
            {gitops.isLoading ? (
              <DenseTableRow>
                <DenseTableCell colSpan={3} className="text-[var(--muted-foreground)]">
                  Loading…
                </DenseTableCell>
              </DenseTableRow>
            ) : gitops.isError || gitops.isPaused ? (
              // Not read is not none: no rollback is offered from a list that could not be read (review 488 A5).
              <DenseTableRow>
                <DenseTableCell colSpan={3} className="whitespace-normal [overflow-wrap:anywhere]">
                  {`Argo CD applications could not be read${gitops.error ? `: ${gitops.error.message}` : ' (offline)'}; whether one can be rolled back is not known.`}
                </DenseTableCell>
              </DenseTableRow>
            ) : prodApps.length === 0 ? (
              <DenseTableRow>
                <DenseTableCell colSpan={3} className="text-[var(--muted-foreground)]">
                  No PROD Argo CD application to roll back.
                </DenseTableCell>
              </DenseTableRow>
            ) : (
              prodApps.map(app => (
                <DenseTableRow key={`${app.namespace}/${app.name}`}>
                  <DenseTableCell className="font-mono-tabular">{app.name}</DenseTableCell>
                  <DenseTableCell className="font-mono-tabular" title={app.revision}>
                    {shortSha(app.revision) || '—'}
                  </DenseTableCell>
                  <DenseTableCell>
                    <RequestActionButton
                      action={RELEASE_ROLLBACK_ACTION}
                      params={{ name: app.name }}
                      reason={rollbackReason(app.name)}
                      rollback={rollbackUndo()}
                      label={REQUEST_ROLLBACK_LABEL}
                      // One row each: outline, so the page keeps one accent action (design system, Releases skin).
                      variant="outline"
                      direct={{
                        method: 'POST',
                        path: `/api/v1/gitops/apps/${encodeURIComponent(app.name)}/rollback`,
                        body: {},
                      }}
                    />
                  </DenseTableCell>
                </DenseTableRow>
              ))
            )}
          </DenseTableBody>
        </DenseDataTable>
      </OpsSection>
    </div>
  )
}
