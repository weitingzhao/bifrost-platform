import { REPO, SHA } from './toolSchemas.js'
import { z } from 'zod'
import { jsonResult, platformGet, platformPost } from './platformClient.js'
import { FULL_CI_PATH, fullCICheckPath } from './unitsTools.js'
import { LIST_REGRESSIONS_DESCRIPTION, MARK_REGRESSION_FIXED_DESCRIPTION, REPORT_REGRESSION_DESCRIPTION, regressionsPath } from './busTools.js'
import type { Reg } from './toolRegistry.js'

/** Regressions, full CI, unit evidence, agentrt migrations and telemetry. Registered by index.ts on the full server. */
export function registerCiTools(reg: Reg): void {
  const sha40 = z.string().regex(/^[0-9a-f]{40}$/)
  const repoName = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)
  reg(
    'report_regression',
    REPORT_REGRESSION_DESCRIPTION,
    {
      repo: repoName.describe('The repository whose main is broken, e.g. bifrost-platform'),
      introduced: sha40.describe('The commit that broke it (40 characters)'),
      impact: z.string().min(1).max(200).describe('In a line, what is broken'),
    },
    async ({ repo, introduced, impact }) => jsonResult(await platformPost('/api/v1/bus/regressions', { repo, introduced, impact })),
    { level: 'routine', method: 'POST', route: '/api/v1/bus/regressions', phase: 'Agent' },
  )
  reg(
    'mark_regression_fixed',
    MARK_REGRESSION_FIXED_DESCRIPTION,
    {
      repo: repoName.describe('The repository'),
      introduced: sha40.describe('The commit the regression was recorded with'),
      fixed: sha40.describe('The commit that fixed it'),
    },
    async ({ repo, introduced, fixed }) => jsonResult(await platformPost('/api/v1/bus/regressions/fixed', { repo, introduced, fixed })),
    { level: 'routine', method: 'POST', route: '/api/v1/bus/regressions/fixed', phase: 'Agent' },
  )
  reg(
    'list_regressions',
    LIST_REGRESSIONS_DESCRIPTION,
    {
      repo: repoName.optional().describe('One repository; left out: all'),
      open: z.boolean().optional().describe('Default true: only those with no fix'),
    },
    async (args) => jsonResult(await platformGet(regressionsPath(args))),
    { level: 'read', method: 'GET', route: '/api/v1/bus/regressions', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_full_ci',
    'What the daily full CI recorded: its last 20 notes, newest first (read-only). The daily full run of main is the run that catches a module wrongly left out of a landing\'s own CI. Returns {runs: [{at, text, full_ci}]}. text is the note as written. full_ci.started: the runs a day started (a note that says only that). full_ci.run: a RED full run, of full_ci.commit, with failed_tasks (the pipeline tasks that failed; absent when none could be read), failed_key (the failed Go tests, space separated, when known), suspects: [{commit, subject, run, modules}] (the commits landed since the last green full run whose own CI run left a module out: run is that run, modules its run-modules as written, see get_unit_runs), unread (how many landed commits\' own run could not be read: these are not cleared, they are unknown), unreconciled (why the landings could not be looked at, or not all of them; when it is set an empty suspects list does not mean "none"). A red run with no suspects, no unread and no unreconciled: no landed commit left a module out. Notes written before 2026-11-14 may carry other keys (mission, open_mission, deviation); ignore them. An empty runs list means nothing has been recorded on this platform (the loop runs on PROD only).',
    {},
    async () => jsonResult(await platformGet(FULL_CI_PATH)),
    { level: 'read', method: 'GET', route: '/api/v1/units/full-ci', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'check_full_ci_landings',
    'What the reconciliation of a red daily full run WOULD name, for two commits you give; it writes nothing and starts nothing (read-only). green is the commit of the last green full run, red the commit of the red one; both on the repository\'s main. Returns {repo, green, red, landings: [{commit, subject, run?, modules?, read, suspect}], suspects, unread, unreconciled?, run?, failed_tasks?}. landings are main\'s first-parent commits after green up to red, newest first, at most 30. For each: read is "ok" (run is the commit\'s own CI run, not one that reused another\'s verdict, and modules its run-modules as written), "no_run" (no run of its own that says which modules ran: unknown, not cleared) or "error" (the run could not be read); suspect is true when its own run left a module out (modules is neither "*" nor empty). suspects and unread count them. unreconciled is set when more than 30 commits landed and only the newest 30 were looked at. With run (a CI run\'s name), failed_tasks names that run\'s pipeline tasks that failed (an empty list: none failed). A green that is not behind red on main\'s first-parent line is an error. Use it to see which landings reached main with a module left out of their own CI, without waiting for a red full run.',
    { repo: REPO, green: SHA, red: SHA, run: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).optional().describe('A CI run whose failed tasks to name') },
    async ({ repo, green, red, run }) =>
      jsonResult(await platformGet(fullCICheckPath(repo, green, red, run))),
    { level: 'read', method: 'GET', route: '/api/v1/units/full-ci/check', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'request_unit_evidence',
    'Have the platform run the unit tasks of one commit that the evidence ledger has no verdict on (operator, tier B). It computes the commit\'s plan and creates the TaskRuns that are not there yet; a run is named by its plan and number, so asking twice starts nothing twice. Returns {repo, commit, plan, mode, tasks, to_run, created: [run names], present, deferred, retried: [run names], refused: [why a task cannot be dispatched], lost: [runs the cluster lost twice]}. deferred counts runs put off because the platform\'s limit of unit runs at a time is reached: ask again later. Results arrive in the ledger as the runs finish; read them with get_unit_plan. Answers 409 while unit dispatch is off on that platform.',
    {
      repo: z.string().describe('Repository name, e.g. bifrost-platform'),
      commit: z.string().regex(/^[0-9a-f]{40}$/, 'a 40-character lowercase git SHA'),
    },
    async ({ repo, commit }) => jsonResult(await platformPost('/api/v1/units/evidence', { repo, commit })),
    { level: 'routine', method: 'POST', route: '/api/v1/units/evidence', role: 'operator', phase: 'Agent' },
  )

  reg(
    'run_agentrt_migration',
    'Have the platform run, on its own environment, the agentrt migrations of one commit that its database has not applied (operator, tier C). The platform creates the environment\'s migration Job (bifrost-trade-infra k8s/agentrt-migrate/<env>/job.yaml at main) with the api image the source environment\'s successful delivery of that commit built, waits for it (up to five minutes) and returns {env, commit, job, namespace, image, pending, applied: [migration numbers], already_current}. already_current: true means the database had every migration of the commit and nothing was created. The signed release policy covers the call when the commit was delivered to the source environment (STG before PROD) and every pending migration file is new and cannot destroy rows; otherwise this returns an approval request for the Owner, and the platform runs the migration once he approves it. Run it before the release that needs the migration: the PROD pipeline refuses a build whose migrations are not applied.',
    {
      commit: z.string().regex(/^[0-9a-f]{40}$/, 'a 40-character lowercase git SHA'),
    },
    async ({ commit }) => jsonResult(await platformPost('/api/v1/agentrt/migrations/run', { commit })),
    { level: 'confirm', method: 'POST', route: '/api/v1/agentrt/migrations/run', role: 'operator', phase: 'Agent' },
  )

  reg(
    'get_telemetry_overview',
    'Prometheus telemetry overview snapshot (preset metrics). group=compute returns the compute domain readings (the same as the Console Infrastructure page)',
    {
      namespace: z.string().optional().describe('Optional K8s namespace filter'),
      group: z.string().optional().describe('Optional reading group, e.g. compute'),
    },
    async ({ namespace, group }) => {
      const q = new URLSearchParams()
      if (namespace != null && namespace !== '') q.set('ns', namespace)
      if (group != null && group !== '') q.set('group', group)
      const qs = q.toString() ? `?${q.toString()}` : ''
      return jsonResult(await platformGet(`/api/v1/telemetry/overview${qs}`))
    },
    { level: 'read', method: 'GET', route: '/api/v1/telemetry/overview', role: 'viewer', phase: 'P4' },
  )

  reg(
    'get_telemetry_alerts',
    'Prometheus firing and pending alerts',
    {},
    async () => jsonResult(await platformGet('/api/v1/telemetry/alerts')),
    { level: 'read', method: 'GET', route: '/api/v1/telemetry/alerts', role: 'viewer', phase: 'P4' },
  )

  reg(
    'get_telemetry_targets',
    'Prometheus scrape target health',
    {
      state: z
        .enum(['any', 'active', 'dropped'])
        .optional()
        .describe('Target state filter (default: any)'),
    },
    async ({ state }) => {
      const qs = state != null && state !== 'any' ? `?state=${encodeURIComponent(state)}` : ''
      return jsonResult(await platformGet(`/api/v1/telemetry/targets${qs}`))
    },
    { level: 'read', method: 'GET', route: '/api/v1/telemetry/targets', role: 'viewer', phase: 'P4' },
  )
}
