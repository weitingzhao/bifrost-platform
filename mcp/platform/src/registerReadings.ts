import { z } from 'zod'
import { engineGet, jsonResult, platformGet, platformGetViewed, platformPost } from './platformClient.js'
import { isRFC3339, putArtifact } from './runtimeTools.js'
import { repoUsersPath, GET_REPO_USERS_DESCRIPTION } from './catalogTools.js'
import { BUS_WAIT_MAX_SECONDS, GET_BUS_STATES_DESCRIPTION, RECORD_PRIVILEGE_USE_DESCRIPTION, WAIT_FOR_EVENT_DESCRIPTION, busEventsPath, busStatesPath } from './busTools.js'
import { GET_BRIEF_DESCRIPTION, PUT_BRIEF_NOTE_DESCRIPTION, NOTE_LINE, briefText, putBriefNote } from './briefTool.js'
import { PROPOSE_SUMMARY_DESCRIPTION, proposeSummary } from './summaryProposal.js'
import { CHECK_REPOSITORY_DESCRIPTION, REQUEST_REPOSITORY_DESCRIPTION, repository } from './repositoryTools.js'
import { bifrostSessionId } from './sessionId.js'
import type { Reg } from './toolRegistry.js'

/** Readings and the bus: repository users, records, approval and evaluation readings, the brief, events. Registered by index.ts on the full server. */
export function registerReadingsTools(reg: Reg): void {
  reg(
    'get_repo_users',
    GET_REPO_USERS_DESCRIPTION,
    { repo: z.string().min(1).max(100).optional().describe('A repository name as Gitea has it; leave out for every repository') },
    async ({ repo }) => jsonResult(await platformGet(repoUsersPath(repo))),
    { level: 'read', method: 'GET', route: '/api/v1/catalog/repo-users', role: 'viewer', phase: 'Agent' },
  )

  const repoFields = {
    tier: z.enum(['experiment', 'payload', 'shared']).optional().describe('add: default experiment (temporary); payload is a business application or plugin, shared is what several repositories depend on'),
    domain: z.string().max(40).optional().describe('Whose it is, a domain id, e.g. ui'),
    purpose: z.string().max(400).optional().describe('What it is for, one line of 10 to 200 characters; people read it as written'),
  }
  const repoName = z.string().min(1).max(100).describe('bifrost- and lower case letters, digits, dashes, e.g. bifrost-price-charts')

  reg(
    'check_repository',
    CHECK_REPOSITORY_DESCRIPTION,
    { name: repoName, op: z.enum(['add', 'change', 'retire']).optional().describe('Leave out to ask only where it is'), ...repoFields },
    async (ask) => jsonResult(await repository(ask, false, { get: platformGet, who: bifrostSessionId() })),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route: "runs infra's repo_factory.py from its main on this machine" },
  )

  reg(
    'request_repository',
    REQUEST_REPOSITORY_DESCRIPTION,
    { op: z.enum(['add', 'change', 'retire']), name: repoName, ...repoFields, reason: z.string().max(300).optional().describe('Who asked for it and why, one line; it goes into a commit others read') },
    async (ask) => jsonResult(await repository(ask, true, { get: platformGet, who: bifrostSessionId() })),
    { level: 'routine', role: 'operator', phase: 'Agent', no_route: "pushes a request to infra's ready/ by its repo_factory.py, with this machine's Git access" },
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
    { level: 'read', method: 'GET', route: '/api/v1/records', role: 'viewer', phase: 'Agent' },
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
    { level: 'read', method: 'GET', route: '/api/v1/readings/evaluation', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_brief',
    GET_BRIEF_DESCRIPTION,
    {
      preset: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/).optional().describe('A domain\'s page: ci, compute, map, station, bus, foundation, law, approvals, plugin; or plan (with line), owed, verify; lobby for every domain'),
      settings: z.enum(['plugins']).optional().describe('plugins: what is plugged into the Lobby, every widget at its domain and class, which are not counted and why, and what calls changed; with w, one widget\'s passport'),
      lead: z.enum(['now', 'health', 'build', 'debt', 'history', 'all']).optional().describe('The class a summary page opens at: now (what is stopped or waits), health (at their goals), build (delivered of planned), debt (owed), history (came true); all for the five; default all'),
      at: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional().describe('With no preset: a domain of the lobby (ci, compute, map, metrics...)'),
      side: z.enum(['widgets', 'sources', 'goal']).optional().describe('The side of the pyramid a page is read on, as the bar\'s three: widgets (default), sources (each source\'s score), goal (the goal\'s claims and how each stands); with at, that domain\'s, else All\'s'),
      w: z.string().regex(/^[a-z0-9-]{1,40}(?:,[a-z0-9-]{1,40}){0,39}$/).optional().describe('Widgets by id, comma-separated. Alone (w=ci-issues): what that widget says now, in one call. With lead or at: that page, of these widgets alone'),
      b: z.string().regex(/^(?:[a-z0-9-]{1,40}|note-[0-9a-f]{12}@[a-z-]{1,40})(?:,(?:[a-z0-9-]{1,40}|note-[0-9a-f]{12}@[a-z-]{1,40})){0,19}$/).optional().describe('Blocks, comma-separated; with neither b nor preset, the lobby of every summary page'),
      pipeline: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional().describe('One CI pipeline by short name'),
      domain: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional().describe('One domain id'),
      days: z.number().int().min(1).max(31).optional().describe('Default 7'),
      view: z.enum(['table', 'trend', 'share']).optional().describe('How blocks are drawn: table (default), trend (per day), share (parts of the whole)'),
      line: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/).optional().describe('One line by seat id (line-plan needs it; needs-owner and line-alive narrow to it)'),
      scope: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional().describe('A block\'s own range, not a line: line-capabilities takes domains or area-<name>'),
      round: z.string().regex(/^(R[1-9][0-9]{0,4}|next)$/).optional().describe('line-plan: the round shown (R1), or next for the candidates; default the round going on'),
      part: z.string().regex(/^[a-z-]{1,40}(,[a-z-]{1,40}){0,19}$/).optional().describe('line-plan sections to keep, comma-separated: tiles, needs-you, in-progress, recent, not-started, done, handed-out, debt, decisions, changed; default all, standard order'),
      words: z.boolean().optional().describe('line-plan: add the line\'s own text per item'),
      rules: z.boolean().optional().describe('Each block\'s rules (how its numbers are counted, its thresholds) whole, in place of the one line that points at them'),
      whole: z.boolean().optional().describe('With preset: every widget\'s rows in full under the cards, up to 40,000 characters, the ones to watch first; what did not fit is named'),
      format: z.enum(['text', 'json']).optional().describe('text (default), or json: the same cards and blocks as fields (head, cards[], blocks[] with columns, rows, figures, notes, source; page)'),
    },
    async ({ preset, settings, lead, at, w, b, pipeline, domain, days, view, line, scope, round, part, words, rules, whole, format }) => ({ content: [{ type: 'text' as const, text: await briefText({ ...(preset ? { preset } : {}), ...(settings ? { settings } : {}), ...(lead ? { lead } : {}), ...(at ? { at } : {}), ...(w ? { w } : {}), b, pipeline, domain, days, view, ...(line ? { line } : {}), ...(scope ? { scope } : {}), ...(round ? { round } : {}), ...(part !== undefined ? { part } : {}), ...(words ? { words } : {}), ...(rules ? { rules } : {}), ...(whole ? { whole } : {}), ...(format === 'json' ? { format } : {}) }, platformGet, undefined, platformGetViewed, undefined, engineGet) }] }),
    { level: 'read', role: 'viewer', phase: 'Agent', no_route: 'reads the routes its blocks register (lobby/ui-blocks.json reads) through the UI engine, several a call' },
  )

  reg(
    'put_brief_note',
    PUT_BRIEF_NOTE_DESCRIPTION,
    { text: z.string().min(1).max(4000).describe('The note, plain text'), days: z.number().int().min(1).max(31).optional().describe('The window the words are about (the address days), when they say better or worse'), line: z.string().regex(NOTE_LINE).optional().describe('The seat or line this note is for; lets its latest note be found without an id') },
    async ({ text, days, line }) => jsonResult(await putBriefNote(text, putArtifact, days, line)),
    { level: 'routine', method: 'PUT', route: '/api/v1/agentrt/artifacts/{id}', phase: 'Agent' },
  )

  const place = z.union([
    z.string().min(1).max(64).describe('A widget id'),
    z.object({ group: z.string().min(1).max(60).describe('The question the group answers'), size: z.enum(['L', 'XL']), blocks: z.array(z.string().min(1).max(64)).min(1).max(20) }),
  ])
  reg(
    'put_summary_proposal',
    PROPOSE_SUMMARY_DESCRIPTION,
    {
      page: z.string().min(1).max(64).describe('The page: <class>-<domain> or <class>-all for one class of a domain or of every domain (health-ci, debt-all)'),
      theme: z.string().min(1).max(200).describe('The subject the page is arranged for, in the user\'s words'),
      why: z.string().min(1).max(1000).describe('The reasoning, one or two sentences'),
      layout: z.array(place).min(1).max(60).describe('The page in reading order'),
      reasons: z.record(z.string(), z.string().max(200)).optional().describe('A few words per widget id: why it is here'),
    },
    async (input) => jsonResult(await proposeSummary(input, platformGet, putArtifact)),
    { level: 'routine', method: 'PUT', route: '/api/v1/agentrt/artifacts/{id}', phase: 'Agent' },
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
    { level: 'read', method: 'GET', route: '/api/v1/bus/events', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_bus_states',
    GET_BUS_STATES_DESCRIPTION,
    {
      type: z.string().regex(/^[a-z]+\.[a-z]+\.[a-z]+$/).describe('A registered state type, e.g. cluster.workload.changed'),
      tenant: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/).optional().describe('Default rocket'),
    },
    async (args) => jsonResult(await platformGet(busStatesPath(args))),
    { level: 'read', method: 'GET', route: '/api/v1/bus/states', role: 'viewer', phase: 'Agent' },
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
    { level: 'routine', method: 'POST', route: '/api/v1/bus/privilege', phase: 'Agent' },
  )
}
