import { z } from 'zod'
import { jsonResult, platformGet } from './platformClient.js'
import type { Reg } from './toolRegistry.js'

/** Agent bridge, trust matrix, STG smoke, revisions, release context, commit lineage and evidence, unit plan. Registered by index.ts on the full server and the focus slices. */
export function registerEvidenceTools(reg: Reg): void {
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
}
