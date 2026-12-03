import { actionCatalogQuery, actionDomainsOf } from '@/api/actions'
import { useState } from 'react'
import { useQuery, useQueries } from '@tanstack/react-query'
import { PageAnswer, SectionBand, ViewState, useLayoutProvided } from '@bifrost/ui'
import { fetchApprovalList } from '@/api/approvals'
import type { AuditResponse } from '@/api/auditTypes'
import { authedFetch, operatorToken } from '@/api/client'
import type { DeliveryPipelineRunsResponse, DeliveryPipelinesResponse, GitOpsAppsResponse, ReleaseWindowResponse, StgSmokeResponse } from '@/api/deliveryTypes'
import type { ReleaseListResponse, RunningImagesResponse } from '@/api/releases'
import { serverFetch } from '@/api/serverContact'
import { readThroughEngine } from '@/api/engineGroupRead'
import { RequestActionButton } from '@/components/shell/RequestActionButton'
import { StgSmokePanel } from '@/components/delivery/StgSmokePanel'
import { ActionLink, Panel, RelatedLinks, StateRow } from '@/components/layout/consoleLayoutV0'
import { LAYOUT_V0 } from '@/components/layout/consoleLayoutV0Model'
import { shellNavEntry } from '@/lib/shell/consoleRoutes'
import { ReleaseHistorySection } from '@/pages/shell/releases/ReleaseHistorySection'
import { ReleaseInProgressSection } from '@/pages/shell/releases/ReleaseInProgressSection'
import { releasesAnswer, releasesVerdict } from '@/pages/shell/releases/releaseView'
import { ReleaseLanesSection } from '@/pages/shell/releases/ReleaseLanesSection'
import { ReleaseNeedsYouSection } from '@/pages/shell/releases/ReleaseNeedsYouSection'
import { loopFrameOn } from '@/lib/shell/loopFrame'
import { ReleasePolicyDecisionsSection } from '@/pages/shell/releases/ReleasePolicyDecisionsSection'
import {
  NO_VIEWER_TOKEN,
  RELEASE_RECORD_LIMIT,
  RELEASE_ROLLBACK_ACTION,
  REQUEST_ROLLBACK_LABEL,
  releasePipelines,
  pendingReleaseApprovals,
  prodRollbackApps,
  unmarkedApps,
  releaseWindowView,
  rollbackReason,
  rollbackUndo,
  shortSha,
  splitReleaseRuns,
} from '@/pages/shell/releases/releaseView'

/** Folds on this page are remembered under the page's address, not the shared pathname. */
const RELEASES_FOLD_KEY = 'console#releases'
const TH = 'px-2 py-2 text-left text-xs font-normal text-muted-foreground'
const TD = 'px-2 py-2 align-top'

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
  const [smokeChoice, setSmokeChoice] = useState<boolean | null>(null)
  // On a phone the band has no room for the smoke summary beside its title and Refresh.
  const phone = useLayoutProvided()?.w === 'compact'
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
  const unmarked = unmarkedApps(apps)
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

  const answer = releasesAnswer(verdict, inProgress, pending, windowView)
  // STG smoke folds while every probe answers ok (its summary says so on the band) and opens when one does not or
  // the read failed; a click keeps the reader's choice.
  const smokeOk = smoke.data != null && smoke.data.reachability === 'ok' && smoke.data.targets.every(t => t.reachability === 'ok')
  const smokeOpen = smokeChoice ?? (smoke.isError || (smoke.data != null && !smokeOk))
  const question = shellNavEntry('releases').question
  const band = { persistKey: RELEASES_FOLD_KEY, className: 'min-h-10' } as const

  return (
    <div {...LAYOUT_V0} data-testid="releases-page" className="flex w-full min-w-0 max-w-[1280px] flex-col gap-4 sm:gap-6">
      {/* The answer first, from the same reads as the sections below; failed runs and waiting requests are its causes. */}
      <PageAnswer
        answer={answer.answer}
        status={answer.status}
        reason={verdict.sentence}
        source={question}
        causes={[
          ...answer.causes.map(c => ({ key: c.key, status: c.status, text: c.href != null ? <a href={c.href}>{c.text}</a> : c.text })),
          // Said once on the page; the sections only say "not read".
          ...(hasToken ? [] : [{ key: 'token', status: 'unknown' as const, text: `${NO_VIEWER_TOKEN}: the release window and release approvals are not read` }]),
        ]}
        maxCauses={Math.max(3, answer.causes.length + 1)}
      />

      <section aria-label="Release lanes" id="release-lanes" className="flex w-full min-w-0 flex-col gap-3">
        <SectionBand id="release-lanes" title="Release lanes" {...band} />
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
      </section>

      {/* In the Loop frame every approval is in one place, Loop · Waiting. */}
      {!loopFrameOn() && <ReleaseNeedsYouSection
        hasToken={hasToken}
        isLoading={approvals.isLoading}
        error={errorText(approvals.error)}
        pending={pending}
        now={now}
      />}

      <section aria-label="In progress" className="flex w-full min-w-0 flex-col gap-3">
        <SectionBand id="release-in-progress" title={`In progress · ${runsLoading && inProgress.length === 0 ? '…' : inProgress.length}`} {...band} />
        <ReleaseInProgressSection runs={inProgress} runsLoading={runsLoading} errors={runErrors} />
      </section>

      <section aria-label="Release policy decisions" className="flex w-full min-w-0 flex-col gap-3">
        <SectionBand id="release-policy-decisions" title="Release policy decisions" foldAt={['compact']} {...band} />
        <ReleasePolicyDecisionsSection
          records={Array.isArray(audit.data?.records) ? audit.data.records : undefined}
          isLoading={audit.isLoading}
          error={errorText(audit.error) ?? (audit.data != null && !Array.isArray(audit.data.records) ? 'audit: no records list in the answer' : null)}
        />
      </section>

      <section aria-label="History" className="flex w-full min-w-0 flex-col gap-3">
        <ReleaseHistorySection
          records={records}
          recordsLoading={releases.isLoading}
          recordsError={errorText(releases.error)}
          superseded={superseded}
          persistKey={RELEASES_FOLD_KEY}
        />
      </section>

      <section aria-label="STG smoke" className="flex w-full min-w-0 flex-col gap-3">
        <SectionBand id="release-stg-smoke" title="STG smoke" {...band} open={smokeOpen} onOpenChange={setSmokeChoice}
          summary={phone ? undefined : smoke.data?.detail} summaryWhenFolded
          actions={<button type="button" className="v0-action" disabled={smoke.isFetching} onClick={() => void smoke.refetch()}>{smoke.isFetching ? 'Refreshing…' : 'Refresh'}</button>} />
        <StgSmokePanel
          data={smoke.data}
          isLoading={smoke.isLoading}
          errorMessage={errorText(smoke.error)}
          onRetry={() => void smoke.refetch()}
          description="HTTP probes the STG smoke check runs."
        />
      </section>

      <section aria-label="Roll back a PROD application" className="flex w-full min-w-0 flex-col gap-3">
        {/* Folded by default: a rollback is a rare move, the page's first screens are for what is releasing now. */}
        <SectionBand id="release-rollback" title="Roll back a PROD application" {...band} defaultOpen={false}
          summary={gitops.data != null ? `${prodApps.length} ${prodApps.length === 1 ? 'app' : 'apps'}` : undefined} summaryWhenFolded />
        <Panel>
          <p className="m-0 text-xs text-muted-foreground">Ask to roll a PROD Argo CD application back to its previous revision. Approval runs the rollback; this page does not.</p>
          {!gitops.isError && unmarked.length > 0 && unmarked.length < apps.length
            ? <p className="m-0 text-xs text-muted-foreground" data-prod-unmarked>{`The platform did not mark these as PROD or not, so no rollback is offered for them: ${unmarked.map(a => a.name).join(', ')}.`}</p>
            : null}
          {gitops.isLoading ? <ViewState kind="loading" title="Reading the Argo CD applications" rows={2} cols={3} />
            : gitops.isError || gitops.isPaused
              // Not read is not none: no rollback is offered from a list that could not be read (review 488 A5).
              ? <StateRow kind="failed" title={`Argo CD applications could not be read${gitops.error ? `: ${gitops.error.message}` : ' (offline)'}; whether one can be rolled back is not known.`} onAction={() => void gitops.refetch()} />
              : apps.length > 0 && unmarked.length === apps.length
                // The platform marks PROD (prod on GET /gitops/apps); without its mark no application is offered a rollback.
                ? <p className="m-0 text-sm text-muted-foreground" data-prod-unmarked>The platform did not mark which Argo CD applications are PROD; no rollback is offered.</p>
              : prodApps.length === 0 ? <p className="m-0 text-sm text-muted-foreground">No PROD Argo CD application to roll back.</p>
                : (
                  <table className="w-full text-sm" data-phone="cards">
                    <thead><tr><th className={TH}>Application</th><th className={TH}>Revision</th><th className={TH}>Action</th></tr></thead>
                    <tbody>
                      {prodApps.map(app => (
                        <tr key={`${app.namespace}/${app.name}`} className="border-t border-[var(--table-rule)]">
                          <td className={`${TD} font-mono-tabular`} data-label="Application">{app.name}</td>
                          <td className={`${TD} font-mono-tabular`} data-label="Revision" title={app.revision}>{shortSha(app.revision) || '—'}</td>
                          <td className={TD}>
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
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
        </Panel>
      </section>

      <RelatedLinks>
        <ActionLink href="#services?section=versions" title="Running versions · Services">Running versions ›</ActionLink>
      </RelatedLinks>
    </div>
  )
}
