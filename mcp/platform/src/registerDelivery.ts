import { actionTraceFields } from './actionTraceFields.js'
import { z } from 'zod'
import { jsonResult, platformDelete, platformGet, platformPost } from './platformClient.js'
import { RUN_POLL_DEFAULT_SECONDS, RUN_POLL_MIN_SECONDS, RUN_WAIT_DEFAULT_SECONDS, RUN_WAIT_MAX_SECONDS, checkReleasePolicy, getDelivery, getReleased, waitForPipelineRun, withStgUIRevision } from './deliveryTools.js'
import { SHIPPABLE_POLL_MIN_SECONDS, SHIPPABLE_WAIT_DEFAULT_SECONDS, SHIPPABLE_WAIT_MAX_SECONDS, waitForShippable } from './shippableWait.js'
import type { Reg } from './toolRegistry.js'

/** GitOps and delivery: apps, pipelines and runs, release policy and the waits on them. Registered by index.ts on the full server. */
export function registerDeliveryTools(reg: Reg): void {
  reg('get_gitops_apps', 'Argo CD applications', {}, async () =>
    jsonResult(await platformGet('/api/v1/gitops/apps')),
    { level: 'read', method: 'GET', route: '/api/v1/gitops/apps', role: 'viewer', phase: 'P3' },
  )

  reg('get_delivery_pipelines', 'Tekton pipeline catalog', {}, async () =>
    jsonResult(await platformGet('/api/v1/delivery/pipelines')),
    { level: 'read', method: 'GET', route: '/api/v1/delivery/pipelines', role: 'viewer', phase: 'P3' },
  )

  reg(
    'get_delivery_run_logs',
    'PipelineRun log tail',
    { run_id: z.string(), namespace: z.string().optional() },
    async ({ run_id, namespace }) => {
      const qs = namespace != null && namespace !== '' ? `?ns=${encodeURIComponent(namespace)}` : ''
      return jsonResult(await platformGet(`/api/v1/delivery/runs/${encodeURIComponent(run_id)}/logs${qs}`))
    },
    { level: 'read', method: 'GET', route: '/api/v1/delivery/runs/{id}/logs', role: 'viewer', phase: 'P3' },
  )

  reg(
    'gitops_sync_app',
    'Trigger Argo CD sync to HEAD (operator)',
    { name: z.string() },
    async ({ name }) =>
      jsonResult(await platformPost(`/api/v1/gitops/apps/${encodeURIComponent(name)}/sync`)),
    { level: 'routine', method: 'POST', route: '/api/v1/gitops/apps/{name}/sync', role: 'operator', phase: 'P3' },
  )

  reg(
    'gitops_rollback_app',
    'Rollback Argo CD app (admin)',
    { name: z.string(), revision: z.string().optional() },
    async ({ name, revision }) =>
      jsonResult(
        await platformPost(`/api/v1/gitops/apps/${encodeURIComponent(name)}/rollback`, {
          revision: revision ?? '',
        }),
      ),
    { level: 'confirm', method: 'POST', route: '/api/v1/gitops/apps/{name}/rollback', role: 'admin', phase: 'P3' },
  )

  reg(
    'start_pipeline_run',
    'Start Tekton PipelineRun (operator) and return {ok, action, target, message, run}. The call goes to the run route itself and never creates an approval request. A tier C (PROD) run starts only when the signed release policy covers this exact request; otherwise nothing starts and the answer is {started: false, error: "approval required", action, release_policy: [the policy\'s reasons], note} (ask first with check_release_policy). Pass revision (Gitea tag) to pin deploy version. For bifrost-deliver-platform-prod, a request with no uiRevision in params gets the bifrost-ui commit STG ran that revision with. Pass who (same value as release.sh hold prints) when a release window is open — the server refuses without it. For bifrost-deliver-research, pass tag (semver image pin, e.g. 0.48.4) — default tag is the moving smoke tag `dev` and must not pin k8s. For bifrost-build-research-dagster, pass the same semver: the `-dagster` suffix is appended for you, because both research image lines share one repository and a bare tag would build the Dagster image over the one research-api runs.',
    {
      ...actionTraceFields,
      name: z.string(),
      revision: z.string().optional(),
      tag: z.string().optional(),
      who: z.string().optional(),
      params: z.record(z.string(), z.string()).optional().describe('Pinned git revisions only: revision or *Revision params the Pipeline declares, each a 40-character lowercase SHA. Source, registry, image and tag are not settable.'),
    },
    async ({ reason, unchecked, rollback, ...asked }) => {
      const { name, revision, tag, who, params } = await withStgUIRevision(asked)
      return jsonResult(
        await platformPost(`/api/v1/delivery/pipelines/${encodeURIComponent(name)}/runs`, {
          reason, unchecked, rollback,
          revision: revision ?? '',
          ...(tag != null && tag.trim() !== '' ? { tag: tag.trim() } : {}),
          ...(who != null && who.trim() !== '' ? { who: who.trim() } : {}),
          ...(params != null && Object.keys(params).length > 0 ? { params } : {}),
        }),
      )
    },
    { level: 'routine', method: 'POST', route: '/api/v1/delivery/pipelines/{name}/runs', role: 'operator', phase: 'P3' },
  )

  reg(
    'check_release_policy',
    'Judge this exact run request against the signed release policy, once, without starting anything: no run is started and no approval request is created. Returns {action, pipeline, tier, needs_approval, covered, policy_id, reasons, clauses, shas, outcome}: covered says whether start_pipeline_run with the same arguments would start, and reasons lists every reason when it would not. Pass the same name, revision, tag, who and params you would pass to start_pipeline_run.',
    {
      name: z.string().describe('Pipeline name, e.g. bifrost-deliver-platform-prod'),
      revision: z.string().optional(),
      tag: z.string().optional(),
      who: z.string().optional().describe('The release window holder, as for start_pipeline_run'),
      params: z.record(z.string(), z.string()).optional().describe('Pipeline params, as for start_pipeline_run'),
    },
    async (input) => jsonResult(await checkReleasePolicy(input)),
    { level: 'read', method: 'GET', route: '/api/v1/delivery/pipelines/{name}/policy-check', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'wait_for_shippable',
    `Wait until a bifrost-platform commit can go to PROD, or is stuck, reading GET /api/v1/delivery/shippable (the CI line's judgement: on_prod with prod_revision when PROD already runs it, not_found for a commit the repository does not have, not_on_main, ci_full_pending or ci_full_red, stg_pending or stg_red, policy_refused, shippable; unknown when the read failed and may be tried again). Returns that route's answer as it is (stage, shippable_revision, ui_revision, policy {covered, needs_approval, reasons, window_only}, detail, read_at) plus first_stage, waited_seconds and timed_out, as soon as the stage moves from the first one read, reaches a final one (on_prod, not_found, shippable, ci_full_red, stg_red, policy_refused), or the timeout passes. Give commit (7 to 40 hex) or change_id (I + 40 hex); who is the release-window holder, passed to the policy check. shippable with window_only true means: hold the window and start the run with shippable_revision and ui_revision. Read-only. If your own tool timeout is shorter, set a smaller timeout_seconds and call again.`,
    {
      commit: z.string().regex(/^[0-9a-f]{7,40}$/).optional(),
      change_id: z.string().regex(/^I[0-9a-f]{40}$/).optional(),
      who: z.string().max(200).optional(),
      timeout_seconds: z.number().int().min(1).max(SHIPPABLE_WAIT_MAX_SECONDS).optional().describe(`Default ${SHIPPABLE_WAIT_DEFAULT_SECONDS}, max ${SHIPPABLE_WAIT_MAX_SECONDS}`),
      poll_seconds: z.number().int().min(SHIPPABLE_POLL_MIN_SECONDS).max(120).optional(),
    },
    async (input) => jsonResult(await waitForShippable(input)),
    { level: 'read', method: 'GET', route: '/api/v1/delivery/shippable', role: 'viewer', phase: 'P3' },
  )

  reg(
    'wait_for_pipeline_run',
    `Wait for a Tekton PipelineRun to finish, polling the delivery read routes, and return {found, run, pipeline, revision, status, reason, finished, timed_out, started_at, completed_at, duration_seconds, tasks: [{name, status, reason, duration_seconds}], phases, results, waited_seconds}. results is a name-to-value object from the steps response (for example ui-commit and infra-commit), or {} when absent on an older server. status is Succeeded, Failed, Running, Pending or NotFound; reason is Tekton's (Cancelled, PipelineRunTimeout, …). Name the run, or pipeline and revision: then the newest run of that pipeline whose revision param equals the commit is the one waited for. A run that does not exist yet is waited for until the timeout (found: false). Read-only: it starts and cancels nothing. A task's duration_seconds is null while the steps route reports no task times. If the caller's own tool timeout is shorter than timeout_seconds, the caller will cut the call off; set a smaller timeout_seconds and call again in a loop.`,
    {
      run: z.string().optional().describe('PipelineRun name, e.g. bifrost-deliver-platform-1762950000'),
      pipeline: z.string().optional().describe('Pipeline name. Required with revision; with run it only saves a lookup'),
      revision: z.string().regex(/^[0-9a-f]{40}$/, 'a 40-character lowercase git SHA').optional().describe('With pipeline: the commit the run was started for'),
      timeout_seconds: z.number().int().min(1).max(RUN_WAIT_MAX_SECONDS).optional().describe(`Default ${RUN_WAIT_DEFAULT_SECONDS}, max ${RUN_WAIT_MAX_SECONDS}`),
      poll_seconds: z.number().int().min(RUN_POLL_MIN_SECONDS).max(60).optional().describe(`Default ${RUN_POLL_DEFAULT_SECONDS}, min ${RUN_POLL_MIN_SECONDS}`),
    },
    async (input) => jsonResult(await waitForPipelineRun(input)),
    { level: 'read', method: 'GET', route: '/api/v1/delivery/pipelines/{name}/runs', role: 'viewer', phase: 'P3' },
  )

  reg(
    'get_delivery',
    'Read the delivery progress strip of one change (handed in → CI → on main → full CI beside STG → PROD; full_ci is the run the PROD release is judged on). Name exactly one of commit or task. ' +
      'A commit no work named is answered only with repo (its repository, e.g. bifrost-trade-api) and the full 40-character SHA: its stages are then read from its recorded CI and landing runs, main on Gitea, and what each environment runs (release records). ' +
      'Without repo such a commit is 404. Returns the server body: {schema, commit, task_id, attempt_id, plan_node_id, repo, operation, stages: [{stage, state, entered_at, left_at, actor, actor_role, waits_on, reason, source}], warnings, as_of}; warnings say which stages could not be read. Read-only.',
    {
      commit: z.string().optional().describe('Commit SHA, or a prefix of 7 or more lowercase hex characters (the full SHA with repo)'),
      task: z.string().optional().describe('Agent runtime task id (t_…)'),
      repo: z.string().optional().describe('With commit only: the repository the commit is in, to read a commit no work named'),
    },
    async (input) => jsonResult(await getDelivery(input)),
    { level: 'read', method: 'GET', route: '/api/v1/agentrt/delivery', role: 'viewer', phase: 'P3' },
  )

  reg(
    'get_delivery_released',
    'What each environment runs, read now (read-only). Without commit: {repo, head_release, as_of, running: [{deliverable, environment, pipeline, source, run, commits: {repo: sha}, since, read_at, reason}]}, ' +
      'one row per environment (platform and Trade STG/PROD). source says where it was read: release_records (the newest deploying release record) or delivery_runs (the newest successful run of a deliverables.yaml row). ' +
      'A lane whose records are image builds (research, the plugins) is one row with environment empty and the reason: what it runs is not read. ' +
      'reason says why an environment was not read. repo keeps the environments holding a commit of that repository. ' +
      'With commit (and repo): {released: [{deliverable, environment, commit, run, contains}]} over the head-release table\'s rows only (the platform); for any repository\'s commit use get_delivery with repo.',
    {
      repo: z.string().optional().describe('Repository name, e.g. bifrost-trade-api; required with commit'),
      commit: z.string().regex(/^[0-9a-f]{40}$/, 'a 40-character lowercase git SHA').optional().describe('With repo: the commit to look for'),
    },
    async (input) => jsonResult(await getReleased(input)),
    { level: 'read', method: 'GET', route: '/api/v1/delivery/released', role: 'viewer', phase: 'P4' },
  )

  reg(
    'delete_pipeline_run',
    'Delete terminal Tekton PipelineRun CR + pods (operator)',
    { id: z.string(), namespace: z.string().optional() },
    async ({ id, namespace }) => {
      const qs = namespace != null && namespace !== '' ? `?ns=${encodeURIComponent(namespace)}` : ''
      return jsonResult(
        await platformDelete(`/api/v1/delivery/runs/${encodeURIComponent(id)}${qs}`),
      )
    },
    { level: 'routine', method: 'DELETE', route: '/api/v1/delivery/runs/{id}', role: 'operator', phase: 'P3' },
  )
}
