#!/usr/bin/env node
import { actionTraceFields } from './actionTraceFields.js'
/**
 * Bifrost Ops Platform MCP server (P5).
 * Proxies platform-api — same routes, Bearer auth, audit on actuation side.
 */
import { writeFileSync } from 'node:fs'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { getRequest, listRequests, requestAction, waitForRequest } from './approvalTools.js'
import { registerQuestionTools } from './registerQuestions.js'
import { classifyAction, jsonResult, platformDelete, platformGet, platformGetText, platformGetViewed, platformPost } from './platformClient.js'
import { registerPrometheusBridge } from './prometheusBridge.js'
import { registerApproveBridge } from './registerApprove.js'
import { registerLocalBridge } from './registerLocal.js'
import { SUPPORTED_FOCUS, focusAllowList } from './focusBridges.js'
import {
  RUN_POLL_DEFAULT_SECONDS,
  RUN_POLL_MIN_SECONDS,
  RUN_WAIT_DEFAULT_SECONDS,
  RUN_WAIT_MAX_SECONDS,
  checkReleasePolicy,
  getDelivery,
  getReleased,
  waitForPipelineRun,
} from './deliveryTools.js'
import { AUDIT_MAX_LIMIT, REQUESTS_DEFAULT_LIMIT, REQUESTS_MAX_LIMIT, filterAudit } from './readFilters.js'
import {
  PROPOSAL_KEY_RULE,
  RUNTIME_DATA_NOTE,
  STOP_KEY_RULE,
  getArtifact,
  artifactResult,
  searchArtifacts,
  getPlan,
  getPlanView, getLaws, getOwnerIssues,
  writeMemories,
  getMemories,
  getMemoryReadings, reportLocalMemoryCounts, getOwnerSaid, recordOwnerIssues, maintainLawText, judgeLawText, getLawMaintenance, registerExternalWork, recordExternalWorkEvent,
  COMMIT_SHA,
  defaultRuntimeDeps,
  isRFC3339,
  proposePlanChange,
  putArtifact,
  requestStop,
  whoami, getLedger, getLedgerEntry, getLedgerDebt, putLedgerEntry } from './runtimeTools.js'
import { registerMessageTools } from './registerMessages.js'
import { registerWorkOrder } from './workOrder.js'
import { startMemorySync } from './memorySync.js'
import { stampsSession, writeStamp } from './codeStamp.js'
import { lawBrief, loadLawBrief } from './lawBrief.js'
import { startReloadWatch } from './mcpReload.js'
import { startCodeWatch } from './mcpCode.js'
import { SHIPPABLE_POLL_MIN_SECONDS, SHIPPABLE_WAIT_DEFAULT_SECONDS, SHIPPABLE_WAIT_MAX_SECONDS, waitForShippable } from './shippableWait.js'
import { scopeToolHandlers } from './toolContext.js'
import { asCaller, bifrostSessionId, sessionFellBack } from './sessionId.js'
import { getReleaseWindow, holdReleaseWindow, releaseReleaseWindow } from './windowTools.js'
import { presenceSkip, registerPresence } from './presence.js'
import { keyCheck, serveShared } from './httpServe.js'
import { registerPlanImportTools } from './registerPlanImport.js'
import { CATALOG_INDEX_PATH, GET_CATALOG_INDEX_DESCRIPTION, GET_OWNER_DESCRIPTION, GET_UNPERCEIVED_DESCRIPTION, ownerPath, unperceivedPath, CATALOG_STATUS_PATH, GET_DOMAIN_STATUS_DESCRIPTION, domainPath, GET_DOMAIN_DESCRIPTION, packageUsersPath, GET_PACKAGE_USERS_DESCRIPTION, taskPath, FIND_BY_TASK_DESCRIPTION, SEATS_PATH, GET_SEATS_DESCRIPTION, uiBlocksPath, GET_UI_BLOCKS_DESCRIPTION, seatCardPath, GET_SEAT_CARD_DESCRIPTION, REPOSITORIES_PATH, GET_CATALOG_REPOSITORIES_DESCRIPTION, repoUsersPath, GET_REPO_USERS_DESCRIPTION, WORKFORCE_PATH, GET_WORKFORCE_DESCRIPTION, agentThreadsPath, GET_AGENT_THREADS_DESCRIPTION } from './catalogTools.js'
import { CI_SCORECARD_PATH, FULL_CI_PATH, GET_CI_SCORECARD_DESCRIPTION, fullCICheckPath, unitConfigPath, unitRunsPath, unitScopePath } from './unitsTools.js'
import { BUS_WAIT_MAX_SECONDS, GET_BUS_STATES_DESCRIPTION, LIST_REGRESSIONS_DESCRIPTION, MARK_REGRESSION_FIXED_DESCRIPTION, RECORD_PRIVILEGE_USE_DESCRIPTION, REPORT_REGRESSION_DESCRIPTION, WAIT_FOR_EVENT_DESCRIPTION, busEventsPath, busStatesPath, regressionsPath } from './busTools.js'

import { CONSEQUENCES, withConsequence } from './consequenceNotes.js'
import { serverInstructions } from './serverInstructions.js'
import { FIND_CAPABILITY_DESCRIPTION, findCapability, isMiss, reportMiss } from './findCapability.js'
import { annotationsFor, levelOf, recordMeta, registeredTools, toolDirectory, toolStructure, type Reg, type ToolMeta } from './toolRegistry.js'
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import { registerFlowPrompts } from './flowPrompts.js'
import { GET_BRIEF_DESCRIPTION, PUT_BRIEF_NOTE_DESCRIPTION, NOTE_LINE, briefText, putBriefNote } from './briefTool.js'
const SERVER_NAME = 'mcp-server-platform'
const SERVER_VERSION = '0.1.0'
const bridgeFocus = process.env.MCP_BRIDGE_FOCUS?.trim().toLowerCase() ?? ''

// The full server's instructions: a guide to working through it, then the register of laws in brief (lawBrief.ts); the bridges carry neither.
// MCP_LAW_BRIEF=off skips the read (tests whose fake platform answers only their own routes).
// The guide (serverInstructions.ts) goes first either way.
const instructions = bridgeFocus === '' ? serverInstructions(process.env.MCP_LAW_BRIEF !== 'off' ? await loadLawBrief(platformGet) : undefined) : undefined
const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, instructions ? { instructions } : undefined)
// Every handler runs in its tool's scope, so each platform request names the tool (toolContext.ts).
scopeToolHandlers(server)

if (bridgeFocus === 'prometheus') {
  registerPrometheusBridge(server)
} else if (bridgeFocus === 'approve') {
  // Chat approval only. Not part of the full server, and not a focus allow-list slice.
  registerApproveBridge(server)
} else if (bridgeFocus === 'local') {
  // Laptop bdev + git-bridge. PROD does not serve these.
  registerLocalBridge(server)
} else {
// focus 桥：按领域白名单过滤要注册的工具。focus 为空 → allow=null → 注册全量；未知 focus → 退出。
// 白名单定义与授权原则见 focusBridges.ts。
let allow: Set<string> | null
try {
  allow = focusAllowList(bridgeFocus)
} catch (err) {
  console.error(`${SERVER_NAME}: ${(err as Error).message}`)
  process.exit(1)
}
// 保留 server.tool 的重载签名，否则各 handler 的解构参数无法从 zod schema 推断类型。
const reg = ((...args: unknown[]) => {
  if (allow && !allow.has(String(args[0]))) return undefined
  // A trailing plain object after the handler is the tool's directory metadata (toolRegistry.ts).
  const last = args[args.length - 1]
  let meta: ToolMeta | undefined
  if (args.length >= 5 && typeof args[args.length - 2] === 'function' && last && typeof last === 'object') {
    meta = args.pop() as ToolMeta
    recordMeta(String(args[0]), meta)
  }
  // Consequential tools carry the tier note, effect and undo (consequenceNotes.ts).
  if (typeof args[1] === 'string') args[1] = withConsequence(String(args[0]), args[1])
  const tool = (server.tool as unknown as (...a: unknown[]) => { annotations?: ToolAnnotations } | undefined)(...args)
  // The protocol's tool annotations, from the level (toolRegistry.ts annotationsFor).
  if (tool) tool.annotations = annotationsFor(String(args[0]), levelOf(String(args[0]), meta))
  return tool
}) as unknown as Reg

reg('platform_mcp_health', 'MCP server health + version', {}, async () =>
  jsonResult({
    ok: true,
    server: SERVER_NAME,
    version: SERVER_VERSION,
    focus: bridgeFocus || 'full',
    tools_scoped: allow ? allow.size : null,
    platform_api_url: process.env.PLATFORM_API_URL ?? 'http://127.0.0.1:8780',
  }),
  { level: 'read', role: 'viewer', phase: 'P5' },
)

reg('find_capability', FIND_CAPABILITY_DESCRIPTION, { query: z.string() }, async ({ query }) => {
  const answer = findCapability(query)
  if (isMiss(answer)) await reportMiss(answer.query)
  return jsonResult(answer)
})

reg('get_connectivity_matrix', 'Environment connectivity matrix', {}, async () =>
  jsonResult(await platformGet('/api/v1/matrix')),
  { level: 'read', method: 'GET', route: '/api/v1/matrix', role: 'viewer', phase: 'P0' },
)

reg(
  'verify_payload',
  'Matrix vs cluster datastore classification (NOMINAL/PROBE_DRIFT/DATA_LAYER/HTTP_FAIL per env)',
  {},
  async () => jsonResult(await platformGet('/api/v1/mission/verify-payload')),
  { level: 'read', method: 'GET', route: '/api/v1/mission/verify-payload', role: 'viewer', phase: 'Agent' },
)

reg(
  'verify_mission_snapshot',
  'Fresh matrix reprobe + verify_payload + post_fix_verification (required before closing remediation jobs)',
  {},
  async () => jsonResult(await platformGet('/api/v1/mission/verify-snapshot')),
  { level: 'read', method: 'GET', route: '/api/v1/mission/verify-snapshot', role: 'viewer', phase: 'Agent' },
)

reg('list_environments', 'Registered environments', {}, async () =>
  jsonResult(await platformGet('/api/v1/environments')),
  { level: 'read', method: 'GET', route: '/api/v1/environments', role: 'viewer', phase: 'P0' },
)

reg('get_ops_context', 'Spine context (milestones, tracks)', {}, async () =>
  jsonResult(await platformGet('/api/v1/context')),
  { level: 'read', method: 'GET', route: '/api/v1/context', role: 'viewer', phase: 'P0' },
)

reg('get_auth_capabilities', 'Bearer token role and capabilities', {}, async () =>
  jsonResult(await platformGet('/api/v1/auth/capabilities')),
  { level: 'read', method: 'GET', route: '/api/v1/auth/capabilities', role: 'viewer', phase: 'P1' },
)

reg(
  'get_audit_log',
  `Actuation audit records, newest first: {records: [{id, at, actor, role, action, target, status, detail}]}. The platform keeps the newest ${AUDIT_MAX_LIMIT}. With no argument every kept record is returned. The filters are applied by this tool, not by the server (records must pass all that are given), and the answer then also carries matched (records that passed) and returned.`,
  {
    action_prefix: z.string().optional().describe('Only actions starting with this, e.g. release_policy.'),
    since: z.string().refine(isRFC3339, 'an RFC 3339 date and time, as 2026-11-12T09:00:00-06:00').optional().describe('Only records at or after this time (RFC 3339)'),
    since_minutes: z.number().int().min(1).max(43200).optional().describe('Only records of the last n minutes. With since too, the later of the two bounds holds'),
    target_contains: z.string().optional().describe('Only records whose target contains this text, ignoring case'),
    limit: z.number().int().min(1).max(AUDIT_MAX_LIMIT).optional().describe(`At most this many, newest first (max ${AUDIT_MAX_LIMIT}). Omitted: all that matched`),
  },
  async (filter) => jsonResult(filterAudit(await platformGet('/api/v1/audit'), filter, Date.now())),
  { level: 'read', method: 'GET', route: '/api/v1/audit', role: 'viewer', phase: 'P1' },
)

reg('get_cluster_summary', 'Cluster summary probe', {}, async () =>
  jsonResult(await platformGet('/api/v1/cluster/')),
  { level: 'read', method: 'GET', route: '/api/v1/cluster/', role: 'viewer', phase: 'P0' },
)

reg('get_cluster_nodes', 'Kubernetes node list', {}, async () =>
  jsonResult(await platformGet('/api/v1/cluster/nodes')),
  { level: 'read', method: 'GET', route: '/api/v1/cluster/nodes', role: 'viewer', phase: 'P0' },
)

reg(
  'get_data_freshness',
  'CNPG logical DB activity freshness (dev/stg vs prod)',
  {},
  async () => jsonResult(await platformGet('/api/v1/cluster/data-freshness')),
  { level: 'read', method: 'GET', route: '/api/v1/cluster/data-freshness', role: 'viewer', phase: 'Data' },
)

reg(
  'market_data_doctor',
  'Market Data Plugin doctor: what the last session should hold vs what it does (snapshot/OI/bars/ratios), staleness, failed jobs, workers, vendor — each finding carries a prescription',
  { probes: z.boolean().optional() },
  async ({ probes }) =>
    jsonResult(
      await platformGet(`/api/v1/plugins/market-data/api/market/doctor${probes === false ? '?probes=false' : ''}`),
    ),
  { level: 'read', method: 'GET', route: '/api/v1/plugins/market-data/api/market/doctor', role: 'viewer', phase: 'Data' },
)

reg(
  'market_data_heal',
  'Execute the Market Data doctor prescriptions (enqueue-slot / retry-jobs). dry_run=true previews; finding_ids restricts to chosen findings (operator)',
  { dry_run: z.boolean().optional(), finding_ids: z.array(z.string()).optional() },
  async ({ dry_run, finding_ids }) =>
    jsonResult(
      await platformPost('/api/v1/plugins/market-data/api/market/doctor/heal', {
        dry_run: dry_run ?? false,
        ...(finding_ids != null && finding_ids.length > 0 ? { finding_ids } : {}),
      }),
    ),
  { level: 'routine', method: 'POST', route: '/api/v1/plugins/market-data/api/market/doctor/heal', role: 'operator', phase: 'Data' },
)

reg(
  'get_postgres_backup_status',
  'CNPG Backup CR freshness (completed < 48h)',
  {},
  async () => jsonResult(await platformGet('/api/v1/cluster/postgres/backup-status')),
  { level: 'read', method: 'GET', route: '/api/v1/cluster/postgres/backup-status', role: 'viewer', phase: 'Data' },
)

reg(
  'trigger_cnpg_backup',
  'Create on-demand CNPG Backup CR (barmanObjectStore)',
  {},
  async () => jsonResult(await platformPost('/api/v1/cluster/postgres/backup', {})),
  { level: 'routine', method: 'POST', route: '/api/v1/cluster/postgres/backup', role: 'operator', phase: 'Data' },
)

reg(
  'repair_cnpg_wal_store',
  'Repair MinIO WAL object store, delete stuck Backup CRs, trigger on-demand backup',
  {},
  async () => jsonResult(await platformPost('/api/v1/cluster/postgres/wal-store/repair', {})),
  { level: 'routine', method: 'POST', route: '/api/v1/cluster/postgres/wal-store/repair', role: 'operator', phase: 'Data' },
)

reg(
  'trigger_data_clone',
  'Clone bifrost_prod → non-prod (admin; confirmation_token + confirm:true required). Default targets=["bifrost_dev"]; pass stg explicitly if needed.',
  {
    source: z.string().optional(),
    targets: z.array(z.string()).optional(),
    mode: z.enum(['full', 'selective']).optional(),
    tables: z.array(z.string()).optional(),
    confirmation_token: z.string(),
    confirm: z.literal(true),
  },
  async ({ source, targets, mode, tables, confirmation_token, confirm }) =>
    jsonResult(
      await platformPost('/api/v1/cluster/data-clone', {
        source: source ?? 'bifrost_prod',
        targets: targets ?? ['bifrost_dev'],
        mode: mode ?? 'full',
        tables,
        confirmation_token,
        confirm,
      }),
    ),
  { level: 'confirm', method: 'POST', route: '/api/v1/cluster/data-clone', role: 'admin', phase: 'Data' },
)

reg(
  'get_data_clone_status',
  'Poll data-clone job progress',
  { id: z.string() },
  async ({ id }) =>
    jsonResult(await platformGet(`/api/v1/cluster/data-clone/${encodeURIComponent(id)}`)),
  { level: 'read', method: 'GET', route: '/api/v1/cluster/data-clone/{id}', role: 'viewer', phase: 'Data' },
)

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
  'Start Tekton PipelineRun (operator) and return {ok, action, target, message, run}. The call goes to the run route itself and never creates an approval request. A tier C (PROD) run starts only when the signed release policy covers this exact request; otherwise nothing starts and the answer is {started: false, error: "approval required", action, release_policy: [the policy\'s reasons], note} (ask first with check_release_policy). Pass revision (Gitea tag) to pin deploy version. Pass who (same value as release.sh hold prints) when a release window is open — the server refuses without it. For bifrost-deliver-research, pass tag (semver image pin, e.g. 0.48.4) — default tag is the moving smoke tag `dev` and must not pin k8s. For bifrost-build-research-dagster, pass the same semver: the `-dagster` suffix is appended for you, because both research image lines share one repository and a bare tag would build the Dagster image over the one research-api runs.',
  {
    ...actionTraceFields,
    name: z.string(),
    revision: z.string().optional(),
    tag: z.string().optional(),
    who: z.string().optional(),
    params: z.record(z.string(), z.string()).optional().describe('Pinned git revisions only: revision or *Revision params the Pipeline declares, each a 40-character lowercase SHA. Source, registry, image and tag are not settable.'),
  },
  async ({ name, revision, tag, who, params, reason, unchecked, rollback }) =>
    jsonResult(
      await platformPost(`/api/v1/delivery/pipelines/${encodeURIComponent(name)}/runs`, {
        reason, unchecked, rollback,
        revision: revision ?? '',
        ...(tag != null && tag.trim() !== '' ? { tag: tag.trim() } : {}),
        ...(who != null && who.trim() !== '' ? { who: who.trim() } : {}),
        ...(params != null && Object.keys(params).length > 0 ? { params } : {}),
      }),
    ),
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
)

reg(
  'get_delivery',
  'Read the delivery progress strip of one change (handed in → CI → on main → STG → PROD). Name exactly one of commit or task. ' +
    'A commit no work named is answered only with repo (its repository, e.g. bifrost-trade-api) and the full 40-character SHA: its stages are then read from its recorded CI and landing runs, main on Gitea, and what each environment runs (release records). ' +
    'Without repo such a commit is 404. Returns the server body: {schema, commit, task_id, attempt_id, plan_node_id, repo, operation, stages: [{stage, state, entered_at, left_at, actor, actor_role, waits_on, reason, source}], warnings, as_of}; warnings say which stages could not be read. Read-only.',
  {
    commit: z.string().optional().describe('Commit SHA, or a prefix of 7 or more lowercase hex characters (the full SHA with repo)'),
    task: z.string().optional().describe('Agent runtime task id (t_…)'),
    repo: z.string().optional().describe('With commit only: the repository the commit is in, to read a commit no work named'),
  },
  async (input) => jsonResult(await getDelivery(input)),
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

reg(
  'cordon_node',
  'Cordon node (operator)',
  { name: z.string() },
  async ({ name }) =>
    jsonResult(await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/cordon`)),
  { level: 'routine', method: 'POST', route: '/api/v1/cluster/nodes/{name}/cordon', role: 'operator', phase: 'P2' },
)

reg(
  'uncordon_node',
  'Uncordon node (operator)',
  { name: z.string() },
  async ({ name }) =>
    jsonResult(await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/uncordon`)),
  { level: 'routine', method: 'POST', route: '/api/v1/cluster/nodes/{name}/uncordon', role: 'operator', phase: 'P2' },
)

reg(
  'label_node',
  'Set or remove bifrost.io/ labels of a node (operator). Only that prefix; the answer carries each key\'s value before, so calling again with those values undoes it (a key that was absent goes in remove).',
  {
    name: z.string(),
    set: z.record(z.string()).optional(),
    remove: z.array(z.string()).optional(),
  },
  async ({ name, set, remove }) =>
    jsonResult(
      await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/labels`, { set: set ?? {}, remove: remove ?? [] }),
    ),
  { level: 'routine', method: 'POST', route: '/api/v1/cluster/nodes/{name}/labels', role: 'operator', phase: 'P2' },
)

reg(
  'drain_node',
  'Drain node (admin)',
  { name: z.string(), force: z.boolean().optional(), grace_period_seconds: z.number().optional() },
  async ({ name, force, grace_period_seconds }) =>
    jsonResult(
      await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/drain`, {
        force: force ?? false,
        grace_period_seconds: grace_period_seconds ?? 300,
      }),
    ),
  { level: 'confirm', method: 'POST', route: '/api/v1/cluster/nodes/{name}/drain', role: 'admin', phase: 'P2' },
)

reg(
  'ensure_bifrost_namespaces',
  'Create the named Bifrost namespaces that do not exist yet (tier C). Each name must be under bifrost_namespaces in the platform config.',
  { names: z.array(z.string()).min(1) },
  async ({ names }) => jsonResult(await platformPost('/api/v1/cluster/namespaces/ensure-bifrost', { names })),
  { level: 'routine', method: 'POST', route: '/api/v1/cluster/namespaces/ensure-bifrost', role: 'operator', phase: 'P1' },
)

reg(
  'rollout_restart_deployment',
  'Rollout restart Deployment (operator)',
  { namespace: z.string(), name: z.string() },
  async ({ namespace, name }) =>
    jsonResult(
      await platformPost('/api/v1/cluster/workloads/rollout-restart', {
        namespace,
        kind: 'Deployment',
        name,
      }),
    ),
  { level: 'routine', method: 'POST', route: '/api/v1/cluster/workloads/rollout-restart', role: 'operator', phase: 'P1' },
)

reg(
  'scale_deployment',
  'Scale Deployment (operator)',
  { namespace: z.string(), name: z.string(), replicas: z.number().int().min(0).max(20) },
  async ({ namespace, name, replicas }) =>
    jsonResult(
      await platformPost('/api/v1/cluster/workloads/scale', {
        namespace,
        kind: 'Deployment',
        name,
        replicas,
      }),
    ),
  { level: 'routine', method: 'POST', route: '/api/v1/cluster/workloads/scale', role: 'operator', phase: 'P1' },
)

reg(
  'delete_pod',
  'Delete Pod (operator)',
  { namespace: z.string(), name: z.string() },
  async ({ namespace, name }) =>
    jsonResult(
      await platformDelete(
        `/api/v1/cluster/workloads/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
      ),
    ),
  { level: 'routine', method: 'DELETE', route: '/api/v1/cluster/workloads/pods/{ns}/{name}', role: 'operator', phase: 'P1' },
)

reg(
  'wake_compute_node',
  'Wake-on-LAN compute node (operator)',
  { name: z.string() },
  async ({ name }) =>
    jsonResult(await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/wake`)),
  { level: 'routine', method: 'POST', route: '/api/v1/cluster/nodes/{name}/wake', role: 'operator', phase: 'P1' },
)

reg(
  'poweroff_compute_node',
  'Drain + power off compute node (admin)',
  { name: z.string() },
  async ({ name }) =>
    jsonResult(await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/poweroff`)),
  { level: 'confirm', method: 'POST', route: '/api/v1/cluster/nodes/{name}/poweroff', role: 'admin', phase: 'P1' },
)

reg('get_agent_bridge', 'Agent host + MCP bridge status', {}, async () =>
  jsonResult(await platformGet('/api/v1/agent/bridge')),
  { level: 'read', method: 'GET', route: '/api/v1/agent/bridge', role: 'viewer', phase: 'Agent' },
)

reg(
  'get_trust_matrix',
  'Flight Director — trust & autonomy matrix with earned autonomy hints',
  {},
  async () => jsonResult(await platformGet('/api/v1/agent/governance/trust-matrix')),
  { level: 'read', method: 'GET', route: '/api/v1/agent/governance/trust-matrix', role: 'viewer', phase: 'Agent' },
)

reg('get_stg_smoke', 'STG environment HTTP smoke probes', {}, async () =>
  jsonResult(await platformGet('/api/v1/delivery/stg/smoke')),
  { level: 'read', method: 'GET', route: '/api/v1/delivery/stg/smoke', role: 'viewer', phase: 'P4' },
)

reg(
  'get_delivery_revisions',
  'Available Gitea tags for deploy revision selection',
  { repos: z.string().optional().describe('Comma-separated repo names') },
  async ({ repos }) => {
    const qs = repos != null && repos !== '' ? `?repos=${encodeURIComponent(repos)}` : ''
    return jsonResult(await platformGet(`/api/v1/delivery/revisions${qs}`))
  },
  { level: 'read', method: 'GET', route: '/api/v1/delivery/revisions', role: 'viewer', phase: 'P4' },
)

reg(
  'get_release_context',
  'One read of the live release situation of one repository (read-only; nothing is started or written): ' +
    'what STG and PROD run (release records), main\'s head on the Gitea mirror, whether main is ahead of STG, ' +
    'PipelineRuns of the repo not finished (CI, landing, delivery), approvals still pending that concern it, ' +
    'the release window as stored (holder and queue), the latest time the Owner decided an approval or answered a question ' +
    '(only that time; it says nothing about whether the Owner is around), and the known regressions on main with no fix recorded (information, no gate). ' +
    'Returns {schema, repo, commit?, as_of, facts: {stg, prod, main, main_ahead_of_stg, runs_in_flight, pending_approvals, window, owner_last_action, open_regressions}, verdicts?}. ' +
    'Every fact is {value, read_at, source, error?}: each is read on its own with a timeout, and one that cannot be read now is value null with error set ' +
    '(an unsettled STG included) instead of an older value. With commit, verdicts {commit_is_stg, main_ahead_of_commit, others_in_flight} are each {value: true|false|null, why}. ' +
    'Unknown repo answers 400.',
  {
    repo: z.string().describe('Repository name, e.g. bifrost-platform'),
    commit: z
      .string()
      .regex(/^[0-9a-f]{40}$/, 'a 40-character lowercase git SHA')
      .optional()
      .describe('Commit to judge (adds verdicts)'),
  },
  async ({ repo, commit }) => {
    const q = new URLSearchParams({ repo })
    if (commit) q.set('commit', commit)
    return jsonResult(await platformGet(`/api/v1/delivery/context?${q.toString()}`))
  },
)

reg(
  'get_commit_lineage',
  'Agent threads and the commits they stamped across all repos (Claude-Session / Claude-Transcript / Change-Id trailers). ' +
    'Filter by session (local_…) to see what a thread landed, or by change_id to check whether a change reached main ' +
    '(it matches rebased, version-bumped and squashed copies).',
  {
    days: z.number().int().min(1).max(90).optional().describe('Window in days (default 14)'),
    session: z.string().optional().describe('Claude-Session value, e.g. local_…'),
    change_id: z.string().optional().describe('Change-Id value, e.g. I0123…'),
    refresh: z.boolean().optional().describe('Bypass the 5-minute cache'),
  },
  async ({ days, session, change_id, refresh }) => {
    const q = new URLSearchParams()
    if (days != null) q.set('days', String(days))
    if (session) q.set('session', session)
    if (change_id) q.set('change_id', change_id)
    if (refresh) q.set('refresh', 'true')
    const qs = q.toString()
    return jsonResult(await platformGet(`/api/v1/lineage${qs ? `?${qs}` : ''}`))
  },
  { level: 'read', method: 'GET', route: '/api/v1/lineage', role: 'viewer', phase: 'P4' },
)

reg(
  'get_checklist_signals',
  'Latest Daily Ops Checklist per-item signals + KPIs',
  {},
  async () => jsonResult(await platformGet('/api/v1/checklist/signals')),
  { level: 'read', method: 'GET', route: '/api/v1/checklist/signals', role: 'viewer', phase: 'Agent' },
)

reg(
  'get_commit_evidence',
  'Is this commit green? Read from the evidence ledger (read-only; nothing is started). Returns {repo, commit, tree, unit, verdict, reason, tasks: [{task, verdict, input_key, inputs, beside: [{repo, commit, tree}], rows}], commit_rows}. verdict is green (every CI task has a full pass on these exact inputs: the commit\'s git tree and the tree of the main head of each repository used beside it), red (a task failed on them and none passed in full since) or none (nothing ran on these inputs, or only part was tested: start a CI run, do not read it as red). The key is content, not the commit, so another commit with the same tree has the same answer. commit_rows is what was recorded for this commit itself, whatever the inputs were then.',
  {
    repo: z.string().describe('Repository name, e.g. bifrost-platform'),
    commit: z.string().regex(/^[0-9a-f]{40}$/, 'a 40-character lowercase git SHA'),
  },
  async ({ repo, commit }) =>
    jsonResult(await platformGet(`/api/v1/evidence/commit?repo=${encodeURIComponent(repo)}&commit=${encodeURIComponent(commit)}`)),
)

reg(
  'get_unit_plan',
  'CI\'s plan of one commit, computed from its tree and its bifrost.units.yaml (read-only; nothing is started). Returns {repo, commit, tree, pins: [{repo, commit, tree}], units: [{unit, task, module, input_key, shards, verdict}], to_run, counts}. A unit is a Go package with tests, the console, or the repository; input_key is the hash of exactly what the task reads; verdict is what the evidence ledger says of that key (green, red, none); to_run counts the tasks that are not green. Pass inputs: true to get the document each key is the hash of. The first plan after a platform restart reads every Go file once and can take a minute.',
  {
    repo: z.string().describe('Repository name, e.g. bifrost-platform'),
    commit: z.string().regex(/^[0-9a-f]{40}$/, 'a 40-character lowercase git SHA'),
    inputs: z.boolean().optional().describe('Include each task\'s key document'),
  },
  async ({ repo, commit, inputs }) =>
    jsonResult(
      await platformGet(`/api/v1/units/plan?repo=${encodeURIComponent(repo)}&commit=${encodeURIComponent(commit)}${inputs ? '&inputs=1' : ''}`),
    ),
)

// The CI views' data, for the lines and agents that use CI (the Owner,
// 2026-11-14: CI's users are the lines up and down the ring and CI itself; they
// use it through these answers, the page is one more reader). Each body is
// the contract in api/internal/server/testdata/contract/units, compared with
// what the route computes on every test run.
const SHA = z.string().regex(/^[0-9a-f]{40}$/, 'a 40-character lowercase git SHA')
const REPO = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'a repository name').describe('Repository name as Gitea has it')

reg(
  'get_unit_scope',
  'Which modules of one commit CI has to verify again, against a base commit of the same repository (read-only; nothing is started). The answer is computed from the two commits\' own declarations (bifrost.units.yaml): a module whose tasks all keep the keys they had at the base does not run, and the base\'s passing CI run stands for it. Returns {repo, commit, base, declared, modules: [{module, tasks, changed, run, why, run_units, same_units}], note?, base_run?}. modules[].run is whether the module runs; run_units and same_units name the module\'s units (a Go package with tests is one) that have a task whose key the base does not have, and those whose tasks all keep the base\'s keys: CI acts on run alone, the units say what a run by unit would be; changed of tasks is how many of its tasks have a key the base does not have; why names what differs, most tasks first: "needs <input>" is a declared input by its reference ("needs other-repo:path" is a path of a pinned repository, "needs ." the whole repository), any other word is a part of the key ("tree" the module\'s own directory, "libs" Go library code it imports, "tests"/"test_files" its tests, "script" the entry script, "image", "new: the base has no such task"). base_run is the CI run whose pass stands for the modules that do not run. EVERYTHING RUNS, and note says why, when: declared is false (the commit has no bifrost.units.yaml: the project is one block); the declaration does not read (note carries the parser\'s reason); no base was given, or the base is the commit itself; the base has no declaration that reads; or the evidence ledger has no passing full CI of the base ("it says none" or "it says Failed"): a base that was red or never verified vouches for nothing. In those cases every listed module has run=true and why repeats the note. A commit or base Gitea does not have is an error, not "everything runs". The first answer after a platform restart can take about 30 seconds.',
  { repo: REPO, commit: SHA, base: SHA.optional().describe('The commit to compare with, usually the merge base with main; left out, everything runs') },
  async ({ repo, commit, base }) =>
    jsonResult(await platformGet(unitScopePath(repo, commit, base))),
)

reg(
  'get_unit_config',
  'How CI is set up for one project, read from the declaration CI itself reads (read-only). Without commit it is main\'s head. Returns {repo, commit, declared, note?, pins: [{repo, commit, tree}], modules: [{name, kind?, root, image?, template?, needs, tasks: [{task, units, shards?}], units, declared_inputs, whole_repository}]}. declared false: the project has no bifrost.units.yaml, it is one block and all of it runs on every change (note says so; modules is empty). declared true with a note and no modules: the declaration does not read, so everything runs; note carries the parser\'s reason. pins are the other repositories this one is tested with, each at a commit. For a module: root is its directory; needs are the inputs of every one of its tasks beside its own directory ("other-repo:path" is a path of a pinned repository); tasks lists each task with how many units it has (a unit is a Go package with tests, or the module itself) and into how many shards the largest is cut; units is the module\'s distinct units; declared_inputs is how many units declare inputs of their own; whole_repository is how many units have the whole repository as their input: those run on every change, whatever it touches, which is why a declared project can still run whole. Not in the answer yet: contracts between modules, which module ships alone, and a module\'s duration. The first answer for a large project after a platform restart can take about 30 seconds.',
  { repo: REPO, commit: SHA.optional().describe('Left out: the head of main') },
  async ({ repo, commit }) =>
    jsonResult(await platformGet(unitConfigPath(repo, commit))),
)

reg(
  'get_unit_runs',
  'The newest CI runs of one project, newest first, read from the runs the cluster still retains (read-only). A project is the value of the bifrost.io/repo label its runs carry; a run that merges a branch is not listed. Returns {repo, as_of, runs: [{name, pipeline, revision, status, trigger?, full, created_at, seconds?, tested_by?, asked, run_modules?, scope_why?, build_node?, build_node_why?, tasks: [{task, status, seconds?, waited?}]}]}. as_of is when the cluster was read; one answer a project is kept for 30 seconds. status is Succeeded, Failed, Running or Unknown; seconds (start to completion) is absent while a run is going. full true: a daily full run, everything runs whatever changed. tested_by set: this run ran nothing itself and stands on that run\'s verdict (the run of main\'s push after a landing); ignore its run_modules, which is what its own check answered about a commit already on main. asked false: the run\'s pipeline does not report which modules ran (never read that as "all" or "none"). asked true: run_modules is "*" when every module ran, otherwise the names of the modules that ran, each between spaces (" api repo " means api and repo ran; the modules not named were left out and the base\'s passing run stands for them); scope_why is the reason as the run wrote it. EVERYTHING RAN ("*") with these reasons: "the platform says every module runs" (every module\'s keys changed, or the platform answered everything for its own reason: see get_unit_scope); "the commit has no declaration: the project is one block"; "the platform gave no scope" (it did not answer in time, e.g. while restarting); "the answer is not one this task reads"; "not asked: the changes against main were not read" (a commit already on main, a full run). build_node and build_node_why: the node the platform placed the run on and its one line on why ("no node fits; ..." when none did, "not chosen" when it left the run to the scheduler); absent on a run it never saw. tasks: seconds is creation to completion, waited is creation to its first step starting. An empty runs list means no CI run of that project is retained, not that none ever ran.',
  { repo: REPO, limit: z.number().int().min(1).max(100).optional().describe('Default 30') },
  async ({ repo, limit }) =>
    jsonResult(await platformGet(unitRunsPath(repo, limit))),
)

reg(
  'get_unperceived',
  GET_UNPERCEIVED_DESCRIPTION,
  { repo: REPO },
  async ({ repo }) =>
    jsonResult(await platformGet(unperceivedPath(repo))),
)

reg(
  'get_owner',
  GET_OWNER_DESCRIPTION,
  {
    repo: REPO,
    path: z.string().min(1).max(1024).describe('A path from the repository root, e.g. api/internal/catalog/scan.go'),
    domain: z.string().min(1).max(64).optional().describe('For a path no row covers: the domain to fill in the claim row'),
  },
  async ({ repo, path, domain }) =>
    jsonResult(await platformGet(ownerPath(repo, path, domain))),
)

reg(
  'get_catalog_index',
  GET_CATALOG_INDEX_DESCRIPTION,
  {},
  async () =>
    jsonResult(await platformGet(CATALOG_INDEX_PATH)),
)

reg(
  'get_domain_status',
  GET_DOMAIN_STATUS_DESCRIPTION,
  {
    parts: z
      .array(z.string().regex(/^[a-z_]{1,40}$/))
      .max(20)
      .optional()
      .describe('Top-level fields to answer besides the head (version, at, commit, fresh_within_seconds, stale, note), e.g. ["domains"]; leave out for every field (the whole status is about 240 KB)'),
  },
  async ({ parts }) =>
    jsonResult(await platformGet(CATALOG_STATUS_PATH + (parts && parts.length ? '?parts=' + encodeURIComponent(parts.join(',')) : ''))),
)

reg(
  'get_domain',
  GET_DOMAIN_DESCRIPTION,
  { id: z.string().min(1).max(64).describe('A domain id, e.g. plan (get_domain_status lists them)') },
  async ({ id }) =>
    jsonResult(await platformGet(domainPath(id))),
)

reg(
  'find_by_task',
  FIND_BY_TASK_DESCRIPTION,
  { task: z.string().min(1).max(200).describe('A few words of what you want done, e.g. why is my commit red') },
  async ({ task }) =>
    jsonResult(await platformGet(taskPath(task))),
)

reg(
  'get_package_users',
  GET_PACKAGE_USERS_DESCRIPTION,
  { package: z.string().min(1).max(256).optional().describe('A package directory, e.g. api/internal/catalog; leave out for every package') },
  async ({ package: pkg }) =>
    jsonResult(await platformGet(packageUsersPath(pkg))),
)

reg(
  'get_seats',
  GET_SEATS_DESCRIPTION,
  {},
  async () => jsonResult(await platformGet(SEATS_PATH)),
)

reg(
  'get_ui_blocks',
  GET_UI_BLOCKS_DESCRIPTION,
  {
    id: z.string().min(1).max(64).optional().describe('A block id (ci-trend) or a product id (ci), which brings its blocks'),
    product: z.string().min(1).max(32).optional().describe('ci, plan, brief or scene'),
    ask: z.string().min(1).max(200).optional().describe('Words one asks with, found in a block\'s ask, name or answers'),
  },
  async ({ id, product, ask }) => jsonResult(await platformGet(uiBlocksPath({ id, product, ask }))),
)

reg(
  'get_seat_card',
  GET_SEAT_CARD_DESCRIPTION,
  {
    seat: z.string().min(1).max(64).optional().describe('A seat id, e.g. 0-2-catalog'),
    thread: z.string().min(1).max(128).optional().describe('A thread, e.g. thread:local_...; leave seat out'),
  },
  async ({ seat, thread }) => {
    if (!seat === !thread) {
      return jsonResult({ error: 'give one of seat or thread' })
    }
    return jsonResult(await platformGet(seatCardPath(seat, thread)))
  },
)

reg(
  'get_workforce',
  GET_WORKFORCE_DESCRIPTION,
  {},
  async () => jsonResult(await platformGet(WORKFORCE_PATH)),
)

reg(
  'get_agent_threads',
  GET_AGENT_THREADS_DESCRIPTION,
  {
    sidebar: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/).optional().describe('One desktop thread, e.g. local_...'),
    session: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/).optional().describe('One session key'),
  },
  async ({ sidebar, session }) => jsonResult(await platformGet(agentThreadsPath(sidebar, session))),
)

reg(
  'get_ci_scorecard',
  GET_CI_SCORECARD_DESCRIPTION,
  {},
  async () => jsonResult(await platformGet(CI_SCORECARD_PATH)),
)

reg(
  'get_catalog_repositories',
  GET_CATALOG_REPOSITORIES_DESCRIPTION,
  {},
  async () => jsonResult(await platformGet(REPOSITORIES_PATH)),
)

reg(
  'get_repo_users',
  GET_REPO_USERS_DESCRIPTION,
  { repo: z.string().min(1).max(100).optional().describe('A repository name as Gitea has it; leave out for every repository') },
  async ({ repo }) => jsonResult(await platformGet(repoUsersPath(repo))),
)

reg(
  'list_records',
  'The action record, newest first (read-only): every direct call of a catalogued action is recorded when it ends, for the Owner\'s review by seat, law and day. Returns {records: [{id, at, seat, action, target, reason, regret, regret_state, law, outcome, check_result, not_verified, params_hash}], returned, more}. seat is the calling session or principal; law names what the action rested on ("action catalog: tier B", "signed release policy"); outcome is done, refused (403) or failed. regret_state: ready (machine-verified), declared (the caller wrote what undoes it, unverified), undeclared (the caller wrote nothing), not_ready. reason "(the caller gave no reason)" means the call carried no reason. more true: the filter matched more than limit (default 100, max 1000), so the page is not the whole. since and until are RFC 3339 times. An answer of 503 means the record is not available on this platform; an empty list means no matching call was recorded since the record began.',
  {
    seat: z.string().max(128).optional(),
    law: z.string().max(200).optional(),
    action: z.string().max(100).optional(),
    since: z.string().max(40).optional().describe('RFC 3339'),
    until: z.string().max(40).optional().describe('RFC 3339'),
    limit: z.number().int().min(1).max(1000).optional().describe('Default 100'),
  },
  async ({ seat, law, action, since, until, limit }) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries({ seat, law, action, since, until, limit })) {
      if (v !== undefined && v !== '') q.set(k, String(v))
    }
    const qs = q.toString()
    return jsonResult(await platformGet('/api/v1/records' + (qs ? '?' + qs : '')))
  },
)

reg(
  'get_approval_readings',
  'The approval readings (read-only, viewer): what the approval records say, counted by day in the Owner\'s zone. Returns {as_of, zone, retained, oldest, days: [{day, groups: [{requester, requests, approved, executed, failed, ...}], to_owner: {law, six, hardware, decision, no_undo, daily}}], open: [cards not finished, whose move and since when], wait_timeouts}. to_owner splits each day\'s cards that reached the Owner: law (a change of law), six (the requester named one of the six classes, owner_class H1-H6), hardware (a hardware, network or architecture change: owner_class HW, or an action that always is one), decision (decision cards, owner_decision), no_undo (owner_class NR: no way back could be added) and daily (everything else: the gap LAW-6 二 closes to 0). Each list holds card numbers. Days before oldest are not kept, not zero.',
  {},
  async () => jsonResult(await platformGet('/api/v1/readings/approvals')),
  { level: 'read', method: 'GET', route: '/api/v1/readings/approvals', role: 'viewer', phase: 'Agent' },
)

reg(
  'get_waits',
  'What the system is waiting on now (read-only, viewer; LAW-6 八): the approval cards still pending, the questions to the Owner still open, and each seat whose latest status says it waits. Each wait carries source (approval, question or seat), ref, waiting_for, waiter, and the four LAW-6 八 asks for: since, until (the latest it waits), and whom to call when until passes; a seat that gave only its waiting_on text counts as the four missing. s16 reads the share of waits with all four and the waits past their until that no bell rang for.',
  {},
  async () => jsonResult(await platformGet('/api/v1/readings/waits')),
  { level: 'read', method: 'GET', route: '/api/v1/readings/waits', role: 'viewer', phase: 'Agent' },
)

reg(
  'get_wall_blocks',
  'The times a platform action\'s tier stopped an action and made it a card (read-only, viewer; LAW-1 五 5), over the last days (default 30, at most 90): folded into walls (one tier of one action), each with its count, the seats that hit it and the cards\' scopes. From the event ledger\'s approval_seen, so pruned approval records still count; a card recorded before the requester was carried counts for its wall with the seat unmeasured. The evaluation readout\'s wall_blocks adds the agent guard\'s blocks; this one is the cards alone.',
  {
    days: z.number().int().min(1).max(90).optional().describe('Default 30'),
  },
  async ({ days }) => jsonResult(await platformGet('/api/v1/readings/wall-blocks' + (days !== undefined ? '?days=' + days : ''))),
  { level: 'read', method: 'GET', route: '/api/v1/readings/wall-blocks', role: 'viewer', phase: 'Agent' },
)

reg(
  'get_evaluation_readings',
  'The evaluation readout (LAW-8, read-only): the numbers an evaluation uses, computed by the system from kept records over a closed window (the last `days` whole days in America/Chicago that have ended; default 7, max 31, or up to 92 when name holds only law_blocks, law_wait_minutes or law_wait_minutes_total, without compare or series), the same value whoever reads it and whenever. Returns {window, definition_version, readings: [{name, labels, value, unit, status, samples, min_samples, window, definition: {version, source, rule, code}, provenance, note}]}. status ok has a value; too_few means fewer samples than min_samples (no percentile is given) or a record that covers too little of the window; unmeasured means no records (value null; say "unmeasured", never compute it yourself). Names include ci_run_p50_seconds, ci_queue_p50_seconds, ci_success_ratio (per pipeline), ci_failures (failed CI runs per pipeline and failed task, e.g. test-api or code-health; unrecorded when the evidence ledger names none), delivery_success_ratio, owner_actions, owner_wait_p50_seconds, prod_deploys, main_to_prod_p50_seconds, metric_coverage_ratio (per scope), bus_events (per env and event type), bus_outage_minutes, alert_activations (per alertname and severity), agent_actions (per law and outcome), action_rollback_declared_ratio (per law), post_release_fixes, plan_nodes_done, wall_blocks (per kind, wall and seat), guard_blocks, checkup_coverage, law_scan_<scan>. name keeps only those readings (comma-separated). to (YYYY-MM-DD, a day that has ended) is the window\'s last day instead of yesterday. compare=true sets each reading beside the window before it (prev, prev_status, delta). series=day answers one reading per day of the window for the named readings, from the event ledger only (needs name; not with compare).',
  {
    days: z.number().int().min(1).max(92).optional().describe('Default 7; over 31 only for the law readings'),
    name: z.string().regex(/^[a-z0-9_]{1,64}(,[a-z0-9_]{1,64}){0,15}$/).optional().describe('One name or several, comma-separated'),
    to: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/).optional().describe('Last day of the window, YYYY-MM-DD in America/Chicago'),
    compare: z.boolean().optional(),
    series: z.enum(['day']).optional(),
  },
  async ({ days, name, to, compare, series }) => {
    const q = new URLSearchParams()
    if (days !== undefined) q.set('days', String(days))
    if (name) q.set('name', name)
    if (to) q.set('to', to)
    if (compare) q.set('compare', '1')
    if (series) q.set('series', series)
    const qs = q.toString()
    return jsonResult(await platformGet('/api/v1/readings/evaluation' + (qs ? '?' + qs : '')))
  },
)

reg(
  'get_brief',
  GET_BRIEF_DESCRIPTION,
  {
    b: z.string().regex(/^(?:[a-z0-9-]{1,40}|note-[0-9a-f]{12}@[a-z-]{1,40})(?:,(?:[a-z0-9-]{1,40}|note-[0-9a-f]{12}@[a-z-]{1,40})){0,19}$/).optional().describe('Blocks, comma-separated; default all'),
    pipeline: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional().describe('One CI pipeline by short name'),
    domain: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional().describe('One domain id'),
    days: z.number().int().min(1).max(31).optional().describe('Default 7'),
    view: z.enum(['table', 'trend', 'share']).optional().describe('How blocks are drawn: table (default), trend (per day), share (parts of the whole)'),
    line: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/).optional().describe('One line by seat id (line-plan needs it; needs-owner and line-alive narrow to it)'),
    goal: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,15}$/).optional().describe('line-plan: only the items under one of the line\'s goals (G2)'),
    round: z.string().regex(/^(R[1-9][0-9]{0,4}|next)$/).optional().describe('line-plan: the round shown (R1), or next for the candidates; default the round going on'),
    part: z.string().regex(/^[a-z-]{1,40}(,[a-z-]{1,40}){0,19}$/).optional().describe('line-plan sections to keep, comma-separated: goal, tiles, needs-you, in-progress, recent, not-started, done, handed-out, debt, decisions, changed; default all, standard order'),
    words: z.boolean().optional().describe('line-plan: add the line\'s own text per item'),
  },
  async ({ b, pipeline, domain, days, view, line, goal, round, part, words }) => ({ content: [{ type: 'text' as const, text: await briefText({ b, pipeline, domain, days, view, ...(line ? { line } : {}), ...(goal ? { goal } : {}), ...(round ? { round } : {}), ...(part !== undefined ? { part } : {}), ...(words ? { words } : {}) }, platformGet, undefined, platformGetText, platformGetViewed) }] }),
  { level: 'read', role: 'viewer', phase: 'Agent' },
)

reg(
  'put_brief_note',
  PUT_BRIEF_NOTE_DESCRIPTION,
  { text: z.string().min(1).max(4000).describe('The note, plain text'), days: z.number().int().min(1).max(31).optional().describe('The window the words are about (the address days), when they say better or worse'), line: z.string().regex(NOTE_LINE).optional().describe('The seat or line this note is for; lets its latest note be found without an id') },
  async ({ text, days, line }) => jsonResult(await putBriefNote(text, putArtifact, days, line)),
)

reg(
  'wait_for_event',
  WAIT_FOR_EVENT_DESCRIPTION,
  {
    types: z.string().min(1).max(400).describe('Comma list of registered event types, e.g. git.main.advanced'),
    match: z.string().max(200).optional().describe("A substring of the event's subject, e.g. bifrost-platform@"),
    after: z.string().regex(/^[0-9]+\.[0-9]+$/).optional().describe('The next cursor of the previous call; left out: from now'),
    since: z.string().refine(isRFC3339, 'an RFC 3339 date and time, as 2026-11-20T00:00:00Z').optional().describe('Read back from this RFC 3339 time (at most 24 hours); not with after'),
    limit: z.number().int().min(1).max(100).optional().describe('At most this many events per call (1 to 100)'),
    wait_seconds: z.number().int().min(0).max(BUS_WAIT_MAX_SECONDS).optional().describe('Default 25'),
    client: z.string().regex(/^[\x21-\x7e]{1,40}$/).optional().describe('Who waits, for the receipts; default mcp'),
  },
  async (args) => jsonResult(await platformGet(busEventsPath(args))),
)

reg(
  'get_bus_states',
  GET_BUS_STATES_DESCRIPTION,
  {
    type: z.string().regex(/^[a-z]+\.[a-z]+\.[a-z]+$/).describe('A registered state type, e.g. cluster.workload.changed'),
    tenant: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/).optional().describe('Default rocket'),
  },
  async (args) => jsonResult(await platformGet(busStatesPath(args))),
)

reg(
  'record_privilege_use',
  RECORD_PRIVILEGE_USE_DESCRIPTION,
  {
    what: z.string().min(1).max(300).regex(/^[^\n]+$/).describe('In a line, what the Owner pushed'),
    stuck_because: z.string().min(1).max(300).regex(/^[^\n]+$/).describe('In a line, why it was stuck'),
    who: z.string().regex(/^[a-z][a-z0-9_.:-]{0,63}$/).optional().describe('Whose privilege; default owner'),
    cause: z.enum(['contract', 'owner_undecided', 'tool']).optional().describe("Triage's judgement, when known"),
  },
  async (args) => jsonResult(await platformPost('/api/v1/bus/privilege', args)),
)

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
)
reg(
  'list_regressions',
  LIST_REGRESSIONS_DESCRIPTION,
  {
    repo: repoName.optional().describe('One repository; left out: all'),
    open: z.boolean().optional().describe('Default true: only those with no fix'),
  },
  async (args) => jsonResult(await platformGet(regressionsPath(args))),
)

reg(
  'get_full_ci',
  'What the daily full CI recorded: its last 20 notes, newest first (read-only). The daily full run of main is the run that catches a module wrongly left out of a landing\'s own CI. Returns {runs: [{at, text, full_ci}]}. text is the note as written. full_ci.started: the runs a day started (a note that says only that). full_ci.run: a RED full run, of full_ci.commit, with failed_tasks (the pipeline tasks that failed; absent when none could be read), failed_key (the failed Go tests, space separated, when known), suspects: [{commit, subject, run, modules}] (the commits landed since the last green full run whose own CI run left a module out: run is that run, modules its run-modules as written, see get_unit_runs), unread (how many landed commits\' own run could not be read: these are not cleared, they are unknown), unreconciled (why the landings could not be looked at, or not all of them; when it is set an empty suspects list does not mean "none"). A red run with no suspects, no unread and no unreconciled: no landed commit left a module out. Notes written before 2026-11-14 may carry other keys (mission, open_mission, deviation); ignore them. An empty runs list means nothing has been recorded on this platform (the loop runs on PROD only).',
  {},
  async () => jsonResult(await platformGet(FULL_CI_PATH)),
)

reg(
  'check_full_ci_landings',
  'What the reconciliation of a red daily full run WOULD name, for two commits you give; it writes nothing and starts nothing (read-only). green is the commit of the last green full run, red the commit of the red one; both on the repository\'s main. Returns {repo, green, red, landings: [{commit, subject, run?, modules?, read, suspect}], suspects, unread, unreconciled?, run?, failed_tasks?}. landings are main\'s first-parent commits after green up to red, newest first, at most 30. For each: read is "ok" (run is the commit\'s own CI run, not one that reused another\'s verdict, and modules its run-modules as written), "no_run" (no run of its own that says which modules ran: unknown, not cleared) or "error" (the run could not be read); suspect is true when its own run left a module out (modules is neither "*" nor empty). suspects and unread count them. unreconciled is set when more than 30 commits landed and only the newest 30 were looked at. With run (a CI run\'s name), failed_tasks names that run\'s pipeline tasks that failed (an empty list: none failed). A green that is not behind red on main\'s first-parent line is an error. Use it to see which landings reached main with a module left out of their own CI, without waiting for a red full run.',
  { repo: REPO, green: SHA, red: SHA, run: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).optional().describe('A CI run whose failed tasks to name') },
  async ({ repo, green, red, run }) =>
    jsonResult(await platformGet(fullCICheckPath(repo, green, red, run))),
)

reg(
  'request_unit_evidence',
  'Have the platform run the unit tasks of one commit that the evidence ledger has no verdict on (operator, tier B). It computes the commit\'s plan and creates the TaskRuns that are not there yet; a run is named by its plan and number, so asking twice starts nothing twice. Returns {repo, commit, plan, mode, tasks, to_run, created: [run names], present, deferred, retried: [run names], refused: [why a task cannot be dispatched], lost: [runs the cluster lost twice]}. deferred counts runs put off because the platform\'s limit of unit runs at a time is reached: ask again later. Results arrive in the ledger as the runs finish; read them with get_unit_plan. Answers 409 while unit dispatch is off on that platform.',
  {
    repo: z.string().describe('Repository name, e.g. bifrost-platform'),
    commit: z.string().regex(/^[0-9a-f]{40}$/, 'a 40-character lowercase git SHA'),
  },
  async ({ repo, commit }) => jsonResult(await platformPost('/api/v1/units/evidence', { repo, commit })),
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
  'Prometheus telemetry overview snapshot (preset metrics)',
  { namespace: z.string().optional().describe('Optional K8s namespace filter') },
  async ({ namespace }) => {
    const qs = namespace != null && namespace !== '' ? `?ns=${encodeURIComponent(namespace)}` : ''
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

reg(
  'plan_manifest',
  'Render a git path at a full commit and return a plan id. Tier B.',
  {
    repo: z.string().describe('Repository name from the actuation policy'),
    path: z.string().describe('Path inside the repository'),
    commit: z.string().describe('Full 40-character git SHA'),
  },
  async ({ repo, path, commit }) =>
    jsonResult(await platformPost('/api/v1/actuation/manifests/plan', { repo, path, commit })),
  { level: 'routine', method: 'POST', route: '/api/v1/actuation/manifests/plan', role: 'operator', phase: 'Agent' },
)

reg(
  'apply_manifest',
  'Apply the objects of one plan (the plan_id plan_manifest returned) and return {apply_run, tier}. The call goes to the apply route itself and never creates an approval request. A tier C or D plan is applied only when the signed release policy covers it (the namespace, kinds and paths the policy lists, every object last applied by the platform\'s applier); otherwise nothing is applied and the answer is {started: false, error: "approval required", action, release_policy: [the policy\'s reasons], note}: create the request yourself with request_action (action apply_manifest, params {plan_id}). Read the plan\'s diff first (get_delivery_run_logs on the plan id).',
  {
    ...actionTraceFields,
    plan_id: z.string().describe('The plan_id plan_manifest returned'),
  },
  async ({ plan_id, reason, unchecked, rollback }) =>
    jsonResult(await platformPost('/api/v1/actuation/manifests/apply', { plan_id, reason, unchecked, rollback })),
  { level: 'confirm', method: 'POST', route: '/api/v1/actuation/manifests/apply', role: 'operator', phase: 'Agent' },
)

reg(
  'create_job_from_cronjob',
  'Create one Job from a CronJob. Tier follows the actuation policy; denied namespaces are refused.',
  {
    namespace: z.string(),
    cronjob: z.string(),
  },
  async ({ namespace, cronjob }) =>
    jsonResult(await platformPost('/api/v1/actuation/jobs/from-cronjob', { namespace, cronjob })),
  { level: 'routine', method: 'POST', route: '/api/v1/actuation/jobs/from-cronjob', role: 'operator', phase: 'Agent' },
)

reg(
  'delete_finished_jobs',
  'Delete Jobs that are Complete or Failed, and finished probe Pods. Provide names or label_selector.',
  {
    namespace: z.string(),
    names: z.array(z.string()).optional(),
    label_selector: z.string().optional(),
  },
  async ({ namespace, names, label_selector }) =>
    jsonResult(
      await platformPost('/api/v1/actuation/jobs/delete-finished', {
        namespace,
        ...(names != null ? { names } : {}),
        ...(label_selector != null && label_selector !== '' ? { label_selector } : {}),
      }),
    ),
  { level: 'routine', method: 'POST', route: '/api/v1/actuation/jobs/delete-finished', role: 'operator', phase: 'Agent' },
)

reg(
  'run_probe_pod',
  'Run a short-lived probe Job from an allow-listed image. env_from is a Deployment name in the same namespace.',
  {
    namespace: z.string(),
    image: z.string(),
    command: z.array(z.string()),
    args: z.array(z.string()).optional(),
    env_from: z.string().optional(),
    timeout_seconds: z.number().int().min(1).max(900).optional(),
  },
  async ({ namespace, image, command, args, env_from, timeout_seconds }) =>
    jsonResult(
      await platformPost('/api/v1/actuation/probes', {
        namespace,
        image,
        command,
        ...(args != null ? { args } : {}),
        ...(env_from != null && env_from !== '' ? { env_from } : {}),
        ...(timeout_seconds != null ? { timeout_seconds } : {}),
      }),
    ),
  { level: 'routine', method: 'POST', route: '/api/v1/actuation/probes', role: 'operator', phase: 'Agent' },
)

reg(
  'request_action',
  'First check your seat card: what your line\'s permissions cover you decide and do yourself, and do not ask or file here (LAW-5 三). Create an approval request and return its id and number (#n). Does not run the action. The answer carries to_owner: a non-empty note means this card goes to the Owner\'s phone although it is neither a law ticket nor one of the six classes (LAW-6 二); do what the note says. When the Owner decides, the decision comes to this thread\'s platform inbox and is on the card (status, decided_by): read it with get_request or wait_for_request; do not ask the Owner whether he approved.',
  {
    action: z.string().describe('Action id from the approvals catalog'),
    params: z.record(z.string(), z.unknown()).optional().describe('Parameters signed into the approval'),
    reason: z.string().describe('Why this action is requested'),
    rollback: z.string().describe('How to undo it if the approval is executed'),
    work_id: z.string().optional().describe('Work item this request belongs to: W-n, TD-n or LANE-name'),
    requester_thread: z.string().optional().describe('One line naming the requesting thread'),
    drill: z.boolean().optional().describe('A drill: shown on the pages and in the notice as one, never approved, nothing runs'),
    owner_class: z.enum(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HW', 'NR']).optional().describe('Only when this request is one of the six classes that stay the Owner\'s: H1 trading and money, H2 credentials and secrets, H3 deleting or changing data, H4 Trade PROD release, H5 signed rules and the trust root, H6 auto mode rules; HW, a hardware, network or architecture change (LAW-6 二 3); or NR, an action with no way back that fits no other kind and for which a way back could not be added first (LAW-6 二). Leave it out otherwise: the readings count such a card as daily, a card that should not have reached the Owner'),
  },
  async ({ action, params, reason, rollback, work_id, requester_thread, drill, owner_class }) =>
    jsonResult(await requestAction({ action, params, reason, rollback, work_id, requester_thread, drill, owner_class })),
  { level: 'routine', method: 'POST', route: '/api/v1/approvals', role: 'operator', phase: 'Agent' },
)

reg(
  'withdraw_request',
  'Withdraw an approval card THIS thread built, before an executor has claimed it (a card built wrong or made moot; the Owner should not be asked to reject it). reason is required. The card ends rejected with a reason that starts "withdrawn by requester". It only narrows: it cannot approve or run anything, another thread\'s card is refused, and a card already running or run is refused. Returns {id, status, withdrawn}.',
  {
    id: z.string().describe('Approval id (appr_…) or number (57 or #57)'),
    reason: z.string().min(1).max(500).describe('Why the card is taken back, one line'),
  },
  async ({ id, reason }) => jsonResult(await platformPost(`/api/v1/approvals/${encodeURIComponent(id)}/withdraw`, { reason })),
  { level: 'routine', method: 'POST', route: '/api/v1/approvals/{id}/withdraw', role: 'operator', phase: 'Agent' },
)

reg(
  'get_request',
  'Read one approval request by id (appr_…) or number (57 or #57)',
  { id: z.string() },
  async ({ id }) => jsonResult(await getRequest(id)),
  { level: 'read', method: 'GET', route: '/api/v1/approvals/{id}', role: 'viewer', phase: 'Agent' },
)

reg(
  'classify_action',
  'The level a catalogued action would get with these exact params, without creating or running anything: {action, tier, base_tier}. tier B runs at once when called; C and D become a card the Owner decides. base_tier is the catalog\'s level (GET /api/v1/actions); tier differs from it where the level depends on the params (e.g. poweroff_compute_node is B only for the on-demand compute node).',
  {
    action: z.string().describe('Action id, as GET /api/v1/actions lists it, e.g. poweroff_compute_node'),
    params: z.record(z.string(), z.unknown()).optional().describe('The params you would call it with, e.g. {"name": "gpu-server"}'),
  },
  async ({ action, params }) => jsonResult(await classifyAction(action, params ?? {})),
  { level: 'read', method: 'POST', route: '/api/v1/actions/{id}/classify', role: 'viewer', phase: 'Agent' },
)

reg(
  'list_requests',
  `List approval requests: {approvals: [...]}, newest created first. status is pending (default), open (pending, approved, running, unknown) or all, and is applied by the server. action and limit are filtered by this tool: with either, only requests of that action are kept, at most limit of them (default ${REQUESTS_DEFAULT_LIMIT}, max ${REQUESTS_MAX_LIMIT}), and the answer also carries matched (requests that passed) and returned. With neither, the whole list is returned.`,
  {
    status: z.enum(['pending', 'open', 'all']).optional(),
    action: z.string().optional().describe('Exact action id, e.g. start_pipeline_run'),
    limit: z.number().int().min(1).max(REQUESTS_MAX_LIMIT).optional().describe(`Newest first; default ${REQUESTS_DEFAULT_LIMIT} when action is given, max ${REQUESTS_MAX_LIMIT}`),
  },
  async ({ status, action, limit }) => jsonResult(await listRequests(status ?? 'pending', { action, limit })),
  { level: 'read', method: 'GET', route: '/api/v1/approvals', role: 'viewer', phase: 'Agent' },
)

reg(
  'wait_for_request',
  'Poll an approval until executed, failed, rejected, expired, unknown, or the timeout. approved and running keep waiting.',
  {
    id: z.string().describe('Approval id (appr_…) or number (57 or #57)'),
    timeout_seconds: z.number().int().min(1).max(600).optional().describe('Default 120, max 600'),
  },
  async ({ id, timeout_seconds }) => jsonResult(await waitForRequest(id, timeout_seconds ?? 120)),
  { level: 'read', method: 'GET', route: '/api/v1/approvals/{id}', role: 'viewer', phase: 'Agent' },
)

registerQuestionTools(reg)

// The agent runtime (design v5 §5.2 「MCP 工具」). Writes are recorded as
// this thread; see runtimeTools.ts.
reg('whoami', 'Agent runtime: who this caller is, who its writes are recorded as and what it may do; and the roster seat its thread sits (seat, domain), what that seat decides alone and its walls, from its identity card (seat null: not seated; source: the roster and card read). Check this before asking anyone about a thing in your own seat', {}, async () =>
  jsonResult(await whoami()),
)

reg(
  'get_plan',
  `Agent runtime plan: the roots; with root, that subtree (each step's state and the event it came from); with node, one node in full. ${RUNTIME_DATA_NOTE}`,
  { root: z.string().optional(), node: z.string().optional() },
  async (input) => jsonResult(await getPlan(input)),
)


reg('get_plan_view', `One read-only plan snapshot, including external work freshness. Answers { note, body }: body is the platform's plan-view answer as it is. ${RUNTIME_DATA_NOTE}`,
  { root: z.string(), recent_cursor: z.string().optional() }, async (input) => jsonResult(await getPlanView(input)))
reg('get_law_brief', `The register of laws in brief, the same text the full server sends as its instructions when a session starts: one line a law (道 DAO, 根本法 CORE, 基本法 LAW, 领域法 ZONE), CORE-1's classes and DAO-2's beliefs item by item, and where to read more. A harness that does not show a server's instructions reads it here; call it when you start work. Read live from the register; get_laws has every law whole. ${RUNTIME_DATA_NOTE}`,
  {}, async () => {
    const r = (await platformGet('/api/v1/agentrt/laws')) as { laws?: Parameters<typeof lawBrief>[0] }
    return jsonResult({ brief: lawBrief(r?.laws ?? []) })
  })
reg('get_laws', `The register of laws (read-only): every law by number as it stands (version, text, status, the law_amend card that last changed it), and for each law how many of its standards are reached, missed and unmeasured (达到 reached; 部分 and 没达到 missed; 没核 or no conclusion unmeasured). Each law has domains: the domain ids of the places citing it, by the newest citers index (domains_as_of; null before the first index). An amend or repeal card must quote a law's text as it stands here. Pass clause (LAW-6.5, CORE-1.2 or LAW-6 五) for one clause instead: its text, its law's version, and where it lands as the map reads it (kinds and where, or exempt; null when it lands nowhere). Pass domain (a domain id such as plan or approvals) for the laws a seat of that domain works under: every DAO, CORE and LAW, and the ZONE laws a place in that domain cites. ${RUNTIME_DATA_NOTE}`,
  { clause: z.string().optional(), domain: z.string().optional() }, async (input) => jsonResult(await getLaws(input)))
reg('get_owner_issues', `The Owner's complaints, pains and needs as issues (read-only; one place every line reads; ISSUE-新): each issue is one thing he keeps saying, with his own words, how many times, first and last said, the owner_said message ids, where it goes (law-new, law-amend, enforce: the law is there and not enforced, rule: a domain's own rule, conflict: he decides, drop), the line or domain that acts on it (to), the law that answers it and, once that law is in force, said_after_law: how many times he said it again afterwards. Each issue has a stage: open (no law answers it, or he said it again after the law), watching (the law in force under 7 days, not said since), solved (7 days or more, not said since) or dropped; stage_since says when it entered that stage. An issue solved or dropped 30 days is archived and left out unless archived is true; nothing is deleted, and one said again is open again. Pass to (a domain id such as plan, approvals, audit, delivery, verification, compute, or ui) for your own business. Read your domain's issues before planning work in it. The list is brief: each issue's issue (its id, ISSUE-n), title, stage, action, status, to, times, first_at, last_at and laws, with the counts (total before limit, returned); sort last_at, first_at (newest first) or times (most first), and limit, cut it (the newest: sort last_at, limit 1). issue (ISSUE-n) answers that one issue whole, archived or not: his words (quotes), evidence ids, detail, gap; read it so before record_owner_issues. full true answers every issue whole with by_law. ${RUNTIME_DATA_NOTE}`,
  { to: z.string().optional(), archived: z.boolean().optional(), issue: z.string().optional(), sort: z.enum(['last_at', 'first_at', 'times']).optional(),
    limit: z.number().int().min(1).max(500).optional(), full: z.boolean().optional() }, async (input) => jsonResult(await getOwnerIssues(input)))
reg('write_memory', `Write what you learned or judged to the platform's memory store, the one home for agents' memory (LAW-18 一、六); a file in your machine's own memory is a cache, not a record. Each entry belongs to one domain (a domain id such as coordination, plan, approvals, delivery, audit) and one layer: domain (your domain's own judgements and lessons), between (what other domains need to know too: write it into a contract on the map and name it in contract), all (what every agent must keep: give it to the legislation line). Write your own domain's entries; reading another domain's is fine, writing it is recorded as cross_domain. Leave id out for a new entry; pass source (<harness>:<file>, for example claude:feedback_x.md) when you keep a local copy, and the same source finds the same entry again. Change an entry by writing it with its id; retire it with status retired. An interpretation or a precedent of a clause of the register of laws (LAW-20 四) names it in clause (LAW-<n> or LAW-<n>.<k>) with kind interpretation or precedent. An entry posted as it stands records nothing. Title is one line (at most 200 bytes), text at most 8000 bytes, 1 to 200 entries a call.`,
  { memories: z.array(z.object({ id: z.string().optional(), domain: z.string(), layer: z.enum(['all', 'between', 'domain']), title: z.string(), text: z.string(),
    source: z.string().optional(), contract: z.string().optional(), status: z.enum(['active', 'retired']).optional(),
    clause: z.string().optional(), kind: z.enum(['interpretation', 'precedent']).optional() }).strict()).min(1).max(200) },
  async (input) => jsonResult(await writeMemories(input)))
reg('get_ledger', `The lines' ledgers in the system (each line's goals, standards and items, decision 2026-12-02). Without line: every line with its goal and its items counted by state, and structure: the entries that do not fit the hierarchy, each kind apart with its ids (items_without_goal, items_outside_round_goal, parent_not_goal, dangling) and rounds_not_one_goal with each round's created_at; with line (a seat id such as 5-approvals): its goals, its standards with their versions, its items each with status, status_reason and evidence, and refs (items citing a standard changed since). A state is computed from the commits whose Work trailer names the item's work and from the audit's conclusions, never written: ok, pending, warn, fail, unknown (unmeasured, with the reason), boundary (waits on someone), info (a note). A whole line runs past 100,000 characters: open_only (with line) gives only its open items, each with id, title, state and why, work keys, whom it waits on and when it last changed, plus the rollup and the done count. brief (with line; with open_only and parent too) thins every goal, standard and item to id, title, state, work, the standards it cites and the first 200 characters of its text (a standard: its measure and its reading's state), to choose entries by without reading them whole. With line, the page leaves out by default what is put away: archived goals, rounds and items, closed goals (closed true: every round serving it past and nothing under it open, computed) with what sits under them, and past rounds; it counts them, with ids, under archived {goals, rounds, items, standards}; archived: true reads the page whole, and counts and percents are the same either way. With line, parent (a goal id of that line, e.g. 10-cockpit/G2) reads that goal whole and cuts the page to that goal and what sits under it, with the goal's rollup. done.recent holds the latest five done items; with line, done (all, or a round id such as 10-cockpit/R1) adds done.all: every done item, or those that were in that round, shaped as the open ones. A line with rounds lists them in rounds, each with standard_states: every standard the round names with its status now (ok or warn from its reading, with value and target; a standard with no reading reads the audit's newest conclusion on it, audited: 达到 ok, 部分 or 没达到 warn, none unknown with the reason). A goal no round serves (names in its goals or as its parent) reads as one round <goal>/R0 with implicit true: computed, not written, holding the items under the goal that name no round, with the goal's standards; it goes once the line writes the goal's first round. A round's parent is the one goal it serves, if any; included lists the other lines' items it takes in, each with its line, status and reason, and they count in its rollup. Delivery and verification read apart, neither moving the other: every item carries delivery {delivered, delivered_at, why}, from its commits alone (all live, the items that deliver it delivered, no more), never from standards, readings, audit or waits, and verification {state: none, waiting_delivery, verifying, overdue, met, accepted or short; verify_due; short_of}, from the dated or read standards it cites and the audit's conclusion on it; every rollup (line, goal, round) counts items_delivered of items_total as percent_delivered, with left_ids, the items not delivered; a round reads ready_to_close once every item in it is delivered, whatever its standards read. undelivered (with line) keeps in items only what is not delivered. ${RUNTIME_DATA_NOTE}`,
  { line: z.string().optional(), archived: z.boolean().optional().describe('With line: also list what is archived, closed or past (left out by default, counted under archived)'), open_only: z.boolean().optional(), brief: z.boolean().optional().describe('With line: each entry thinned to id, title, state, work, standards and the first 200 characters of its text'), parent: z.string().optional().describe('With line: a goal id of that line; only that goal and its standards and items'), done: z.string().optional().describe('With line: all, or a round id (<line>/R<n>); adds done.all'),
    undelivered: z.boolean().optional().describe('With line: items keeps only what is not delivered (commits not all live), done ones included') },
  async (input) => jsonResult(await getLedger(input)),
  { level: 'read', method: 'GET', route: '/api/v1/agentrt/ledger/lines', role: 'viewer', phase: 'Agent' })
reg('get_ledger_entry', `One ledger entry by its id (<line>/<G|S|I|N|D|R><n>, e.g. 5-approvals/S2), every version oldest first: cite a standard by id and read here whether it changed. ${RUNTIME_DATA_NOTE}`,
  { id: z.string() },
  async (input) => jsonResult(await getLedgerEntry(input)),
  { level: 'read', method: 'GET', route: '/api/v1/agentrt/ledger/entry', role: 'viewer', phase: 'Agent' })
reg('get_ledger_debt', `A line's technical debt: the entries of bifrost-trade-infra agent-config/TECH_DEBT.md whose 领域 line names the domains the line's seat sits (domain_id and also_domain_ids in the roster), each with id, priority, title, state, domain and the first line of its evidence, fix and ratchet, and first_seen {commit, at}: the commit that added it, from the map's walk of the file's history (absent while source.ages_measured is false, or when the walk never saw it added; not a guess), oldest_id and oldest_days (whole days since the oldest first_seen; null while no entry is dated), and where the file was read (repo, path, commit, at). Without line: the count by domain and the entries that name no domain; with entries true also every entry, each with its line (the seat whose domain owns it, absent when none) and first_seen. measured false with why when the file is not read: not zero. get_ledger (without line) gives each line's count as debt. ${RUNTIME_DATA_NOTE}`,
  { line: z.string().optional().describe('A seat id, e.g. 5-approvals'),
    entries: z.boolean().optional().describe('Without line: also list every entry with its line and first_seen') },
  async (input) => jsonResult(await getLedgerDebt(input)),
  { level: 'read', method: 'GET', route: '/api/v1/agentrt/ledger/debt', role: 'viewer', phase: 'Agent' })
reg('put_ledger_entry', `Write an entry of your own line's ledger as its next version (a thread that sits the line in the roster only; another line's is refused). id is <line>/<letter><n>: G goal, S standard (text says it, measure says how it is measured), I item (work names its Work trailer ids, each one token as the trailer writes it (TD-n, W-n, LANE-name, d5-ledger-measure), so its commits are its evidence; more true says work is still to come beyond the commits named, so the item stays pending when they all reach PROD until the line clears it; commits names repo@sha for commits made without that trailer, the sha as it is on main (the landing train rebases ready branches, so a sha from before landing is not on main); superseded lists repo@sha=repo@sha (abandoned commit = its replacement on main), or repo@sha= when nothing replaced it (text must explain why); these commits stay in evidence but leave progress counts; a non-main commit with the same Change-Id as a main commit the item also names is automatically superseded; dropped says why an item is no longer pursued and lists it with the decided ones; standards cites standard ids of any line; waiting_on says whom it waits on; delivered_by names items of any line (<line>/I<n>) that deliver this one, for a plan other lines carry out: their states and commits are read as its own, one level deep (measured_by items); request names the approval card or question it waits on, approval:<number or id> or question:<number or id>: the item reads boundary while that is open, and stops waiting once it is decided or expired), N note (e.g. where an old Artifact ledger went), D decided (weighed and not done: text says why, revisit when to weigh it again), V verification (what is checked once items are delivered, apart from their delivery: verifies names the items (<line>/I<n>), how reading (the readings of the standards it cites), audit (the audit's conclusion on the V) or self (the owner line's conclusion on the V), after <n>h or <n>d past the last of them delivered is when it is judged, owner the seat that checks (default 12-audit, the line itself for self), fixed_by the items that make up a short result; it reads check.state waiting_delivery, not_due, verifying, passed, short (fix_planned false when no fixed_by) or overdue (no conclusion a day past due), counts in no round and no rollup, and the line page lists it under verifications), R round (a stretch of the line's work: text its scope, goals and standards what it is measured by, planned_start, started and ended RFC 3339 times, decided_by what decided it (an owner_said message id or a decision card); its state past, current or scheduled is computed. expected_close on a round and expected_by on a standard are the line's own word on when it expects the round closed or the standard met (RFC 3339), read back with who wrote it and when; deferred_to on a standard names the round it was put off to (<line>/R<n>, written first), shown in every other round that names the standard; verify_after on a standard (<n>h or <n>d) is how long after an item citing it ships the reading is judged: the item reads shipped_at (computed) and verify_due = shipped_at + verify_after (else the standard's expected_by), past which a reading still short reads warn; a standard with no reading gates its items the same way only once dated (expected_by or verify_after), by the audit's conclusion on it (none yet: verifying); a shipped item verifying in no round is no candidate and the line page lists it under verifying by verify_due; with merge, null clears them. parent on a round names the one goal it serves (goals then empty or that goal): only items under that goal go in it, and that goal has one current round; a round without a parent may list several goals and the line has one such current round. includes on a round names other lines' items (<line>/I<n>) it takes in, for a project one line leads and others do: each stays in its own line's ledger and counts in the round from its state there; e.g. {"id":"10-cockpit/R3","kind":"round","title":"…","parent":"10-cockpit/G2","standards":["10-cockpit/S5"],"includes":["5-approvals/I20"]}). round on an item names the round of its own line it is in now (<line>/R<n>, written first); moving it to the next round is how an item is carried, and its stays and how it left each (done, carried, dropped, open) are read from its versions; in a line with rounds, an open item with no round is a candidate. measure on an item is its own word on how its landing is measured when no Work id, commit or standard with a reading does (reads measured_by self; every item reads measured_by reading, commits, self or none, and an item citing a standard bound to a reading stays pending until the reading meets its target, even with every commit on PROD). parent names the goal (it must be a goal already written; a standard's parent too). wait {what, since, max_minutes, escalate_to, on} is what an item waits on (past it the item reads warn); on optionally names the items (<line>/I<n>) or seats (a line id, or owner) it waits on, so the overview's structure can list waits that go round in a cycle (wait_cycles), lines waiting on each other (seat_wait_pairs) and waits on words alone with no due time (waits_unowned); handed_to {line, at} hands an item to another line; reading {source approvals (name to_owner.<kind>) or evaluation (a get_evaluation_readings name), target, better higher or lower (default lower: at most the target), labels naming one row of a reading with a row per label set} binds a standard to a number the platform computes. There is no state or percent to write: reads compute them; an item whose commits are all on PROD (or, for a manifest, applied by apply_manifest) reads ok and folds into done. The entry sent replaces the newest version whole: a field left out is cleared; a whole write that changes an existing id's title or parent is refused with the next free id (to edit, send merge true). Ids named as parent, goals, standards or includes must hold an entry of that kind, or the write is refused. With merge true only the fields sent change on the newest version (one must exist; a field sent empty, "" or [], is cleared; superseded also accepts null to clear), so id and the fields to change are enough. archived on a goal, a round or an item says why the line puts it away (up to 300 bytes; "" with merge takes it back): get_ledger then leaves it out by default, counted under archived, and no count or percent changes. An entry sent unchanged records nothing. The receipt's hints say what an item lacks (nothing measuring it, a Work id another item also names, a wait that never turns warn).`,
  { id: z.string(), merge: z.boolean().optional(), line: z.string().optional(), kind: z.enum(['goal', 'standard', 'item', 'note', 'decided', 'round', 'verification']).optional(), title: z.string().optional(), text: z.string().optional(), measure: z.string().optional(),
    parent: z.string().optional(), standards: z.array(z.string()).max(20).optional(), work: z.array(z.string()).max(20).optional(), commits: z.array(z.string()).max(20).optional(), superseded: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}@[0-9a-f]{7,40}=(?:[a-z0-9][a-z0-9-]{0,62}@[0-9a-f]{7,40})?$/)).max(20).nullable().optional(), dropped: z.string().optional(), waiting_on: z.string().optional(), request: z.string().optional(), refs: z.array(z.string()).max(20).optional(), delivered_by: z.array(z.string()).max(20).optional(), more: z.boolean().optional(),
    wait: z.object({ what: z.string(), since: z.string(), max_minutes: z.number().int().min(1).max(43200), escalate_to: z.string(), on: z.array(z.string()).max(20).optional() }).strict().optional(),
    handed_to: z.object({ line: z.string(), at: z.string() }).strict().optional(),
    reading: z.object({ source: z.enum(['approvals', 'evaluation']), name: z.string(), target: z.number().finite(), better: z.enum(['higher', 'lower']).optional(), labels: z.record(z.string(), z.string()).optional(), unit: z.string().optional() }).strict().optional(),
    revisit: z.string().optional(), round: z.string().optional(), goals: z.array(z.string()).max(20).optional(), includes: z.array(z.string()).max(50).optional(),
    planned_start: z.string().optional(), started: z.string().optional(), ended: z.string().optional(), decided_by: z.string().optional(),
    expected_close: z.string().nullable().optional(), expected_by: z.string().nullable().optional(), deferred_to: z.string().nullable().optional(), verify_after: z.string().nullable().optional(), archived: z.string().optional(),
    verifies: z.array(z.string()).max(20).optional(), how: z.enum(['reading', 'audit', 'self']).optional(), after: z.string().optional(), owner: z.string().optional(), fixed_by: z.array(z.string()).max(20).optional() },
  async (input) => jsonResult(await putLedgerEntry(input)),
  { level: 'routine', method: 'PUT', route: '/api/v1/agentrt/ledger/entry', role: 'operator', phase: 'Agent' })
reg('get_memories', `Read the platform's memory store (LAW-18 六). Pass domain for a domain's entries with their text (read your own domain's before working in it), or id for one entry; another domain's entries are read when you need them and the read is recorded. Without domain or id the answer is an index (id, domain, layer, title, source, version) without text. layer narrows (all, between, domain); source finds the entry of a local copy; clause (LAW-<n> or LAW-<n>.<k>) gives that clause's entries with their text, kind narrows them to interpretation or precedent; retired true includes retired entries. titles_only true answers only each entry\'s id, layer and title, even with domain (list your domain's titles at start, then read the entries you need by id); q keeps the entries whose title or text holds it, case ignored (with domain they come with text, without it as an index). ${RUNTIME_DATA_NOTE}`,
  { id: z.string().optional(), domain: z.string().optional(), layer: z.enum(['all', 'between', 'domain']).optional(), source: z.string().optional(), clause: z.string().optional(), kind: z.enum(['interpretation', 'precedent']).optional(), q: z.string().max(200).optional(), titles_only: z.boolean().optional(), retired: z.boolean().optional() },
  async (input) => jsonResult(await getMemories(input)))
reg('report_local_memory_counts', `Report, for one machine and harness, how many of its own memory files there are and how many name no entry of the memory store by source (LAW-18 s4; a file counts once, index files such as MEMORY.md do not). One record per report; get_memory_readings shows each machine's latest in by_host. host is the machine's name, harness claude, codex or the like; at (RFC 3339) defaults to now. 1 to 50 counts a call.`,
  { counts: z.array(z.object({ host: z.string(), harness: z.string(), files: z.number().int().min(0), without_entry: z.number().int().min(0), at: z.string().optional() }).strict()).min(1).max(50) },
  async (input) => jsonResult(await reportLocalMemoryCounts(input)))
reg('get_memory_readings', `The memory store's readings for LAW-18, computed from the ledger now (not archived): entries by domain and layer, entries with a local source (s4), entries whose domain is not in the ownership table, writes into another domain and by writers the roster does not seat (s6), and of the entries another domain read, how many became contracts (s7); and by_clause, the active entries about each clause of the register of laws by kind (interpretation, precedent). ${RUNTIME_DATA_NOTE}`,
  {}, async () => jsonResult(await getMemoryReadings()))
reg('maintain_law_text', `Keep a law's text without a law ticket (LAW-20 三), one version: the legislation line only (a plan seat; others are refused). before is the law's text as it stands (get_laws); after its whole new text; measures (standard id to new measure text) change a measure, never the standard. table has the eight items of LAW-20 二 (scope, modality, condition, executor, enforcement, numbers, standard, frame), each saying 不变 and how: a version that changes any of them is a law ticket instead. The 道 and the fundamental law are refused. The answer says whether the version must be checked one by one (a number, a clause count, a reference or a measure moved); the audit line judges every version after the fact, and meaning_changed reverts it.`,
  { code: z.string(), before: z.string(), after: z.string(), measures: z.record(z.string(), z.string()).optional(),
    table: z.record(z.string(), z.string()), kinds: z.array(z.enum(['wording', 'cross_ref', 'split_merge', 'head', 'numbering', 'measure_impl'])).optional(), batch: z.string() },
  async (input) => jsonResult(await maintainLawText(input)))
reg('judge_law_text', `The audit line's verdict on one text version of a law (LAW-20 三): ok, or meaning_changed with a note saying which of the eight items changed; an audit seat only. meaning_changed on the law as it stands reverts it (a text_revert version) and the legislation line brings a law ticket; with later versions on top it is recorded and later is set. One verdict per version.`,
  { code: z.string(), version: z.number().int().min(1), verdict: z.enum(['ok', 'meaning_changed']), note: z.string().optional() },
  async (input) => jsonResult(await judgeLawText(input)))
reg('get_law_maintenance', `LAW-20's readings (s-living), computed from the ledger now: every text version (must_check and why, verdict and when), versions per ISO week, reverts, versions with no verdict two working days on (overdue_open) and verdicts that came later than that (checked_late), whether sampling is on (two weeks in a row over ten versions), and the count over LAW-20's first 30 days. ${RUNTIME_DATA_NOTE}`,
  {}, async () => jsonResult(await getLawMaintenance()))
reg('record_owner_issues', `Record issues in the Owner's issue book (the legislation line files them; the audit line too): each issue is a whole replacement, not a patch, so read it first with get_owner_issues issue=<ISSUE-n> (or full true for every one) and send it back with your change; a field left out is cleared. Leave out the read-only fields (version, by, at, said_after_law, stage, stage_since, archived). An issue sent as it stands records nothing. 1 to 500 a call; each version names its writer.`,
  { issues: z.array(z.object({
    issue: z.string(), title: z.string(), kinds: z.array(z.string()).optional(), action: z.string(), detail: z.string().optional(),
    to: z.string().optional(), law_ref: z.string().optional(), gap: z.string().optional(), status: z.string(),
    evidence: z.array(z.string()), quotes: z.array(z.string()).optional(), times: z.number().int().min(0),
    first_at: z.string(), last_at: z.string(), laws: z.array(z.string()).optional(), law_in_force_at: z.string().optional(),
    round: z.number().int().optional(), lower_fixed_at: z.string().optional(), lower_fix: z.string().optional(),
  }).strict()).min(1).max(500) },
  async (input) => jsonResult(await recordOwnerIssues(input)))
reg('get_owner_said', `What the Owner said in the agent threads, as the session transcripts hold it (read-only): his own typed messages, collected automatically by the session hook and recorded once, secrets replaced before they left the machine. since is RFC 3339 (default the last 7 days), limit at most 1000, oldest first. The issues (get_owner_issues) are drawn from these. ${RUNTIME_DATA_NOTE}`,
  { since: z.string().optional(), limit: z.number().int().min(1).max(1000).optional() }, async (input) => jsonResult(await getOwnerSaid(input)))
// registerTool accepts an intact Zod object; legacy tool(rawShape) would
// recreate a stripping object and silently discard misspelled bindings.
if (!allow || allow.has('register_external_work')) {
  server.registerTool('register_external_work', {
    description: 'Register external work before starting it. Registration grants no execution or completion authority. artifact_id names the work\'s description, uploaded first with put_artifact (kind "other", media_type "application/json"). The description is one JSON object with exactly these nine fields, all required, no others: {"v": 1, "kind": "agentrt.external_work/v1", "task": "Add release-policy tools to the MCP server", "executor": "claude-code", "provider": "anthropic", "repo": "bifrost-platform", "branch": "w2b/mcp", "acceptance_refs": ["mcp/platform type-check and tests pass"], "estimate_minutes": [30, 90]}. Every text is non-empty and at most 2000 bytes; acceptance_refs has at least one entry; estimate_minutes is two integers [low, high] with 0 <= low <= high. Place the work on a plan node with root and plan_node_id, or, when it has none, by work_id alone (TD-n, W-n or LANE-...); a later linked event can still bind it to a node. Returns {external_work_id, event_id, seq, state, plan_url, registered_at}.',
    inputSchema: z.object({
      idempotency_key: z.string().min(1), root: z.string().optional(), plan_node_id: z.string().optional(), work_id: z.string().optional(), source_run_key: z.string(), artifact_id: z.string(),
      mission_id: z.string().optional(), task_id: z.string().optional(), observed_at: z.string().optional(),
    }).strict(),
  }, async (input) => jsonResult(await registerExternalWork(input)))
}
if (!allow || allow.has('record_external_work_event')) {
  server.registerTool('record_external_work_event', {
    description: 'Append an external work observation and return {external_work_id, event_id, seq, state, plan_url}. Submitted is not verified or done. seq is optional: leave it out and the platform assigns the next one; given, it must be the work\'s last seq + 1. idempotency_key is optional: leave it out and one is generated and returned as idempotency_key; to retry an event, send it again with the same key. commit_shas (full lowercase SHAs) may be named on heartbeat and submitted events; the report digests and exit_code on submitted only.',
    inputSchema: z.object({
      external_work_id: z.string(), idempotency_key: z.string().min(1).optional(), seq: z.number().int().min(1).optional(),
      type: z.enum(['started', 'heartbeat', 'submitted', 'cancelled', 'linked']), observed_at: z.string().optional(),
      root: z.string().optional(), plan_node_id: z.string().optional(), mission_id: z.string().optional(), task_id: z.string().optional(),
      report_path_digest: z.string().optional(), report_digest: z.string().optional(), commit_shas: z.array(z.string().regex(COMMIT_SHA, 'a full lowercase git SHA')).max(100).optional(), exit_code: z.number().int().optional(),
    }).strict(),
  }, async (input) => jsonResult(await recordExternalWorkEvent(input)))
}

registerMessageTools(reg)
registerWorkOrder(reg)
startMemorySync()
if (!sessionFellBack() && stampsSession()) {
  writeStamp(bifrostSessionId())
  if (bridgeFocus === '') startReloadWatch(bifrostSessionId())
  startCodeWatch()
}

reg(
  'get_release_window',
  'Release window: who holds it, until when, and who is queued behind (position, waited, until).',
  {},
  async () => jsonResult(await getReleaseWindow()),
)

reg(
  'hold_release_window',
  'Take the release window as this session, or queue for it (queue defaults to true): a live holder answers 202 with your position, and thread:<this session> gets window.your_turn when it is reserved for you (about 2 minutes: call this again to take it). what: comma-separated repo names. resume: one line you will act on then. Release with release_release_window when done.',
  {
    what: z.string().min(1),
    reason: z.string().max(256).optional(),
    ttl_minutes: z.number().int().min(1).max(60).optional(),
    queue: z.boolean().optional(),
    queue_minutes: z.number().int().min(1).max(120).optional(),
    resume: z.string().max(256).optional(),
  },
  async (input) => jsonResult(await holdReleaseWindow(input)),
)

reg(
  'release_release_window',
  'Give back the release window this session holds (or a reservation made for it); the next in queue is reserved and notified.',
  {},
  async () => jsonResult(await releaseReleaseWindow()),
)
registerPlanImportTools(reg)

reg(
  'propose_plan_change',
  `Propose changes to a plan tree (root R2, …). Ops: adopt_plan_view (artifact digest, expected_version; dev only, no completion bindings, existing decision path), add_node (parent, kind item or step; a step needs step_kind and may name mission_id), retitle (node, title), set_done_rule (node, rule, bind: approvals and questions the rule names), rebind_step (node, mission_id: the step and its tasks move), move_task (task, node), drop_step (node: the step leaves the count and keeps its number; refused while it has unfinished tasks), set_marks (node, owner_step, effect_step: either or both). Within the standing authorization (a step added to an item with an active step, the title of a step not started, and while the signed plan-standing rule grants it, the first done rule of a step not done that names no manual atom) the change lands at once; otherwise it is checked, rolled back, and the Owner decides on a card; a change the plan's rules refuse is refused with the reason. ${PROPOSAL_KEY_RULE}`,
  {
    root: z.string(),
    reason: z.string(),
    changes: z.array(
      z.object({
        op: z.enum(['add_node', 'retitle', 'set_done_rule', 'rebind_step', 'move_task', 'drop_step', 'set_marks', 'adopt_plan_view']),
        node: z.string().optional(),
        parent: z.string().optional(),
        kind: z.enum(['item', 'step']).optional(),
        step_kind: z.string().optional(),
        title: z.string().optional(),
        mission_id: z.string().optional(),
        rule: z.unknown().optional(),
        bind: z.array(z.object({ kind: z.enum(['approval', 'question']), ref: z.string() })).optional(),
        task: z.string().optional(),
        owner_step: z.boolean().optional(),
        effect_step: z.boolean().optional(),
        artifact: z.string().optional(),
        expected_version: z.number().int().min(0).optional(),
      }),
    ),
    idempotency_key: z.string().min(1).describe('One key per proposal; see the description'),
  },
  async (input) => jsonResult(await proposePlanChange(input)),
)

reg(
  'put_artifact',
  'Upload an artifact to the agent runtime (addressed by its sha256; uploading it again is harmless): text as content, or a local file as file, such as a screenshot for a page\'s acceptance (at most 1 MiB; get_artifact shows an image as the image). A local path in the text is refused for most kinds.',
  {
    kind: z.string().describe('task_spec, mission_spec, brief, report, message, …'),
    content: z.string().optional().describe('The text; or give file'),
    file: z.string().optional().describe('Absolute path of a local file to upload as it is (png, jpg, webp, …); or give content'),
    media_type: z.string().optional().describe('Default text/markdown for content; for file, from its extension'),
  },
  async (input) => jsonResult(await putArtifact(input)),
)

reg(
  'search_artifacts',
  `Agent runtime artifacts' metadata, newest first, at most limit (1–100, default 50): narrowed by kind (any of them), task (t_…) or mission (M-n) — the artifacts its records name —, author (the actor that stored it), since (RFC 3339); before continues from a previous answer's next. No bodies: read one with get_artifact. ${RUNTIME_DATA_NOTE}`,
  {
    kind: z.array(z.enum(['task_spec', 'mission_spec', 'report', 'verify', 'review', 'log_tail', 'checkpoint_patch', 'handover', 'brief', 'message', 'exam', 'other'])).optional(),
    task: z.string().optional(),
    mission: z.string().optional(),
    author: z.string().optional().describe('owner, controller, thread:<session>, seat:<name>, host:<id>, exec:<tool>'),
    since: z.string().optional().describe('RFC 3339'),
    limit: z.number().int().min(1).max(100).optional(),
    before: z.string().optional().describe("A previous answer's next"),
  },
  async (input) => jsonResult(await searchArtifacts(input)),
)

reg(
  'get_artifact',
  `Read an agent runtime artifact (sha256:…); an image comes back as the image. ${RUNTIME_DATA_NOTE}`,
  { id: z.string() },
  async ({ id }) => artifactResult(await getArtifact(id)),
)

reg(
  'request_stop',
  `Stop or pause agent runtime work: global, a mission (M-n), a task (t_…) or a host. Anyone may set one; only the Owner lifts it. ${STOP_KEY_RULE}`,
  {
    scope: z.enum(['global', 'mission', 'task', 'host']),
    scope_ref: z.string().optional().describe('The mission, task or host; none for global'),
    kind: z.enum(['stop', 'pause']),
    reason: z.string(),
    idempotency_key: z.string().min(1).describe('One key per stop; see the description'),
  },
  async (input) => jsonResult(await requestStop(input)),
)

// The common flows as prompts (flowPrompts.ts).
if (!allow) registerFlowPrompts(server)

} // end platform tools (non-prometheus focus)

async function main() {
  // npm run gen:tools (MCP_DUMP_TOOLS): write the structure of the tools just registered and stop; MCP_DUMP_TOOL_TEXT:
  // the whole directory, descriptions included (toolRegistry.ts, TD-612).
  if (process.env.MCP_DUMP_TOOLS || process.env.MCP_DUMP_TOOL_TEXT) {
    // The laptop tools (bifrost-local) are listed too: patrol skills name restart_dev_session.
    const fullNames = [...registeredTools().keys()].sort()
    // A bridge server's own tool names, recorded as it registers them (its handlers are never called here).
    const bridgeNames = (register: (s: McpServer) => void): string[] => {
      const names: string[] = []
      const b = new McpServer({ name: 'tool-directory-bridge', version: SERVER_VERSION })
      scopeToolHandlers(b)
      for (const m of ['tool', 'registerTool'] as const) {
        const orig = (b[m] as (...a: unknown[]) => unknown).bind(b)
        ;(b as unknown as Record<string, unknown>)[m] = (...a: unknown[]) => {
          names.push(String(a[0]))
          return orig(...a)
        }
      }
      register(b)
      return names.sort()
    }
    // The servers .mcp.json starts from this code: the full server, each focus slice and the bridges.
    const servers = [
      { name: 'bifrost-platform', focus: null, role: 'full', tools: fullNames },
      ...SUPPORTED_FOCUS.map((f) => ({ name: `bifrost-${f}`, focus: f, role: 'slice', tools: [...(focusAllowList(f) ?? [])].sort() })),
      { name: 'bifrost-prometheus', focus: 'prometheus', role: 'bridge', tools: bridgeNames(registerPrometheusBridge) },
      { name: 'bifrost-local', focus: 'local', role: 'laptop', tools: bridgeNames(registerLocalBridge) },
    ]
    const dir = toolDirectory((n) => n in CONSEQUENCES)
    if (process.env.MCP_DUMP_TOOLS) writeFileSync(process.env.MCP_DUMP_TOOLS, JSON.stringify({ servers, tools: dir.map(toolStructure) }, null, 1) + '\n')
    if (process.env.MCP_DUMP_TOOL_TEXT) writeFileSync(process.env.MCP_DUMP_TOOL_TEXT, JSON.stringify({ servers, tools: dir }, null, 1) + '\n')
    return
  }
  // Register a thread so others can message it (presence.ts); never blocks or stops the server.
  const skip = presenceSkip(process.env, bridgeFocus)
  const presence = () => {
    void registerPresence(defaultRuntimeDeps()).then((r) => {
      if (r !== 'registered') console.error(`${SERVER_NAME}: presence ${r}`)
    })
  }
  // MCP_HTTP: one server shared by every session (a port, or the supervisor's socket); each new caller registers.
  const shared = process.env.MCP_HTTP?.trim()
  if (shared) {
    // A port is open to every login on the machine: it is served only with a connection key (the supervisor's).
    const key = process.env.MCP_HTTP_KEY?.trim() || undefined
    if (/^\d+$/.test(shared) && !key) throw new Error('MCP_HTTP=<port> needs MCP_HTTP_KEY; launchd runs it through supervisor.ts')
    await serveShared(
      server,
      shared,
      (thread, harness) => {
        if (skip === undefined) asCaller(thread, presence, harness)
      },
      keyCheck(key),
    )
    return
  }
  const transport = new StdioServerTransport()
  await server.connect(transport)
  if (skip === undefined) presence()
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
