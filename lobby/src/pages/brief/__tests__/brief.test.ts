import { describe, expect, it } from 'vitest'
import { briefDigest, buildBlocks, deltaText, digestRows, knownPipeline, readingNames, secondsText, type BriefSources, type Evaluation } from '../briefModel'
import { DEFAULT_BLOCKS, briefHash, isBriefHash, parseBriefHash, briefViewHeader } from '../briefSpec'
import { MISSING, arrivalOf, byRule, bytesText, changedLead, gist, lacksOf, shortSession } from '../servicesBlocks'
import { NOTE_MEDIA, noteBody, noteByline, noteWindow, readNotes } from '../briefNotes'
import { briefText, contentsLine, pageItems } from '../briefText'
import { newerBuild, reloadIfNewer } from '../briefReload'
import { type CheckoutPlace, type HostCheckouts, hostCheckouts, reachBlock, readReach, waitText } from '../reachBlock'
import { askerSession, pendingOf, needsOwnerBlock } from '../ownerBlocks'
import { lineAliveBlock } from '../aliveBlocks'
import { ledgerOf, linePlanBlock } from '../lineBlocks'
import { LEDGER_LINE_ENGINE_ASKS, LEDGER_LINES_ENGINE_ASKS } from '@/api/briefReads'
import { addressOf, askInTurn } from '../engineReads'
import { linesPlanBlock } from '../linesBlocks'

// 2026-12-04, UI pilot (a line answers its progress question with blocks): the address is the whole recipe. It may
// choose blocks and a scope and nothing else; unknown parts are counted, never echoed.
describe('brief address', () => {
  it('reads blocks, pipeline and days', () => {
    const s = parseBriefHash('#brief?b=ci-runs,ci-failures&pipeline=platform&days=1')
    expect(s).toEqual({ blocks: ['ci-runs', 'ci-failures'], pipeline: 'platform', domain: null, line: null, goal: null, round: null, order: 'urgency', part: null, ciPart: null, words: false, rules: false, lobby: false, days: 1, as: 'page', view: 'table', notes: [], cards: null, cardOnly: [], preset: null, full: [], planFull: false, group: null, row: null, of: null, due: null, auditState: 'all', auditOrder: 'due', ignored: 0 })
  })
  it('opens every block but the line blocks for a bare #brief', () => {
    expect(parseBriefHash('#brief').blocks).toEqual([...DEFAULT_BLOCKS])
    expect(isBriefHash('#brief')).toBe(true)
    expect(isBriefHash('#brief?b=services')).toBe(true)
    expect(isBriefHash('#briefing')).toBe(false)
  })
  it('counts text, numbers and unknown blocks instead of showing them', () => {
    const s = parseBriefHash('#brief?b=ci-runs,All%20green&title=Hello&days=99&pipeline=Not%20one')
    expect(s.blocks).toEqual(['ci-runs'])
    expect(s.ignored).toBe(4)
    expect(s.days).toBe(7)
    expect(s.pipeline).toBeNull()
  })
  it('writes back the address it reads', () => {
    const spec = { blocks: ['services', 'ci-duration'] as const, pipeline: 'infra', days: 1 }
    expect(briefHash({ ...spec, blocks: [...spec.blocks] })).toBe('#brief?b=services,ci-duration&pipeline=infra&days=1')
    expect(parseBriefHash(briefHash({ ...spec, blocks: [...spec.blocks] }))).toMatchObject({ ...spec, blocks: [...spec.blocks] })
  })
})

const ev: Evaluation = {
  window: { from: '2026-11-27T06:00:00Z', to: '2026-12-04T06:00:00Z', days: 7 },
  readings: [
    { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, value: 0.934, unit: 'ratio', samples: 2304, prev: 0.958, prev_status: 'ok', delta: -0.024 },
    { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-infra' }, value: 0.924, unit: 'ratio', samples: 1093, prev: 0.981, prev_status: 'ok', delta: -0.057 },
    { name: 'ci_run_p50_seconds', labels: { pipeline: 'bifrost-ci-platform' }, value: 255, unit: 'seconds', prev: 174.5, prev_status: 'ok', delta: 80.5 },
    { name: 'ci_queue_p50_seconds', labels: { run_prefix: 'ci-python' }, value: null, unit: 'seconds', status: 'too_few', samples: 1, prev: null, prev_status: 'absent' },
    { name: 'ci_failures', labels: { pipeline: 'bifrost-ci-platform', failed_task: 'test-api' }, value: 41, unit: 'count', prev: 17, prev_status: 'ok', delta: 24 },
    { name: 'ci_failures', labels: { pipeline: 'bifrost-ci-platform', failed_task: 'test-console' }, value: 81, unit: 'count', prev: 31, prev_status: 'ok', delta: 50 },
    { name: 'ci_failures', labels: { pipeline: 'bifrost-ci-infra', failed_task: 'reason:PipelineRunTimeout' }, value: 4, unit: 'count', prev: null, prev_status: 'absent' },
    { name: 'mcp_tool_calls', labels: { tool: 'send_message' }, value: 18, unit: 'count' },
    { name: 'mcp_tool_calls', labels: { tool: 'get_ledger' }, value: 2, unit: 'count' },
    { name: 'agent_actions', labels: { law: 'x', outcome: 'done' }, value: 312, unit: 'count' },
    { name: 'skill_calls', value: null, unit: 'count', status: 'unmeasured', note: 'bifrost_agent_skill_calls_total is not exported yet' },
    { name: 'guard_blocks', value: 20, unit: 'count', prev: 5, prev_status: 'ok' },
  ],
}

// The page shows the readout's own values; it never fills a missing one (LAW-8).
describe('brief blocks', () => {
  it('asks the readout only for the readings its blocks show', () => {
    expect(readingNames(['ci-runs', 'ci-duration'])).toEqual(['ci_success_ratio', 'ci_failed_runs', 'ci_run_p50_seconds'])
  })
  // sdk-audit m_01M9M6ASH5: "which pipeline failed most" was answered from the success ratio and missed the landing.
  it('gives each pipeline its failed runs counted once, and the landing on its own row with its refusals', () => {
    const fr = (pipeline: string, value: number, samples: number, cls?: string) => ({ name: 'ci_failed_runs', labels: { pipeline, ...(cls ? { class: cls } : {}) }, value, unit: 'count', status: 'ok', samples })
    const sr = (pipeline: string, value: number, samples: number) => ({ name: 'ci_success_ratio', labels: { pipeline }, value, unit: 'ratio', status: 'ok', samples })
    const data = { readings: [sr('all', 0.958, 4523), sr('bifrost-ci-platform', 0.946, 3235), sr('bifrost-ci-infra', 0.986, 1288), fr('bifrost-ci-platform', 175, 3235), fr('bifrost-ci-infra', 18, 1288), fr('bifrost-land', 270, 1952, 'refused'), fr('bifrost-land', 5, 1952, 'other')] }
    const [runs] = buildBlocks(parseBriefHash('#brief?b=ci-runs'), { evaluation: { ok: true, data } })
    expect(runs.columns).toEqual(['Pipeline', 'Runs', 'Failed', 'Success', 'Before', 'Change'])
    expect(runs.rows.map(r => r.slice(0, 3).map(c => c.text))).toEqual([['all', '4523', '193'], ['platform', '3235', '175'], ['infra', '1288', '18'], ['land', '1952', '275']])
    expect(runs.notes?.[0]).toContain('land: 275 failed = 270 refused at admission + 5 other')
    const [platform] = buildBlocks(parseBriefHash('#brief?b=ci-runs&pipeline=platform'), { evaluation: { ok: true, data } })
    expect(platform.rows.map(r => r[0].text)).toEqual(['platform'])
  })
  it('shows CI rows as the readout gives them, scoped to a pipeline', () => {
    const spec = parseBriefHash('#brief?b=ci-runs,ci-duration,ci-queue,ci-failures&pipeline=platform')
    const [runs, time, queue, fails] = buildBlocks(spec, { evaluation: { ok: true, data: ev } })
    expect(runs.rows.map(r => r.map(c => c.text))).toEqual([['platform', '2304', 'not measured', '93.4%', '95.8%', '−2.4']])
    expect(time.rows[0].map(c => c.text)).toEqual(['platform', '4m 15s', '2m 55s', '+1m 21s'])
    expect(time.rows[0][3].tone).toBe('down')
    expect(queue.rows).toEqual([])
    expect(fails.rows.map(r => r[1].text)).toEqual(['test-console', 'test-api'])
  })
  // 2026-12-04, CI line trying the pilot: to judge it had to scan every row; one line says what got worse, and a
  // run's reason reads as people say it.
  it('leads a CI block with what got worse, and names a timeout plainly', () => {
    const [runs, time, , fails] = buildBlocks(parseBriefHash('#brief?b=ci-runs,ci-duration,ci-queue,ci-failures'), { evaluation: { ok: true, data: ev } })
    expect(runs.lead).toBe('Worse than before: platform −2.4, infra −5.7')
    expect(time.lead).toBe('Worse than before: platform +1m 21s')
    expect(fails.lead).toBeUndefined()
    expect(fails.rows.find(r => r[0].text === 'infra')?.[1].text).toBe('timed out')
  })
  it('says too few and not measured instead of a number', () => {
    const [queue] = buildBlocks(parseBriefHash('#brief?b=ci-queue'), { evaluation: { ok: true, data: ev } })
    expect(queue.rows[0][1].text).toBe('too few (1)')
    expect(queue.rows[0][2].text).toBe('–')
  })
  it('lists services with counts from catalogs and use from readings', () => {
    const [svc] = buildBlocks(parseBriefHash('#brief?b=services'), {
      evaluation: { ok: true, data: ev },
      mcpTools: { ok: true, data: { tools: new Array(145), implemented_count: 140 } },
      actions: { ok: true, data: new Array(51) },
      hooks: { ok: true, data: { hosts: [
        { host: 'a', vendor: 'claude', hooks: ['preflight', 'doorbell'], skills: ['phase-execution'] },
        { host: 'b', vendor: 'codex', hooks: ['preflight'], skills: null },
        { host: 'c', vendor: 'claude', hooks: ['old'], skills: ['gone'], stale: true },
      ] } },
    })
    expect(svc.columns).toEqual(['Service', 'Listed', 'In use', 'Uses', 'Before'])
    expect(svc.rows.map(r => r.map(c => c.text))).toEqual([
      ['MCP tools', '145', '2', '20', '–'],
      ['Skills', '1', 'not measured', 'not measured', '–'],
      ['Hooks', '2', 'not measured', '20', '5'],
      ['Platform actions', '51', 'not measured', '312', '–'],
    ])
    expect(svc.notes).toEqual([
      'Skills: bifrost_agent_skill_calls_total is not exported yet',
      `Hooks: ${MISSING.hookRuns}`,
      `Platform actions: ${MISSING.perAction}`,
    ])
  })
  // STG review 2026-12-04 (Design, 55f84e455): Used had no window before. The readout gives it beside each row, and a row
  // of 0 for what only that window had (platform 128170848); the page subtracts nothing.
  it('services: the window before is the readout\'s own', () => {
    const prev: Record<string, number | null> = { send_message: 12, get_ledger: 0, x: 88 }
    const both: Evaluation = { readings: [
      ...ev.readings.map(r => { const p = prev[r.labels?.tool ?? r.labels?.law ?? '']; return p == null ? r : { ...r, prev: p, prev_status: 'ok' } }),
      { name: 'mcp_tool_calls', labels: { tool: 'drain_node' }, value: 0, unit: 'count', prev: 5, prev_status: 'ok' },
    ] }
    const [svc] = buildBlocks(parseBriefHash('#brief?b=services'), { evaluation: { ok: true, data: both } })
    expect(svc.rows.map(r => r[4].text)).toEqual(['17', '–', '5', '88'])
  })
  // STG review 2026-12-04 (Design, 55f84e455): pipeline=<any text> showed in the header. Only a name the readings
  // carry is shown; anything else is "unknown pipeline", and an empty block does not claim no run finished.
  it('a pipeline the readings do not name is unknown, never echoed', () => {
    expect(knownPipeline(ev, 'platform')).toBe('platform')
    expect(knownPipeline(ev, 'all-green-ship-it-now')).toBeNull()
    const [runs] = buildBlocks(parseBriefHash('#brief?b=ci-runs&pipeline=all-green-ship-it-now'), { evaluation: { ok: true, data: ev } })
    expect(runs.empty).toBe('no reading for this pipeline in the window')
    expect(runs.columns.at(-1)).toBe('Change')
  })
  it('a failed read is the block reason, not an empty table', () => {
    const [runs] = buildBlocks(parseBriefHash('#brief?b=ci-runs'), { evaluation: { ok: false, reason: 'HTTP 401' } })
    expect(runs.rows).toEqual([])
    expect(runs.empty).toContain('HTTP 401')
    const [svc] = buildBlocks(parseBriefHash('#brief?b=services'), { evaluation: { ok: false, reason: 'HTTP 401' }, hooks: { ok: false, reason: 'HTTP 401' } })
    expect(svc.rows[1][1].text).toBe('not measured')
  })
  it('formats time and change', () => {
    expect(secondsText(34)).toBe('34s')
    expect(secondsText(120)).toBe('2m')
    expect(deltaText({ name: 'x', value: 1, unit: 'ratio', delta: 0.011 }, false)).toEqual({ text: '+1.1', tone: 'up', title: 'percentage points' })
  })
})

// 2026-12-04, services direction (UI chief of staff, after the Owner saw the STG pilot): every service listed with
// its use, its users and its cost; what is not recorded names the missing record; STG says not read here, never 0.
describe('services blocks', () => {
  const tools = { ok: true as const, data: { tools: [
    { name: 'send_message', description: 'Agent runtime: send a message to another actor. More text.' },
    { name: 'get_ledger', description: 'Read a ledger.' },
    { name: 'drain_node', description: 'Drain a node.' },
    { name: 'cordon_node', description: 'Cordon a node.' },
  ], implemented_count: 4 } }
  const now: Evaluation = { readings: [
    { name: 'mcp_tool_calls', labels: { tool: 'send_message', harness: 'claude', status: '2xx' }, value: 15, unit: 'count', prev: 7, prev_status: 'ok' },
    { name: 'mcp_tool_calls', labels: { tool: 'send_message', harness: 'codex', status: '2xx' }, value: 3, unit: 'count' },
    { name: 'mcp_tool_calls', labels: { tool: 'get_ledger', harness: 'codex', status: '2xx' }, value: 2, unit: 'count' },
    { name: 'mcp_tool_calls', labels: { tool: 'drain_node', harness: 'claude', status: '2xx' }, value: 0, unit: 'count', prev: 5, prev_status: 'ok' },
    { name: 'mcp_tool_failure_ratio', labels: { tool: 'send_message' }, value: 0.05, unit: 'ratio', samples: 18 },
    { name: 'mcp_tool_failure_ratio', labels: { tool: 'get_ledger' }, value: null, unit: 'ratio', status: 'too_few', samples: 2 },
    { name: 'agent_actions', labels: { law: 'action catalog: tier B', outcome: 'done' }, value: 300, unit: 'count', prev: 184, prev_status: 'ok' },
    { name: 'agent_actions', labels: { law: 'action catalog: tier B', outcome: 'failed' }, value: 12, unit: 'count' },
    { name: 'agent_actions', labels: { law: 'action catalog: tier B', outcome: 'refused' }, value: 4, unit: 'count' },
    { name: 'guard_blocks', labels: { by_rule: 'approval 6, owner 13, shared-worktree 1' }, value: 20, unit: 'count', prev: 2, prev_status: 'ok', prev_labels: { by_rule: 'approval 2' } },
    { name: 'skill_calls', labels: { skill: 'progress-blocks', vendor: 'claude' }, value: 2, unit: 'count' },
  ] }
  const src = { evaluation: { ok: true as const, data: now }, mcpTools: tools, prodRecords: true }

  it('lists every tool, most used first and the unused last, with the window before and who called', () => {
    const [b] = buildBlocks(parseBriefHash('#brief?b=services-tools'), src)
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([
      ['send_message', '18', '7', '5.0%'],
      ['get_ledger', '2', '0', 'too few (2)'],
      ['2 not called · 5 calls in the window before'],
    ])
    expect(b.rows[0][0].sub).toBe('claude, codex · Agent runtime: send a message to another actor')
    expect(b.rows[2][0].sub).toBe('cordon_node, drain_node')
    expect(b.rows[2][0].span).toBe(4)
    expect(b.notes?.[0]).toBe('2 of 4 tools were not called in the window: the last row names them.')
    // 2026-12-11: asked which tools nobody calls, an agent was told that the last row names them, and that row was cut.
    expect(digestRows(b, 1)).toEqual([expect.stringContaining('send_message'), '2 not called · 5 calls in the window before (cordon_node, drain_node)', '+1 more row (open the page for all)'])
    expect(b.notes?.join(' ')).toContain(MISSING.answerSize)
  })
  it('on STG the PROD-only records say not read here, never 0; MCP calls still read', () => {
    const stg = { ...src, prodRecords: false, hooks: { ok: true as const, data: { hosts: [] } } }
    const [svc, guard, out, hooks] = buildBlocks(parseBriefHash('#brief?b=services,services-guard,services-outcomes,services-hooks'), stg)
    expect(svc.rows.map(r => r[3].text)).toEqual(['20', '2', 'not read here', 'not read here'])
    expect(svc.rows[2][1].text).toBe('not read here')
    expect(guard.empty).toMatch(/^not read here/)
    expect(out.empty).toMatch(/^not read here/)
    expect(hooks.empty).toMatch(/^not read here/)
  })
  it('refusals by rule, with the window before', () => {
    expect(byRule(now.readings!.filter(r => r.name === 'guard_blocks'))).toEqual(new Map([['approval', 6], ['owner', 13], ['shared-worktree', 1]]))
    const [b] = buildBlocks(parseBriefHash('#brief?b=services-guard'), src)
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([['owner', '13', '0'], ['approval', '6', '2'], ['shared-worktree', '1', '0']])
  })
  it('action outcomes by law; per action is not measured', () => {
    const [b] = buildBlocks(parseBriefHash('#brief?b=services-outcomes'), src)
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([['tier B', '300', '12', '4', '184']])
    expect(b.rows[0][2].tone).toBe('down')
  })
  it('actions narrow to a domain the catalog has, and ignore one it does not', () => {
    const actions = { ok: true as const, data: [
      { id: 'delete_pod', tier: 'B', domain: 'cluster', description: 'Delete a pod. Recreated by its owner.' },
      { id: 'start_pipeline_run', tier: 'C', domain: 'delivery', description: 'Start a run.' },
    ] }
    const [b] = buildBlocks(parseBriefHash('#brief?b=services-actions&domain=cluster'), { ...src, actions })
    expect(b.rows.map(r => r[0].text)).toEqual(['delete_pod'])
    expect(b.title).toBe('Platform actions · cluster')
    const [all] = buildBlocks(parseBriefHash('#brief?b=services-actions&domain=no-such'), { ...src, actions })
    expect(all.rows).toHaveLength(2)
    expect(all.title).toBe('Platform actions')
  })
  // 2026-12-04, CI line trying the pilot: counts alone do not tell a line what it may do; by its domain, which actions
  // run at once, which become cards, and whose they are.
  it('what a line can do: direct first, its own domain first, others by owner', () => {
    const actions = { ok: true as const, data: [
      { id: 'start_pipeline_run', tier: 'C', domain: 'delivery', description: 'Start a run.' },
      { id: 'delete_pod', tier: 'B', domain: 'cluster', description: 'Delete a pod.' },
      { id: 'rollout_restart_deployment', tier: 'B', domain: 'delivery', description: 'Restart.' },
      { id: 'agentrt_rule_approve', tier: 'D', domain: 'approvals', description: 'Approve.' },
    ] }
    const [b] = buildBlocks(parseBriefHash('#brief?b=services-can&domain=delivery'), { ...src, actions })
    expect(b.title).toBe('What delivery can do')
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([
      ['rollout_restart_deployment', 'direct', 'yours'],
      ['delete_pod', 'direct', 'cluster'],
      ['start_pipeline_run', 'card', 'yours'],
      ['agentrt_rule_approve', 'Owner card', 'approvals'],
    ])
    expect(b.notes?.[0]).toMatch(/^2 of 4 actions run at once/)
  })
  it('skills: reported and run, by host count', () => {
    const hooks = { ok: true as const, data: { hosts: [
      { host: 'a', vendor: 'claude', skills: ['progress-blocks', 'phase-execution'] },
      { host: 'b', vendor: 'codex', skills: ['phase-execution'] },
    ] } }
    const [b] = buildBlocks(parseBriefHash('#brief?b=services-skills'), { ...src, hooks })
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([['progress-blocks', '2', '–', '1'], ['phase-execution', '0', '–', '2']])
  })
  // 2026-12-04, services direction, sixth question, put first by the Owner (have the services reached every line):
  // the MCP overview says how far each session's server is behind main; skills and hooks have no such reading yet.
  it('is each session current: behind first, from the MCP overview', () => {
    const mcpOverview = { ok: true as const, data: { sessions: { rule: 'commits behind main', since: '2026-12-04T19:08:37Z', current: 2, behind: 1, unknown: 0, items: [
      { session: 'local_3361afbd-43fb-4539-a934-406b9a00b09f', harness: 'claude', behind: 0, calls: 1 },
      { session: '01a23a90-502f-7fe2-a000-4fc583e4a913', harness: 'codex', behind: 3, calls: 5 },
      { session: 'local_c00f7b95-4c6d-4324-a833-cc9b6f389b9a', harness: 'claude', behind: 0, calls: 9 },
    ] } } }
    const [b] = buildBlocks(parseBriefHash('#brief?b=services-current'), { ...src, mcpOverview })
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([
      ['01a23a90', 'codex', '3', '5', '–'],
      ['local_c00f7b95', 'claude', '0', '9', '–'],
      ['local_3361afbd', 'claude', '0', '1', '–'],
    ])
    expect(b.rows[0][2].tone).toBe('down')
    expect(b.lead).toMatch(/^MCP: 2 current, 1 behind, 0 unknown · calls since /)
    expect(b.title).toBe('Have the services reached every line')
    const [svc] = buildBlocks(parseBriefHash('#brief?b=services'), { ...src, mcpOverview })
    expect(svc.lead).toBe('Reached: MCP current in 2 of 3 sessions, 1 behind · skills and hooks not measured')
    expect(b.notes?.join(' ')).toContain('Skills and hooks per session: not read')
    expect(shortSession('local_abcdef0123')).toBe('local_abcdef01')
  })
  // 2026-12-04, lineage task (coordinator m_01M91B0YNR3Q1MDT58JBCSFZ4W): sessions report their hook and skill lists
  // and main's are scanned, so the two cells that said not measured name what each session lacks and how long a
  // name that landed on main took to reach the sessions.
  it('names what each session lacks against main and how long new names took to arrive', () => {
    const mcpOverview = { ok: true as const, data: { sessions: { current: 2, behind: 0, unknown: 0, items: [
      { session: 'local_aaaaaaaa-0000', harness: 'claude', behind: 0, calls: 3 },
      { session: 'local_bbbbbbbb-0000', harness: 'claude', behind: 0, calls: 2 },
      { session: 'cccccccc-codex', harness: 'codex', behind: 0, calls: 1 },
    ] } } }
    const first = '2026-12-04T10:00:00Z'
    const servicesManifest = { ok: true as const, data: { commit: 'abcdef0123', first_scan: first,
      claude: { hooks: ['preflight', 'thread-heartbeat'], skills: ['brief', 'new-skill'], since: { 'hook:preflight': first, 'hook:thread-heartbeat': first, 'skill:brief': first, 'skill:new-skill': '2026-12-04T12:00:00Z' } },
      codex: { hooks: ['codex-stop'], skills: null, since: { 'hook:codex-stop': first } } } }
    const sessionManifests = { ok: true as const, data: [
      { session: 'local_aaaaaaaa-0000', harness: 'claude', hooks: ['preflight', 'thread-heartbeat'], skills: ['brief', 'new-skill'], first_seen: { 'skill:new-skill': '2026-12-04T12:30:00Z' } },
      { session: 'local_bbbbbbbb-0000', harness: 'claude', hooks: ['preflight'], skills: ['brief'] },
      // A Codex session the manifests name by its own id and the overview by its desktop thread: matched, counted once.
      { session: 'codex-own-id', thread: 'codex-own-id', sidebar: 'cccccccc-codex', harness: 'codex', hooks: ['codex-stop'] },
    ] }
    const [b] = buildBlocks(parseBriefHash('#brief?b=services-current'), { ...src, mcpOverview, servicesManifest, sessionManifests })
    expect(b.rows.map(r => r[4].text)).toEqual(['0', '2', '0'])
    expect(b.rows[1][4].title).toMatch(/^lacks hook:thread-heartbeat, skill:new-skill/)
    const notes = b.notes?.join(' ') ?? ''
    expect(notes).toContain('2 of 3 reporting sessions have every one main at abcdef01 gives their harness')
    expect(notes).toMatch(/median 30m? .*over 1 session sightings of 1 landed on main/)
    expect(b.notes?.filter(n => /^(Skills and hooks|How long)/.test(n)).join(' ')).not.toContain('not measured')
    const [svc] = buildBlocks(parseBriefHash('#brief?b=services'), { ...src, mcpOverview, servicesManifest, sessionManifests })
    expect(svc.lead).toBe("Reached: MCP current in 2 of 2 sessions · skills and hooks: main's in 2 of 3 sessions")
    // A session that never sent its skills list is not counted as lacking them.
    expect(lacksOf({ claude: servicesManifest.data.claude }, { session: 's', harness: 'claude', hooks: ['preflight', 'thread-heartbeat'], skills: null })).toEqual([])
    // Names main had at the first scan are not timed: when they landed is not known.
    expect(arrivalOf({ claude: { since: { 'hook:x': first } } }, first, [{ session: 's', harness: 'claude', first_seen: { 'hook:x': first } }])).toBeNull()
  })
  // 2026-12-04, metrics line served agent_actions_by_action and mcp_tool_last_called (f603469be): uses per action
  // and each tool's last call light up where they are served, and stay not measured where they are not.
  it('uses per action and last call light up once served', () => {
    const actions = { ok: true as const, data: [
      { id: 'delete_pod', tier: 'B', domain: 'cluster', description: 'Delete a pod.' },
      { id: 'start_pipeline_run', tier: 'C', domain: 'delivery', description: 'Start a run.' },
    ] }
    const withNew: Evaluation = { readings: [...now.readings!,
      { name: 'agent_actions_by_action', labels: { action: 'start_pipeline_run', outcome: 'done' }, value: 7, unit: 'count' },
      { name: 'agent_actions_by_action', labels: { action: 'start_pipeline_run', outcome: 'failed' }, value: 1, unit: 'count' },
      { name: 'mcp_tool_last_called', labels: { tool: 'send_message' }, value: Date.parse('2026-12-04T19:05:00Z') / 1000, unit: 'unix_seconds' },
    ] }
    const lit = { ...src, actions, evaluation: { ok: true as const, data: withNew } }
    const [svc, acts, tl] = buildBlocks(parseBriefHash('#brief?b=services,services-actions,services-tools'), lit)
    expect(svc.rows[3][2].text).toBe('1')
    expect(acts.columns).toEqual(['Action', 'Tier', 'Domain', 'Uses'])
    expect(acts.rows.map(r => [r[0].text, r[3].text])).toEqual([['start_pipeline_run', '8'], ['delete_pod', '0']])
    expect(acts.rows[0][3].title).toBe('1 failed')
    expect(tl.rows[0][0].sub).toMatch(/^last Dec 4, 13:05 · claude, codex · /)
    const [old] = buildBlocks(parseBriefHash('#brief?b=services-actions'), { ...src, actions })
    expect(old.columns).toEqual(['Action', 'Tier', 'Domain'])
    expect(old.notes?.[0]).toContain(MISSING.perAction)
  })
  // 2026-12-04, metrics line (53394b1a8, 3a98817c6): bytes read and median time per tool, and MCP use by line. Bytes
  // are the window's total as the reading gives it; the page divides nothing.
  it('cost per tool and use by line, once served; the reading\'s own reason until then', () => {
    const withCost: Evaluation = { readings: [...now.readings!,
      { name: 'mcp_tool_response_bytes', labels: { tool: 'send_message' }, value: 52000, unit: 'bytes' },
      { name: 'mcp_tool_duration_p50', labels: { tool: 'send_message' }, value: 0.12, unit: 'seconds' },
      { name: 'mcp_line_calls', labels: { domain: 'verification' }, value: 40, unit: 'count' },
      { name: 'mcp_line_calls', labels: { domain: 'unknown' }, value: 3, unit: 'count' },
      { name: 'mcp_line_response_bytes', labels: { domain: 'verification' }, value: 3_500_000, unit: 'bytes' },
      { name: 'mcp_line_duration_seconds', labels: { domain: 'verification' }, value: 0.4, unit: 'seconds' },
    ] }
    const [tl, lines] = buildBlocks(parseBriefHash('#brief?b=services-tools,services-lines'), { ...src, evaluation: { ok: true as const, data: withCost } })
    expect(tl.rows[0][0].sub).toMatch(/^0\.12s median · 51 KB read · claude, codex · /)
    // 2026-12-09: the column said Median over a window's whole time, and read 22h for one call.
    expect(lines.columns).toEqual(['Line', 'Calls', 'Read', 'Time in all'])
    expect(lines.rows.map(r => r.map(c => c.text))).toEqual([['verification', '40', '3.3 MB', '0.4s'], ['unknown', '3', 'not measured', 'not measured']])
    const pending: Evaluation = { readings: [...now.readings!, { name: 'mcp_tool_response_bytes', value: null, unit: 'bytes', status: 'unmeasured', note: 'mcp_tool_response_bytes_total is not exported yet' }] }
    const [tl2, lines2] = buildBlocks(parseBriefHash('#brief?b=services-tools,services-lines'), { ...src, evaluation: { ok: true as const, data: pending } })
    expect(tl2.notes?.join(' ')).toContain('mcp_tool_response_bytes_total is not exported yet')
    expect(lines2.empty).toBe(`not measured: ${MISSING.line}`)
    expect(bytesText(900)).toBe('900 B')
  })
  it('gaps name the record that is missing', () => {
    const [b] = buildBlocks(parseBriefHash('#brief?b=services-gaps'), src)
    expect(b.rows.every(r => r[1].text === 'not measured')).toBe(true)
    expect(b.notes).toContain(`Searched for a capability, found none: ${MISSING.notFound}`)
  })
  // 2026-12-06: the MCP never posted a miss (the write gate dropped it), so the block said "no reading yet"; the
  // reading counts from 12-08. Positive control: a window before that is not measured with its note, never 0.
  it('gaps count the searches that found nothing, by harness, and say why a window is not measured', () => {
    const ev = (readings: Evaluation['readings']): typeof src => ({ ...src, evaluation: { ok: true as const, data: { readings } } })
    const [b] = buildBlocks(parseBriefHash('#brief?b=services-gaps'), ev([
      { name: 'capability_misses', labels: { harness: 'claude' }, value: 3, unit: 'count' },
      { name: 'capability_misses', labels: { harness: 'codex' }, value: 1, unit: 'count' },
    ]))
    expect(b.rows[0][1].text).toBe('4')
    expect(b.rows[0][1].sub).toBe('claude 3 · codex 1')
    const [early] = buildBlocks(parseBriefHash('#brief?b=services-gaps'), ev([
      { name: 'capability_misses', value: null, unit: 'count', status: 'unmeasured', note: 'misses are recorded from 2026-12-08T06:00:00Z; this window starts earlier' },
    ]))
    expect(early.rows[0][1].text).toBe('not measured')
    expect(early.notes).toContain('Searched for a capability, found none: misses are recorded from 2026-12-08T06:00:00Z; this window starts earlier')
  })
  it('a gist is the first sentence, kept short', () => {
    expect(gist('Read a ledger. Then more.')).toBe('Read a ledger')
    expect(gist(undefined)).toBeUndefined()
    expect(gist('x'.repeat(200))?.length).toBeLessThanOrEqual(70)
  })
})

// 2026-12-04, UI chief-of-staff line: an agent judged from the human page or the raw readings (~150k characters);
// it gets the same blocks as compact text instead, so both faces carry the same numbers.
describe('brief text face', () => {
  it('reads as=text and writes it back; any other face is left out', () => {
    expect(parseBriefHash('#brief?b=ci-runs&as=text').as).toBe('text')
    expect(parseBriefHash('#brief?b=ci-runs&as=html')).toMatchObject({ as: 'page', ignored: 1 })
    expect(briefHash({ blocks: ['ci-runs'], pipeline: null, days: 7, as: 'text' })).toBe('#brief?b=ci-runs&as=text')
  })
  it('carries the page blocks own cells, the window once, and caps long tables', () => {
    const blocks = buildBlocks(parseBriefHash('#brief?b=ci-runs,ci-duration'), { evaluation: { ok: true, data: ev } })
    const text = briefDigest('Brief · the last 7 whole days', blocks, 1)
    const lines = text.split('\n')
    expect(lines[0]).toBe('Brief · the last 7 whole days')
    expect(text.match(/last 7 whole days/g)).toHaveLength(1)
    expect(lines).toContain(blocks[0].columns.join(' | '))
    expect(lines).toContain(blocks[0].rows[0].map(c => c.text).join(' | '))
    expect(lines).toContain(blocks[0].lead)
    if (blocks[0].rows.length > 1) expect(lines.some(l => /^\+\d+ more rows? \(open the page for all\)$/.test(l))).toBe(true)
    expect(lines.filter(l => l.startsWith('## '))).toHaveLength(2)
  })
})

// 2026-12-04, get_brief (platform MCP) runs briefText.ts as is: a console change that breaks this assembly breaks the
// tool, so the console's own tests run it too.
describe('brief text from the platform', () => {
  // 2026-12-09: get_brief preset=audit, not there yet, answered with the 18 default blocks in full.
  it('a summary or block that does not exist is said, and nothing is read for it', async () => {
    const { briefTextFromPlatform } = await import('../briefText')
    for (const hash of ['#brief?preset=no-such', '#brief?b=no-such,nor-this']) {
      const paths: string[] = []
      const text = await briefTextFromPlatform(parseBriefHash(hash), p => { paths.push(p); return Promise.reject(new Error('read')) })
      expect(text, hash).toMatch(/^No summary or block of that name\. Summaries \(preset=\): .*\bplugin\b/)
      expect(paths, hash).toEqual([])
    }
    for (const hash of ['#brief?preset=no-such&b=ci-runs', '#brief?b=no-such,ci-runs', '#brief?preset=sdk', '#brief?b=ci-runs@S', '#brief?b=line-plan&line=x', '#brief?days=3']) expect(parseBriefHash(hash).noSuch, hash).toBeUndefined()
  })
  it('reads the sources the blocks need and says why a read failed', async () => {
    const { briefPlan, briefTextFromPlatform } = await import('../briefText')
    expect(briefPlan(parseBriefHash('#brief?b=ci-runs'))).toMatchObject({ names: ['ci_success_ratio', 'ci_failed_runs'], tools: false, actions: false, hooks: false, overview: false })
    const asked: string[] = []
    const text = await briefTextFromPlatform(parseBriefHash('#brief?b=ci-runs,services-tools'), p => {
      asked.push(p.split('?')[0])
      if (p.startsWith('/api/v1/readings/evaluation')) return Promise.resolve(ev)
      if (p === '/health') return Promise.resolve({ namespace: 'bifrost-platform-prod' })
      return Promise.reject(new Error('HTTP 503'))
    }, Date.parse('2026-12-04T19:00:00Z'))
    // ci-runs reads the CI line's targets for its card (block standard v2.0).
    expect([...new Set(asked)].sort()).toEqual(['/api/v1/agentrt/ledger/lines/3-4-verify-release-ci', '/api/v1/governance/instruments', '/api/v1/mcp/tools', '/api/v1/readings/evaluation', '/health'])
    // The first line is the page head's (one line since 2026-12-05): the blocks' names, when read, the window, whose.
    expect(text).toMatch(/^CI runs and success · MCP tools[^\n]* · read Dec 4, 13:00 CT · the last 7 whole days[^\n]* · 2 system/)
    expect(text).toContain('MCP tools: HTTP 503')
  })
})

// 2026-12-04, STG: the services' window before reached past what Prometheus keeps and every tool's Before read 0. It must read "–" with the reason, never 0.
describe('window before not measured', () => {
  it('says – and why instead of 0', () => {
    const now: Evaluation = { readings: [{ name: 'mcp_tool_calls', labels: { tool: 'get_laws', harness: 'claude', status: 'ok' }, value: 12, status: 'ok', prev: null, prev_status: 'absent' }] }
    const [tools, users] = buildBlocks(parseBriefHash('#brief?b=services-tools,services-users'), {
      evaluation: { ok: true, data: now },
      mcpTools: { ok: true, data: { tools: [{ name: 'get_laws', description: 'Laws.' }], implemented_count: 1 } },
    })
    expect(tools.rows[0][2].text).toBe('–')
    expect(users.rows[0][4].text).toBe('–')
    expect(tools.notes).toContain('Before: not measured: no record of the window before')
  })
})

// 2026-12-04, UI chief-of-staff line: better and worse are marked by the block itself (biggest change first), so a
// routine answer needs no agent to read the rows and write it again.
describe('services blocks mark what changed most', () => {
  it('names the three biggest moves against the window before, and nothing when it is not measured', () => {
    const now = new Map([['a', 50], ['b', 3], ['c', 10], ['d', 7]])
    const before = new Map([['a', 10], ['b', 10], ['c', 20], ['d', 7], ['e', 4]])
    expect(changedLead(now, before)).toBe('Changed most: a +40, c −10, b −7')
    expect(changedLead(now, null)).toBeUndefined()
    expect(changedLead(new Map([['a', 5]]), new Map([['a', 5]]))).toBeUndefined()
  })
})

// 2026-12-04, design review on STG (days=31, past what Prometheus keeps): 146 tools read "Calls 0" and "146 of 146
// tools were not called", the harness block "no MCP call in either window". Not read is not measured, never none.
describe('a window the readout cannot reach', () => {
  it('says not measured with the reason in the tools and harness blocks', () => {
    const ev: Evaluation = { readings: [{ name: 'mcp_tool_calls', value: null, status: 'unmeasured', note: 'Prometheus keeps 10 days' }] }
    const [tools, users] = buildBlocks(parseBriefHash('#brief?b=services-tools,services-users&days=31'), {
      evaluation: { ok: true, data: ev },
      mcpTools: { ok: true, data: { tools: [{ name: 'get_laws', description: 'Laws.' }, { name: 'get_plan', description: 'Plan.' }], implemented_count: 2 } },
    })
    expect(tools.rows.map(r => r.map(c => c.text))).toEqual([['2 tools', 'not measured', '–', '–']])
    expect(tools.notes).toContain('Calls: not measured — Prometheus keeps 10 days.')
    expect(tools.notes?.join(' ')).not.toMatch(/not called/)
    expect(tools.notes?.filter(n => n.includes('Prometheus'))).toHaveLength(1)
    expect(users.empty).toBe('calls not measured: Prometheus keeps 10 days')
  })
})

// 2026-12-04, UI chief-of-staff line: the week's split between Claude and Codex was only known by word of mouth; the
// harness block now leads with each harness's share of MCP calls so the imbalance is read from the system.
describe('who calls the MCP tools', () => {
  it('leads with each harness\'s share of calls and gives it a column', () => {
    const ev: Evaluation = { readings: [
      { name: 'mcp_tool_calls', labels: { tool: 'get_laws', harness: 'claude', status: 'ok' }, value: 97, status: 'ok' },
      { name: 'mcp_tool_calls', labels: { tool: 'get_plan', harness: 'codex', status: 'ok' }, value: 3, status: 'ok' },
    ] }
    const [users] = buildBlocks(parseBriefHash('#brief?b=services-users'), { evaluation: { ok: true, data: ev } })
    expect(users.columns).toEqual(['Harness', 'Tools', 'Calls', 'Share', 'Before'])
    expect(users.rows.map(r => [r[0].text, r[3].text])).toEqual([['claude', '97.0%'], ['codex', '3.0%']])
    expect(users.lead).toMatch(/^Share of calls: claude 97\.0%, codex 3\.0%/)
    expect(users.notes).toContain('Share counts MCP tool calls, not tokens or time.')
  })
})

// 2026-12-04, design review of PROD right after a deploy: "MCP current in 0 of 0 sessions" read as a broken count.
describe('no session has called yet', () => {
  it('says so in words instead of 0 of 0', () => {
    const [svc, cur] = buildBlocks(parseBriefHash('#brief?b=services,services-current'), {
      evaluation: { ok: true, data: { readings: [] } },
      mcpOverview: { ok: true, data: { sessions: { current: 0, behind: 0, unknown: 0, items: [] } } },
    } as never)
    expect(svc.lead).toBe('Reached: no session has called the MCP since the platform started · skills and hooks not measured')
    expect(cur.lead).toBeUndefined()
    expect(cur.empty).toBe('no session has called since the platform started')
  })
})

// 2026-12-04, UI chief-of-staff line: "is anything wrong with CI" had only each block's one "Worse than before" line;
// the highlights block lines the worst moves up across the CI blocks, most first, and never invents a threshold.
describe('what stands out in CI', () => {
  const ev: Evaluation = { readings: [
    { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, value: 0.8, prev: 0.9, prev_status: 'ok', delta: -0.1, unit: 'ratio', samples: 40 },
    { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-infra' }, value: 0.95, prev: 0.9, prev_status: 'ok', delta: 0.05, unit: 'ratio', samples: 30 },
    { name: 'ci_run_p50_seconds', labels: { pipeline: 'bifrost-ci-platform' }, value: 600, prev: 300, prev_status: 'ok', delta: 300, unit: 'seconds' },
    { name: 'ci_queue_p50_seconds', labels: { run_prefix: 'ci-infra' }, value: null, status: 'too_few', samples: 2, prev: 10, prev_status: 'ok', unit: 'seconds' },
    { name: 'ci_failures', labels: { pipeline: 'bifrost-ci-platform', failed_task: 'test-console' }, value: 12, prev: 8, prev_status: 'ok', unit: 'count' },
    { name: 'ci_failures', labels: { pipeline: 'bifrost-ci-infra', failed_task: 'check' }, value: 3, prev_status: 'absent', unit: 'count' },
  ] }
  // Task m_01M979QGHS (12-06): the text face carries the CI page's At a glance and Got worse from the one algorithm
  // (ciGlance): the four measures first, then the steps whose failed runs rose, by failed runs added.
  it('lists the glance measures, then the steps that rose, the most added first, new failures said as new', () => {
    const [b] = buildBlocks(parseBriefHash('#brief?b=ci-highlights'), { evaluation: { ok: true, data: ev } })
    expect(b.columns).toEqual(['Where', 'Now', 'Before', 'Change', 'Target'])
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([
      ['Success', 'not measured', 'not measured', '–', '–'],
      ['Run time', 'not measured', 'not measured', '–', '–'],
      ['Main → PROD', 'not measured', 'not measured', '–', '–'],
      ['Failed runs', '15', '8 the window before', '+7', '–'],
      ['platform · test-console', '12', '8', '+4', '–'],
      ['infra · check', '3', '0', '+3', '–'],
    ])
    expect(b.rows.slice(4).map(r => r[3].sub)).toEqual(['+50%', 'new'])
    expect(b.lead).toBe('No CI target to judge by (the CI line\'s targets are not read yet).')
  })
  // 2026-12-04, STG walk: ranked by percentage, a step going 1→12 (+1100%) sat over one going 15→79; Got worse now ranks
  // by failed runs added alone (task m_01M979QGHS point 4).
  it('ranks many more failures over a jump from one', () => {
    const f = (step: string, prev: number, value: number) => ({ name: 'ci_failures', labels: { pipeline: 'bifrost-ci-platform', failed_task: step }, value, prev, unit: 'count' })
    const [b] = buildBlocks(parseBriefHash('#brief?b=ci-highlights'), { evaluation: { ok: true, data: { readings: [f('lint', 1, 12), f('check', 15, 79)] } } })
    expect(b.rows.slice(4).map(r => [r[0].text, r[3].text, r[3].sub])).toEqual([['platform · check', '+64', '+427%'], ['platform · lint', '+11', '+1100%']])
    expect(b.notes?.join(' ')).toContain('by failed runs added')
    // The text face keeps the short second lines (STG 2026-12-04: the digest showed +64 without its percentage).
    expect(briefText(parseBriefHash('#brief?b=ci-highlights'), [b], 'head')).toContain('platform · check (Failed runs) | 79 | 15 | +64 (+427%) | –')
  })
  it('keeps the measures when no step rose', () => {
    const better: Evaluation = { readings: [ev.readings![1]] }
    const [b] = buildBlocks(parseBriefHash('#brief?b=ci-highlights'), { evaluation: { ok: true, data: better } })
    expect(b.rows.map(r => r[0].text)).toEqual(['Success', 'Run time', 'Main → PROD', 'Failed runs'])
    expect(b.rows[3].map(c => c.text)).toEqual(['Failed runs', '0', 'none the week before', '–', '–'])
  })
})

// 2026-12-04, UI chief-of-staff line: a question asked as "show me the trend" or "which takes the most" had only the
// table; a block can be drawn as bars per day (view=trend) or parts of the whole (view=share), the same for any block
// that is one reading by name. A view a block cannot take keeps the table and says so (an agent records brief:no-view).
describe('views', () => {
  it('reads view from the address and counts an unknown one', () => {
    expect(parseBriefHash('#brief?b=ci-failures&view=trend').view).toBe('trend')
    expect(parseBriefHash('#brief?b=ci-failures&view=pie')).toMatchObject({ view: 'table', ignored: 1 })
    expect(briefHash({ blocks: ['ci-failures'], pipeline: null, days: 7, view: 'share' })).toBe('#brief?b=ci-failures&view=share')
  })
  const ev: Evaluation = { readings: [
    { name: 'mcp_tool_calls', labels: { tool: 'get_laws', harness: 'claude' }, value: 75, unit: 'count' },
    { name: 'mcp_tool_calls', labels: { tool: 'get_plan', harness: 'codex' }, value: 25, unit: 'count' },
    { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, value: 0.9, unit: 'ratio', samples: 40 },
  ] }
  it('draws a count as each row\'s share, and keeps the table for a ratio', () => {
    const [users, runs] = buildBlocks(parseBriefHash('#brief?b=services-users,ci-runs&view=share'), { evaluation: { ok: true, data: ev } })
    expect(users.columns).toEqual(['Harness', 'Share', 'Count'])
    expect(users.rows.map(r => [r[0].text, r[1].text, r[1].share])).toEqual([['claude', '75.0%', 0.75], ['codex', '25.0%', 0.25]])
    expect(runs.noView).toBe('share')
    expect(runs.notes?.[0]).toMatch(/^view=share: its rows are not counts/)
  })
  it('draws one bar per day from the per-day series, and says why when it was not read', () => {
    const day = (from: string, v: number | null) => ({ name: 'ci_failures', labels: { pipeline: 'bifrost-ci-platform', failed_task: 'check' }, value: v, unit: 'count', window: { from, to: from } })
    const evf: Evaluation = { readings: [{ name: 'ci_failures', labels: { pipeline: 'bifrost-ci-platform', failed_task: 'check' }, value: 5, unit: 'count' }] }
    const series: Evaluation = { readings: [day('2026-12-02T06:00:00Z', 2), day('2026-12-03T06:00:00Z', null), day('2026-12-04T06:00:00Z', 3)] }
    const [b] = buildBlocks(parseBriefHash('#brief?b=ci-failures&view=trend&days=3'), { evaluation: { ok: true, data: evf }, series: { ok: true, data: series } })
    expect(b.columns).toEqual(['Where', 'By day', 'Dec 4'])
    expect(b.rows[0].map(c => c.text)).toEqual(['platform · check', '2 – 3', '3'])
    expect(b.rows[0][1].bars).toEqual([2, null, 3])
    const [refused] = buildBlocks(parseBriefHash('#brief?b=ci-failures&view=trend'), { evaluation: { ok: true, data: evf }, series: { ok: false, reason: 'evaluation takes no parameter series' } })
    expect(refused.noView).toBe('trend')
    expect(refused.notes?.[0]).toBe('view=trend: per day not measured: evaluation takes no parameter series; the table is shown.')
    expect(refused.rows[0][0].text).toBe('platform')
  })
  // 2026-12-05, Design line: view=trend with pipeline=platform drew every pipeline; the table kept only platform.
  // The trend and share views keep the same rows as the table.
  it('keeps only the address\'s pipeline in the trend and share views', () => {
    const r = (p: string, from: string, v: number) => ({ name: 'ci_success_ratio', labels: { pipeline: `bifrost-ci-${p}` }, value: v, unit: 'ratio', window: { from, to: from } })
    const evr: Evaluation = { readings: [{ name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, value: 0.9, unit: 'ratio' }, { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-infra' }, value: 0.8, unit: 'ratio' }] }
    const series: Evaluation = { readings: [r('platform', '2026-12-03T06:00:00Z', 0.9), r('infra', '2026-12-03T06:00:00Z', 0.8), r('platform', '2026-12-04T06:00:00Z', 0.95)] }
    const [runs] = buildBlocks(parseBriefHash('#brief?b=ci-runs&view=trend&days=2&pipeline=platform'), { evaluation: { ok: true, data: evr }, series: { ok: true, data: series } })
    expect(runs.rows.map(x => x[0].text)).toEqual(['platform'])
    const q = (p: string, from: string, v: number) => ({ name: 'ci_queue_p50_seconds', labels: { run_prefix: p }, value: v, unit: 'seconds', window: { from, to: from } })
    const evq: Evaluation = { readings: [{ name: 'ci_queue_p50_seconds', labels: { run_prefix: 'ci-platform' }, value: 5, unit: 'seconds' }] }
    const [queue] = buildBlocks(parseBriefHash('#brief?b=ci-queue&view=trend&days=1&pipeline=platform'), { evaluation: { ok: true, data: evq }, series: { ok: true, data: { readings: [q('ci-platform', '2026-12-04T06:00:00Z', 5), q('land', '2026-12-04T06:00:00Z', 0)] } } })
    expect(queue.rows.map(x => x[0].text)).toEqual(['platform'])
    const f = (p: string, v: number) => ({ name: 'ci_failures', labels: { pipeline: `bifrost-ci-${p}`, failed_task: 'check' }, value: v, unit: 'count' })
    const [fails] = buildBlocks(parseBriefHash('#brief?b=ci-failures&view=share&pipeline=infra'), { evaluation: { ok: true, data: { readings: [f('platform', 3), f('infra', 1)] } } })
    expect(fails.rows.map(x => [x[0].text, x[1].text])).toEqual([['infra · check', '100.0%']])
  })
  // 2026-12-04, STG walk: each row on its own scale drew one failure as tall as 38, and Last showed Dec 1's value as if
  // it were the last day's. Counts share one scale, are read on the window's last day and list the most first; a ratio
  // keeps its own scale and dates a latest value that is not the last day's.
  it('draws counts on one scale, read on the last day, most first; dates an older latest ratio', () => {
    const f = (step: string, from: string, v: number) => ({ name: 'ci_failures', labels: { pipeline: 'bifrost-ci-frontend', failed_task: step }, value: v, unit: 'count', window: { from, to: from } })
    const evf: Evaluation = { readings: [f('lint-build', '2026-12-02T06:00:00Z', 1)] }
    const series: Evaluation = { readings: [f('lint-build', '2026-12-02T06:00:00Z', 1), f('check', '2026-12-02T06:00:00Z', 38), f('check', '2026-12-04T06:00:00Z', 5)] }
    const [b] = buildBlocks(parseBriefHash('#brief?b=ci-failures&view=trend&days=3'), { evaluation: { ok: true, data: evf }, series: { ok: true, data: series } })
    expect(b.rows.map(r => [r[0].text, r[1].barsTop, r[2].text])).toEqual([['frontend · check', 38, '5'], ['frontend · lint-build', 38, '–']])
    const r = (from: string, v: number) => ({ name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-infra' }, value: v, unit: 'ratio', window: { from, to: from } })
    const evr: Evaluation = { readings: [{ name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-infra' }, value: 0.9, unit: 'ratio' }] }
    const [runs] = buildBlocks(parseBriefHash('#brief?b=ci-runs&view=trend&days=3'), { evaluation: { ok: true, data: evr }, series: { ok: true, data: { readings: [r('2026-12-02T06:00:00Z', 0.9), r('2026-12-03T06:00:00Z', 0.8), { name: 'ci_success_ratio', value: null, unit: 'ratio', window: { from: '2026-12-04T06:00:00Z', to: '2026-12-04T06:00:00Z' } }] } } })
    expect(runs.columns[2]).toBe('Last')
    expect(runs.rows[0][1].barsTop).toBeUndefined()
    expect([runs.rows[0][2].text, runs.rows[0][2].sub]).toEqual(['80.0%', 'Dec 3'])
  })
  // 2026-12-04, UI chief of staff: Nov 27–29 drew as – for every pipeline and read as missing records; the readout had a
  // too_few row (one run a day) for one pipeline and no row for the rest. The two are written and drawn apart.
  it('tells a day too few to judge from a day with no record', () => {
    const d = (from: string, v: number | null, status = 'ok') => ({ name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, value: v, unit: 'ratio', status, samples: v == null ? 1 : 300, min_samples: 5, window: { from, to: from } })
    const evr: Evaluation = { readings: [{ name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, value: 0.95, unit: 'ratio' }] }
    const series: Evaluation = { readings: [d('2026-12-01T06:00:00Z', null, 'too_few'), d('2026-12-03T06:00:00Z', 0.95)] }
    const days = { name: 'ci_success_ratio', value: null, unit: 'ratio', window: { from: '2026-12-02T06:00:00Z', to: '2026-12-02T06:00:00Z' } }
    const [b] = buildBlocks(parseBriefHash('#brief?b=ci-runs&view=trend&days=3'), { evaluation: { ok: true, data: evr }, series: { ok: true, data: { readings: [...series.readings!, days] } } })
    expect(b.rows[0][1].text).toBe('few – 95.0%')
    expect(b.rows[0][1].barsFew).toEqual([true, false, false])
    expect(b.notes?.[0]).toContain('– is a day with no record; few is a day with too few to judge (under 5)')
  })
  // 2026-12-05, UI chief of staff: the ci-queue trend drew too_few days as 0 bars (the readout sent value 0 with
  // status too_few). A too_few day is drawn hollow and written few whatever value it carries, and is not the Last value.
  it('never draws a too_few day as a 0 bar, even when the readout sends a value', () => {
    const q = (from: string, v: number, status = 'ok') => ({ name: 'ci_queue_p50_seconds', labels: { run_prefix: 'bifrost-ci-platform' }, value: v, unit: 'seconds', status, samples: status === 'ok' ? 40 : 1, min_samples: 5, window: { from, to: from } })
    const evr: Evaluation = { readings: [{ name: 'ci_queue_p50_seconds', labels: { run_prefix: 'bifrost-ci-platform' }, value: 30, unit: 'seconds' }] }
    const [b] = buildBlocks(parseBriefHash('#brief?b=ci-queue&view=trend&days=3'), { evaluation: { ok: true, data: evr }, series: { ok: true, data: { readings: [q('2026-12-01T06:00:00Z', 30), q('2026-12-02T06:00:00Z', 0, 'too_few'), q('2026-12-03T06:00:00Z', 0, 'too_few')] } } })
    expect(b.rows[0][1].bars).toEqual([30, null, null])
    expect(b.rows[0][1].barsFew).toEqual([false, true, true])
    expect(b.rows[0][1].text).toMatch(/ few few$/)
    expect(b.rows[0][2].sub).toBe('Dec 1')
  })
})

// 2026-12-04, UI chief-of-staff line: what the blocks cannot answer was said in the conversation, so the Owner read two
// places. An agent's note sits on the page between blocks by its id only (never its text in the address), shows who
// stored it and when from the platform's record, and says its numbers are the agent's own; the page top counts both.
// 2026-12-04, STG: a plain-text note did not reach the page (the UI engine forwards only JSON answers), so a note is a
// JSON body of kind brief-note, and a JSON brief artifact of another kind is not shown as one.
describe('agent notes', () => {
  const sha = 'ab12cd34ef56' + '0'.repeat(52)
  const list = async () => ({ artifacts: [
    { artifact_id: `sha256:${sha}`, artifact_kind: 'brief', media_type: NOTE_MEDIA, created_by_actor_id: 'thread:local_fe87c412', created_at: '2026-12-04T20:50:00Z' },
    { artifact_id: `sha256:${'cd'.repeat(32)}`, artifact_kind: 'brief', media_type: NOTE_MEDIA, created_by_actor_id: 'seat:x', created_at: '2026-12-04T20:00:00Z' },
    { artifact_id: `sha256:${'ef'.repeat(32)}`, artifact_kind: 'brief', media_type: 'text/x-brief-note', created_by_actor_id: 'seat:y', created_at: '2026-12-04T21:46:00Z' },
  ] })
  const text = async (p: string) => (p.endsWith(sha) ? { media_type: NOTE_MEDIA, text: noteBody('CI failed on Tuesday because the cache node was down.') } : { media_type: NOTE_MEDIA, text: '{"kind":"task-brief","text":"a task brief"}' })

  it('places a note where the address puts it and writes it back the same', () => {
    const s = parseBriefHash('#brief?b=ci-highlights,note-ab12cd34ef56,ci-runs')
    expect(s.blocks).toEqual(['ci-highlights', 'ci-runs'])
    expect(s.notes).toEqual([{ id: 'ab12cd34ef56', at: 1 }])
    expect(briefHash(s)).toBe('#brief?b=ci-highlights,note-ab12cd34ef56,ci-runs')
  })
  it('reads the words, author and time, and refuses an id that is not a brief note', async () => {
    const [n, other, none] = await readNotes(['ab12cd34ef56', 'cdcdcdcdcdcd', '000000000000'], list, text, Date.parse('2026-12-05T00:00:00Z'))
    expect(n).toEqual({ id: 'ab12cd34ef56', text: 'CI failed on Tuesday because the cache node was down.', by: 'thread:local_fe87c412', at: '2026-12-04T20:50:00Z' })
    expect(other).toEqual({ id: 'cdcdcdcdcdcd', missing: 'this id is not a brief note' })
    expect(none).toEqual({ id: '000000000000', missing: 'no note with this id stored in the last 90 days' })
    // 2026-12-04, PROD: a session whose MCP started before notes were JSON stored a plain-text note; the page says how to
    // get it shown.
    const [legacy] = await readNotes(['efefefefefef'], list, text, Date.parse('2026-12-05T00:00:00Z'))
    expect(legacy).toEqual({ id: 'efefefefefef', missing: 'stored as plain text by an older put_brief_note, which this page cannot read; reconnect the MCP and put the note again' })
  })
  // 2026-12-04, CI line: a note about Dec 3 against Dec 2 sat on a week-against-week page and said the opposite of the
  // blocks. A note carries the window it was written for; the page marks it and says so when it shows another window.
  it('marks a note with its window and says so when the page shows another', async () => {
    const one = async (p: string) => (p.endsWith(sha) ? { media_type: NOTE_MEDIA, text: noteBody('Worse than Dec 2.', 1) } : { media_type: NOTE_MEDIA, text: '{}' })
    const [n] = await readNotes(['ab12cd34ef56'], list, one)
    expect(n).toMatchObject({ text: 'Worse than Dec 2.', days: 1 })
    expect(noteByline(n)).toContain('· for the last 1 day')
    expect(noteWindow(n, 1)).toBeNull()
    expect(noteWindow(n, 7)).toBe('Written for the last 1 day; this page shows the last 7 days. What it calls better or worse is about its own 1 day.')
    const s = parseBriefHash('#brief?b=ci-highlights,note-ab12cd34ef56&days=7')
    expect(briefText(s, buildBlocks(s, { evaluation: { ok: true, data: { readings: [] } } }), 'head', false, [n])).toContain('(Written for the last 1 day; this page shows the last 7 days.')
  })
  it('counts system blocks and notes at the top, and keeps the note in the text face', async () => {
    const s = parseBriefHash('#brief?b=ci-highlights,note-ab12cd34ef56')
    const notes = await readNotes(['ab12cd34ef56'], list, text)
    const blocks = buildBlocks(s, { evaluation: { ok: true, data: { readings: [] } } })
    expect(contentsLine(pageItems(s, blocks, notes))).toBe("2 blocks (1 from the system, 1 agent's note): What stands out in CI · Agent's note ab12cd34ef56")
    const t = briefText(s, blocks, 'head', false, notes)
    expect(t).toContain("## Agent's note · thread:local_fe87c412")
    expect(t).toContain('CI failed on Tuesday')
    expect(t).toContain('not a reading')
    expect(t.indexOf('What stands out in CI')).toBeLessThan(t.indexOf("Agent's note · thread"))
  })
})

// 2026-12-04, STG: the per-day series answered ci_queue_p50_seconds unmeasured on every day (it is a Prometheus reading;
// the series reads the event ledger only). The trend view keeps the table and says so, never bars of 0.
describe('a reading the per-day series does not have', () => {
  it('says the series reads the event ledger only', () => {
    const ev: Evaluation = { readings: [{ name: 'ci_queue_p50_seconds', labels: { run_prefix: 'ci-platform' }, value: 18, unit: 'seconds' }] }
    const series: Evaluation = { readings: [{ name: 'ci_queue_p50_seconds', value: null, status: 'unmeasured', note: 'Prometheus is not reachable from this platform', window: { from: '2026-12-03T06:00:00Z', to: '2026-12-04T06:00:00Z' } }] }
    const [b] = buildBlocks(parseBriefHash('#brief?b=ci-queue&view=trend'), { evaluation: { ok: true, data: ev }, series: { ok: true, data: series } })
    expect(b.noView).toBe('trend')
    expect(b.notes?.[0]).toBe('view=trend: per day not measured: the per-day series reads the event ledger only, and this reading is not in it; the table is shown.')
    expect(b.rows[0][1].text).toBe('18s')
  })
})

// 2026-12-04, UI chief of staff on PROD: a tab opened before a deploy kept the old page script when only the # changed,
// and drew a new-format note as "not a brief note". A brief address reloads such a tab at once, once per newer build,
// and only when the newer build's script loads.
describe('a brief address in a tab on an older build', () => {
  const doc = (src: string) => ({ querySelectorAll: () => [{ getAttribute: () => src }] }) as unknown as Document
  const html = (src: string) => `<html><script type="module" crossorigin src="${src}"></script></html>`
  const fetcher = (server: string, scriptOk = true) => (async (url: string) =>
    url === '/index.html' ? new Response(html(server)) : new Response('', { status: scriptOk ? 200 : 404 })) as unknown as typeof fetch
  const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } } }

  it('reloads once when a newer build is live and loads', async () => {
    const storage = store()
    let reloads = 0
    const reload = () => { reloads++ }
    expect(await reloadIfNewer({ fetcher: fetcher('/assets/index-new.js'), doc: doc('/assets/index-old.js'), storage, reload })).toBe(true)
    expect(await reloadIfNewer({ fetcher: fetcher('/assets/index-new.js'), doc: doc('/assets/index-old.js'), storage, reload })).toBe(false)
    expect(reloads).toBe(1)
  })
  it('keeps the page when the build is the same or the newer script does not load yet', async () => {
    expect(await newerBuild(fetcher('/assets/index-a.js'), doc('/assets/index-a.js'))).toBeNull()
    expect(await newerBuild(fetcher('/assets/index-new.js', false), doc('/assets/index-old.js'))).toBeNull()
  })
})

// 2026-12-04 (step 2, delivery visible): a landed batch sat on main 40-odd minutes without a release and nobody saw it;
// services-reach puts each place behind main in a row with how many commits and how long the oldest waited.
describe('services-reach', () => {
  const list = {
    repo: 'bifrost-platform', main: 'c3', prod: { deliverable: 'platform-prod', commit: 'c0' }, count: 3, complete: true,
    commits: [
      { commit: 'c3', entered_main_at: '2026-12-04T22:50:00Z', entered_main_source: 'landing', waiting_seconds: 600 },
      { commit: 'c2', entered_main_at: '2026-12-04T22:20:00Z', entered_main_source: 'landing', waiting_seconds: 2400 },
      { commit: 'c1', entered_main_at: '2026-12-04T21:00:00Z', entered_main_source: 'committed', waiting_seconds: 7200 },
    ],
    oldest: { commit: 'c1', entered_main_at: '2026-12-04T21:00:00Z', entered_main_source: 'committed', waiting_seconds: 7200 },
    places: [
      { deliverable: 'platform-stg', commit: 'c2', behind: 1, oldest: { commit: 'c3', entered_main_at: '2026-12-04T22:50:00Z', entered_main_source: 'landing', waiting_seconds: 600 } },
      { deliverable: 'platform-prod', commit: 'c0', behind: 3, oldest: { commit: 'c1', entered_main_at: '2026-12-04T21:00:00Z', entered_main_source: 'committed', waiting_seconds: 7200 } },
    ],
  }
  const held = (heads: HostCheckouts[], at: CheckoutPlace[]) => ({ ok: true as const, data: { released: { running: [] }, unreleased: { 'bifrost-platform': { ok: true as const, data: { ...list, at } } }, checkouts: { ok: true as const, data: heads } } })
  it('says a duration in its two biggest units, so five hours reads 5h, not 300m (sdk-widget-shell/I17 pilot)', () => {
    expect([45, 725, 5400, 18_000, 86_400 * 2 + 3 * 3600 + 59].map(secondsText)).toEqual(['45s', '12m 5s', '1h 30m', '5h', '2d 3h'])
  })
  it('says a wait in minutes, hours, then days', () => {
    expect(waitText(2400)).toBe('40m')
    expect(waitText(7200 + 300)).toBe('2h 5m')
    expect(waitText(86400 * 3)).toBe('3d')
  })
  it('puts what is behind first, longest wait first, and names the records that are missing', () => {
    const reach = { ok: true as const, data: {
      released: { running: [
        { deliverable: 'platform-stg', environment: 'stg', pipeline: 'bifrost-deliver-platform', commits: { 'bifrost-platform': 'c2' } },
        { deliverable: 'platform-prod', environment: 'prod', pipeline: 'bifrost-deliver-platform-prod', commits: { 'bifrost-platform': 'c0' } },
        { deliverable: 'market-data-prod', environment: 'prod', reason: 'no workload runs an image a record built' },
      ] },
      unreleased: { 'bifrost-platform': { ok: true as const, data: list } }, checkouts: { ok: true as const, data: [] },
    } }
    const b = reachBlock(reach, { ok: true, data: { sessions: { current: 3, behind: 1, unknown: 0 } } }, { ok: true, data: [] })
    const text = b.rows.map(r => r.map(c => c.text).join(' | '))
    expect(text[0]).toBe('bifrost-platform | platform-prod | 3 | 2h')
    expect(text[1]).toBe('bifrost-platform | platform-stg | 1 | 10m')
    expect(text[2]).toBe('MCP server code | sessions | 1 of 4 | not measured')
    expect(text.some(t => t.startsWith('Commits on main | shared checkouts | not measured'))).toBe(true)
    expect(text.some(t => t.startsWith('Skill text | sessions | not measured'))).toBe(true)
    expect(b.lead).toContain('waiting longest: bifrost-platform on platform-prod, 2h')
  })
  // 2026-12-04: a Skill fix sat on main ~40 min before the shared checkout had it, and a line answered from the old text.
  it('counts a host\'s shared checkout and the skill marks sessions hold', () => {
    const sessions = { ok: true as const, data: [
      { session: 'a', harness: 'claude', host: 'mac', checkouts: { 'bifrost-platform': 'c2' }, checkouts_at: '2026-12-04T23:00:00Z', skill_versions: { 'progress-blocks': 'v6 12-04' } },
      { session: 'b', harness: 'claude', host: 'mac', checkouts: { 'bifrost-platform': 'c3' }, checkouts_at: '2026-12-04T22:00:00Z', skill_versions: { 'progress-blocks': 'v7 12-04' } },
    ] }
    const reach = held(hostCheckouts(sessions.data), [{ commit: 'c2', behind: 1, oldest: { commit: 'c3', entered_main_at: '2026-12-04T22:50:00Z', waiting_seconds: 600 } }])
    const text = reachBlock(reach, undefined, sessions).rows.map(r => r.map(c => c.text).join(' | '))
    expect(text).toContain('bifrost-platform | shared checkout · mac | 1 | 10m')
    expect(text).toContain('Skill text · progress-blocks | sessions | 1 of 2 | not measured')
  })
  it('asks how far each checkout\'s own commit is behind, and nothing of a checkout that names none', async () => {
    const asked: string[] = []
    const r = await readReach(async read => {
      asked.push(addressOf(read))
      return read.name === 'released' ? { running: [{ deliverable: 'p', environment: 'prod', commits: { 'bifrost-platform': 'a', 'bifrost-ui': 'b' } }] }
        : read.name === 'session-manifests' ? { sessions: [{ session: 's', harness: 'claude', host: 'mac', checkouts: { 'bifrost-platform': 'c2c2c2c2', 'bifrost-ui': 'not a commit' }, checkouts_at: '2026-12-10T08:00:00Z' }] }
        : { repo: 'x' }
    })
    expect(asked.filter(p => p.includes('unreleased'))).toEqual(['/api/v1/delivery/unreleased?repo=bifrost-platform&at=c2c2c2c2', '/api/v1/delivery/unreleased?repo=bifrost-ui'])
    expect(r.checkouts).toMatchObject({ ok: true, data: [{ host: 'mac' }] })
  })
  // 2026-12-04 PROD: three shared checkouts older than PROD read "not measured" though they were plainly behind.
  it('counts a checkout older than PROD as behind by at least PROD\'s lack and one', () => {
    const reach = held([{ host: 'mac', session: 'a', at: '2026-12-04T23:00:00Z', heads: { 'bifrost-platform': 'old9' } }], [{ commit: 'old9', behind: 4, at_least: true, before_prod: true, oldest: { commit: 'c1', entered_main_at: '2026-12-04T21:00:00Z', waiting_seconds: 7200 } }])
    const row = reachBlock(reach, undefined).rows.find(r => r[1].text === 'shared checkout · mac')!
    expect(row.map(c => c.text).join(' | ')).toBe('bifrost-platform | shared checkout · mac | 4+ | 2h+')
    expect(row[2].sub).toBe('older than PROD, or not on main')
  })
})

// 2026-12-04 (step 2): a session was only an id; the roster's seats name it by its line, and each block says which
// definition version its readings were computed with, so a rule change is not read as the system changing.
describe('lines and definitions', () => {
  it('names a session by the seat that sits it, else keeps its id', () => {
    const src = {
      evaluation: { ok: true as const, data: { readings: [] } },
      mcpOverview: { ok: true as const, data: { sessions: { current: 2, behind: 0, unknown: 0, items: [{ session: 'local_fe87c412-aaaa', harness: 'claude', behind: 0, calls: 3 }, { session: 'local_12345678-bbbb', harness: 'claude', behind: 0, calls: 1 }] } } },
      seats: { ok: true as const, data: [{ seat: '10-cockpit', title: 'UI 游戏化', thread: 'thread:local_fe87c412-aaaa' }] },
    }
    const [b] = buildBlocks(parseBriefHash('#brief?b=services-current'), src as never)
    expect(b.rows.map(r => r[0].text)).toEqual(['UI 游戏化', 'local_12345678'])
    expect(b.notes?.join(' ')).toContain('1 of 2 sessions sit a seat')
  })
  it('adds each reading\'s definition version to the block\'s source', () => {
    const ev = { readings: [{ name: 'ci_failures', labels: { pipeline: 'bifrost-ci-platform', failed_task: 'check' }, value: 3, unit: 'count', definition: { version: '3' } }] }
    const [b] = buildBlocks(parseBriefHash('#brief?b=ci-failures'), { evaluation: { ok: true, data: ev } } as never)
    expect(b.source).toMatch(/definitions: ci_failures v3$/)
  })
})

// 2026-12-04 (step 2, line-plan): most of the questions about progress were asked against a line's plan; the block
// reads the line's ledger, shows the platform's computed state and marks the line's own words, never as a fact.
describe('line-plan', () => {
  const ledger = {
    id: '3-4-verify-release-ci', goal: 'Fast to PROD',
    items: [
      { id: 'x/I1', kind: 'item', title: 'pending one', work: ['LANE-A'], measured_by: 'commits', since: '2026-12-02T22:00:00Z', status: 'pending', status_reason: '1 of 2 commits on PROD or applied', progress: { done: 1, total: 2, unit: 'commits_on_prod' } },
      { id: 'x/I2', kind: 'item', title: 'unknown one', work: ['LANE-B'], measured_by: 'commits', since: '2026-12-03T22:00:00Z', status: 'unknown', status_reason: 'unmeasured' },
      { id: 'x/I6', kind: 'item', title: 'owner wait', work: ['LANE-B'], measured_by: 'commits', since: '2026-12-03T01:00:00Z', status: 'boundary', status_reason: 'waits', waiting_on: 'card #865 (Secret), then the first run' },
      { id: 'x/I3', kind: 'item', title: 'late one', work: ['LANE-C'], measured_by: 'commits', since: '2026-12-03T00:00:00Z', status: 'warn', status_reason: 'waited on review past 2026-12-04T02:00:00Z; call owner', until: '2026-12-04T02:00:00Z' },
      { id: 'x/I4', kind: 'item', title: 'no key', work: [], since: '2026-12-03T00:00:00Z', status: 'unknown', status_reason: 'no work' },
      { id: 'x/N1', kind: 'note', title: 'a note', work: [] },
    ],
    done: { count: 1, recent: [{ id: 'x/I5', kind: 'item', title: 'done one', work: ['LANE-D'], measured_by: 'commits', since: '2026-12-02T00:00:00Z', status: 'ok' }] },
    decided: [{ id: 'x/D1', kind: 'decided', title: 'not doing it', since: '2026-12-02T00:00:00Z' }],
    // The states as the ledger counts them (by_state): the page counts none of its own (10-cockpit/I41).
    rollup: { items_done: 1, items_open: 2, items_unknown: 2, percent_done: 33.3, by_state: { ok: 1, pending: 1, boundary: 1, warn: 1, unknown: 1, nokey: 1 } },
  }
  // 2026-12-04: the progress-page standard (UI chief of staff, v1) fixed the sections, their order and five state words
  // for every line; the CI-line trial before it read the numbers right but could not see progress.
  const at = Date.parse('2026-12-04T23:00:00Z')
  const planOf = (b: ReturnType<typeof linePlanBlock>) => { if (b.plan?.kind !== 'line') throw new Error('no line plan'); return b.plan }
  it('sorts items into the standard sections in five state words, and needs a line', () => {
    const b = linePlanBlock('3-4-verify-release-ci', { ok: true, data: ledger }, at)
    const p = planOf(b)
    expect(p.inProgress.map(i => `${i.title} | ${i.state}`)).toEqual(['late one | overdue', 'pending one | in progress'])
    expect([...p.notStarted.noCommit, ...p.notStarted.noKey].map(i => `${i.title} | ${i.state} | ${i.stateWhy}`)).toEqual(['unknown one | not started | no commit yet', 'no key | not started | no Work key'])
    expect(p.done).toMatchObject({ total: 1, items: [{ title: 'done one', state: 'done' }] })
    expect(p.decisions).toEqual([{ title: 'not doing it', when: 'Dec 1' }])
    expect(p.bar.segs.map(s => `${s.label} ${s.count}`)).toEqual(['done 1', 'in progress 1', 'waiting 1', 'overdue 1', 'not started 2'])
    expect(p.tiles).toEqual({ scope: 6, inProgress: 2, overdue: 1, waiting: 1, waitingOnYou: null, notStarted: 2, standards: 0 })
    expect(p.debt).toEqual({ count: null, entries: [], reason: 'not read: the debt was not asked for', source: null, oldest: null })
    expect(p.inProgress[1]).toMatchObject({ progress: { done: 1, total: 2 }, changed: '2d ago', work: ['LANE-A'] })
    expect(p.inProgress[0]).toMatchObject({ due: 'Dec 3', overdue: true, red: true })
    expect(b.rows.filter(r => r[0].text.startsWith('— ')).map(r => r[0].text)).toEqual(['— How far it got (no item has a commit)', '— Delivery rhythm (not read: the commits were not asked for)', '— Needs you (none)', '— Says it waits on the Owner, no card (1)', '— In progress (2 in progress · 0 waiting)', '— Recent (not read: the commits were not asked for)', '— Not started (2)', '— Not started · no commit yet (1)', '— Not started · no Work key (1)', '— Done (1)', '— Handed out (not read — the line has no session in the roster)', '— Depends on (none)', '— Debt (not read: the debt was not asked for)', '— Decisions (1)'])
    expect(b.lead).toBe('scope 6 items · 33.3% done (1 of 3 items with evidence) · in progress 2 (overdue 1) · waiting 1 (on you –) · not started 2 · measured by the system 4 of 5 open (reading 0, commits 4, other lines\' items 0), the line\'s own word 0, nothing 1 · standards 0')
    // 2026-12-04, face 2 (the plan loop): the page says how many open items the system measures and how many rest on
    // the line's word, as the ledger's measured_by says of each.
    expect(p.measured).toEqual({ reading: 0, commits: 4, items: 0, self: 0, none: 1 })
    // 2026-12-04: the ledger serves measured_by on each item (dd3b9f9e2); the page reads it and says so.
    const served = linePlanBlock('3-4-verify-release-ci', { ok: true, data: { ...ledger, items: ledger.items.map(e => ({ ...e, measured_by: e.id === 'x/I4' ? 'self' as const : 'commits' as const })) } }, at)
    expect(planOf(served).measured).toEqual({ reading: 0, commits: 4, items: 0, self: 1, none: 0 })
    expect(served.notes?.join(' ')).toContain("The ledger's measured_by.")
    expect(b.notes?.join(' ')).toContain('same Work key read different states: LANE-B (I2, I6)')
    expect(linePlanBlock(null, undefined).empty).toMatch(/^name a line/)
  })
  it('says when an item last changed and the window the lineage looks in, once the ledger serves them', () => {
    const served = { ...ledger, window_days: 90, items: ledger.items.map(e => e.id === 'x/I1' ? { ...e, changed_at: '2026-12-04T19:00:00Z', version: 2 } : e) }
    const b = linePlanBlock('3-4-verify-release-ci', { ok: true, data: served }, at)
    expect(planOf(b).inProgress.find(i => i.title === 'pending one')).toMatchObject({ changed: '4h ago', changedTitle: 'first written Dec 2 · v2 · changed Dec 4' })
    expect(b.notes?.join(' ')).toContain("no commit in the lineage's last 90 days names")
    expect(b.notes?.join(' ')).toContain('last written for this line 4h ago')
    expect(linePlanBlock('3-4-verify-release-ci', { ok: true, data: ledger }, at).notes?.join(' ')).toContain('its length is not served')
  })
  // 2026-12-04 PROD, UI chief-of-staff line: line-plan said two items wait on the Owner while needs-owner said no card
  // was pending; the card's platform state now sits beside the wait, and only a pending or unread card counts as on him.
  it('puts the platform state of the card a wait names beside it, and counts only what is still on the Owner', () => {
    const card = (status: string, extra: Record<string, unknown> = {}) => ({ ok: true as const, data: [{ id: 'a', number: 865, action: 'owner_run_command', status, requester: 'local_ci', requester_thread: 'thread:local_ci （CI seat）', created_at: '2026-12-03T00:00:00Z', expires_at: '2026-12-05T00:00:00Z', decided_by: 'owner', ...extra }] })
    const wait = (b: ReturnType<typeof linePlanBlock>) => planOf(b).inProgress.find(i => i.title === 'owner wait')!
    const done = linePlanBlock('3-4-verify-release-ci', { ok: true, data: ledger }, at, false, card('executed'), 'local_ci')
    expect(wait(done)).toMatchObject({ blocked: 'the Owner: card #865 (Secret), then the first run', blockedSub: 'card #865: executed', red: false })
    // The line's own pending cards and questions were not read here, so the count stays unknown, not 0.
    expect(planOf(done).tiles.waitingOnYou).toBeNull()
    const open = linePlanBlock('3-4-verify-release-ci', { ok: true, data: ledger }, at, false, card('pending'), 'local_other')
    expect(planOf(open).inProgress.find(i => i.title === 'owner wait')).toBeUndefined()
    expect(planOf(open).needsYou.map(a => `${a.ref} | ${a.state} | ${a.red}`)).toEqual(['card #865 (Secret), then the first run | card #865: pending · asked by another session | true'])
    expect(planOf(open).tiles.waitingOnYou).toBe(1)
    expect(wait(linePlanBlock('3-4-verify-release-ci', { ok: true, data: ledger }, at, false, card('expired'), 'local_ci')).blockedSub).toBe('card #865: expired')
    // A card the platform cannot show is not counted on the Owner; the item goes to its own section.
    const among = planOf(linePlanBlock('3-4-verify-release-ci', { ok: true, data: ledger }, at, false, { ok: true, data: [] }, 'local_ci'))
    expect(among.noCard.map(a => a.state)).toEqual(["card #865: not among the platform's newest 500 cards"])
    expect(among.needsYou).toEqual([])
    expect(planOf(linePlanBlock('3-4-verify-release-ci', { ok: true, data: ledger }, at)).noCard.map(a => a.state)).toEqual(['card #865: not read'])
    // The line's session's own pending cards (not named by an item) and open questions are on the Owner too.
    const asks = {
      requests: { ok: true as const, data: [{ id: 'b', number: 870, action: 'apply_manifest', summary: 'Apply the cicd drift fix', status: 'pending', requester: 'agent', requester_thread: 'thread:local_ci', created_at: '2026-12-04T20:00:00Z', expires_at: '2026-12-06T00:00:00Z' }] },
      questions: { ok: true as const, data: [{ id: 'q', number: 41, status: 'open', requester: 'agent', requester_thread: 'thread:local_ci', title: 'Keep 14 days?', created_at: '2026-12-04T22:00:00Z', expires_at: '2026-12-06T00:00:00Z' }] },
    }
    const p = planOf(linePlanBlock('3-4-verify-release-ci', { ok: true, data: ledger }, at, false, card('executed'), 'local_ci', asks))
    expect(p.needsYou.map(a => `${a.ref} | ${a.state} | ${a.red}`)).toEqual(['card #870 | pending on the platform | true', 'question #41 | open on the platform | true'])
    expect(p.tiles.waitingOnYou).toBe(2)
  })
  // 2026-12-04, UI chief-of-staff line: the ledger took a request field (approval:<n> / question:<n>) and reads an
  // item waiting only while that card or question is open; line-plan's waiting on you now counts the same as needs-owner.
  it('counts an item with a request as on the Owner only while the ledger reads it open', () => {
    const withReq = (status: string, request: string) => ({ ...ledger, items: [{ id: 'x/R1', kind: 'item', title: 'asks', work: ['LANE-R'], since: '2026-12-04T20:00:00Z', status, status_reason: `waits on ${request} (pending)`, request }] })
    const asks = {
      requests: { ok: true as const, data: [{ id: 'b', number: 870, action: 'apply_manifest', summary: 'Apply', status: 'pending', requester: 'agent', requester_thread: 'thread:local_ci', created_at: '2026-12-04T20:00:00Z', expires_at: '2026-12-06T00:00:00Z' }] },
      questions: { ok: true as const, data: [{ id: 'q', number: 41, status: 'open', requester: 'agent', requester_thread: 'thread:local_ci', title: 'Keep 14 days?', created_at: '2026-12-04T22:00:00Z', expires_at: '2026-12-06T00:00:00Z' }] },
    }
    const card = { ok: true as const, data: [{ id: 'b', number: 870, action: 'apply_manifest', status: 'pending', requester: 'agent', requester_thread: 'thread:local_ci', created_at: '2026-12-04T20:00:00Z', expires_at: '2026-12-06T00:00:00Z' }] }
    const open = planOf(linePlanBlock('l', { ok: true, data: withReq('boundary', 'approval:870') }, at, false, card, 'local_ci', asks))
    expect(open.needsYou.map(a => `${a.ref} | ${a.state} | ${a.red}`)).toEqual(['approval:870 | card #870: pending | true', 'question #41 | open on the platform | true'])
    expect(open.tiles.waitingOnYou).toBe(2)
    expect(open.inProgress).toEqual([])
    const q = planOf(linePlanBlock('l', { ok: true, data: withReq('boundary', 'question:41') }, at, false, card, 'local_ci', asks))
    expect(q.needsYou.map(a => `${a.ref} | ${a.state}`)).toEqual(['question:41 | question #41: open', 'card #870 | pending on the platform'])
    const decided = planOf(linePlanBlock('l', { ok: true, data: withReq('pending', 'approval:870') }, at, false, card, 'local_ci', { questions: { ok: true, data: [] }, requests: { ok: true, data: [] } }))
    expect(decided.needsYou).toEqual([])
    expect(decided.tiles.waitingOnYou).toBe(0)
    expect(planOf(linePlanBlock('l', { ok: true, data: withReq('boundary', 'approval:870') }, at)).needsYou[0].state).toBe('card #870: open on the platform (the ledger)')
  })
  // 2026-12-04 PROD, the CI line's page: the top line read "on you 0" while Needs you listed 2 (an executed card and
  // a wait with no card number). Standard three: one count for both, executed cards drop, no-card waits get their own section.
  it('counts the top line and Needs you the same, drops executed cards, and keeps no-card waits apart', () => {
    const two = { ...ledger, items: [
      { id: 'x/W1', kind: 'item', title: 'ran', work: ['LANE-W'], since: '2026-12-03T00:00:00Z', status: 'boundary', status_reason: 'waits', waiting_on: 'card #865 (Secret)' },
      { id: 'x/W2', kind: 'item', title: 'no number', work: ['LANE-W'], since: '2026-12-03T00:00:00Z', status: 'boundary', status_reason: 'waits', waiting_on: 'the Owner to say which' },
    ] }
    const executed = { ok: true as const, data: [{ id: 'a', number: 865, action: 'owner_run_command', status: 'executed', requester: 'local_ci', requester_thread: 'thread:local_ci', created_at: '2026-12-03T00:00:00Z', expires_at: '2026-12-05T00:00:00Z', decided_by: 'owner' }] }
    const none = { requests: { ok: true as const, data: [] }, questions: { ok: true as const, data: [] } }
    const b = linePlanBlock('3-4-verify-release-ci', { ok: true, data: two }, at, false, executed, 'local_ci', none, null, { lines: { ok: true, data: { owner_waits: [{ id: 'x/W2' }] } } })
    const p = planOf(b)
    expect(p.tiles.waitingOnYou).toBe(0)
    expect(p.needsYou).toEqual([])
    expect(p.noCard.map(a => `${a.ref} | ${a.red}`)).toEqual(['the Owner to say which | false'])
    expect(p.inProgress.map(i => i.title)).toEqual(['ran'])
    expect(p.inProgressParts).toEqual({ inProgress: 0, waiting: 1, flow: null })
    expect(b.lead).toContain('(on you 0)')
  })
  // 2026-12-04 PROD, the cockpit line's G2: the top line read "3 of 8 items with evidence" beside 25%, which is 3 of 12;
  // once the ledger serves items_total (items-v2) the share is over all items.
  it('states the done share over all items once the ledger serves items_total', () => {
    const v2 = { ...ledger, rollup: { ...ledger.rollup, items_done: 3, items_total: 12, percent_done: 25 } }
    expect(linePlanBlock('3-4-verify-release-ci', { ok: true, data: v2 }, at).lead).toMatch(/· 25% done \(3 of 12 items\) ·/)
  })
  it('folds failed into in progress from the rollup, and shows each day the ledger serves', () => {
    const withBy = { ...ledger, rollup: { ...ledger.rollup, by_state: { ok: 1, pending: 1, fail: 1, boundary: 1, warn: 1, unknown: 1 }, commits_done: 157, commits_total: 388 }, daily: [{ day: '2026-12-03', commits_reached_prod: 4, items_done: 1, entries_written: 2 }, { day: '2026-12-04' }] }
    const b = linePlanBlock('3-4-verify-release-ci', { ok: true, data: withBy }, at)
    const p = planOf(b)
    expect(p.bar.segs.map(s => `${s.label} ${s.count}`)).toEqual(['done 1', 'in progress 2', 'waiting 1', 'overdue 1', 'not started 1'])
    expect(p.bar.commits).toEqual({ done: 157, total: 388 })
    expect(p.changed.days).toEqual([{ day: '2026-12-03', commits: 4, done: 1, written: 2 }, { day: '2026-12-04', commits: 0, done: 0, written: 0 }])
    expect(b.notes?.join(' ')).toContain('By day (commits reached PROD / items done / versions written): 12-03 4/1/2 · 12-04 0/0/0')
    expect(planOf(linePlanBlock('3-4-verify-release-ci', { ok: true, data: ledger }, at)).changed.note).toMatch(/^What changed: not measured here/)
  })
  // 2026-12-04 PROD, UI chief-of-staff line: 10-cockpit's page mixed its second goal's ten items with its first goal's
  // seven; goal=G2 shows only the items, done items, decisions and standards whose parent is that goal.
  it('shows one goal alone with goal=, and lists the line\'s goals to pick from', () => {
    const two = {
      ...ledger,
      // G2's rollup as the ledger serves it: the page reads a goal's numbers, never counts them (10-cockpit/I41).
      goals: [{ id: '3-4-verify-release-ci/G1', title: 'Fast to PROD' }, { id: '3-4-verify-release-ci/G2', title: 'Plans read by the system', rollup: { items_done: 1, items_open: 1, percent_done: 50, by_state: { ok: 1, pending: 1, unknown: 1 } } }],
      items: ledger.items.map(e => ({ ...e, parent: e.id === 'x/I1' || e.id === 'x/I2' ? '3-4-verify-release-ci/G2' : '3-4-verify-release-ci/G1' })),
      done: { count: 1, recent: [{ ...ledger.done.recent[0], parent: '3-4-verify-release-ci/G2' }] },
    }
    const all = planOf(linePlanBlock('3-4-verify-release-ci', { ok: true, data: two }, at))
    expect(all.goals.map(g => `${g.id} ${g.items} ${g.href}`)).toEqual(['G1 3 #brief?b=line-plan&line=3-4-verify-release-ci&goal=G1', 'G2 3 #brief?b=line-plan&line=3-4-verify-release-ci&goal=G2'])
    expect(all.goalShown).toBeNull()
    const b = linePlanBlock('3-4-verify-release-ci', { ok: true, data: two }, at, false, undefined, null, {}, 'G2')
    const g2 = planOf(b)
    expect(g2.goal).toBe('Plans read by the system')
    expect(g2.goalShown?.id).toBe('G2')
    expect(g2.inProgress.map(i => i.title)).toEqual(['pending one'])
    expect(g2.notStarted.noCommit.map(i => i.title)).toEqual(['unknown one'])
    expect(g2.tiles).toMatchObject({ scope: 3, inProgress: 1, waiting: 0, notStarted: 1 })
    expect(g2.bar.percent).toBe(50)
    expect(b.lead).toMatch(/^G2 · scope 3 items · 50% done \(1 of 2 items with evidence\)/)
    expect(linePlanBlock('3-4-verify-release-ci', { ok: true, data: two }, at, false, undefined, null, {}, 'G9').empty).toBe("no goal G9 in 3-4-verify-release-ci's ledger (its goals: G1, G2)")
    expect(parseBriefHash('#brief?b=line-plan&line=10-cockpit&goal=G2').goal).toBe('G2')
    expect(parseBriefHash('#brief?b=line-plan&line=10-cockpit&goal=../x').ignored).toBe(1)
  })
  // 2026-12-04, approvals line (c516157a7): the line read takes ?parent=<goal> and answers that goal alone with its
  // rollup; items may name delivered_by (other lines' items) whose states and progress are theirs.
  it('reads the goal the ledger cut with ?parent=, and says which lines deliver an item', () => {
    expect(addressOf({ group: 'agents', name: 'ledger-line', params: LEDGER_LINE_ENGINE_ASKS('10-cockpit')[0]! })).toBe('/api/v1/agentrt/ledger/lines/10-cockpit?days=7&done=all')
    const cut = {
      ...ledger,
      goals: [{ id: '3-4-verify-release-ci/G2', title: 'Plans read by the system', rollup: { items_done: 3, items_open: 1, percent_done: 75, by_state: { ok: 3, pending: 1 } } }],
      rollup: { items_done: 3, items_open: 1, percent_done: 75, by_state: { ok: 3, pending: 1 } },
      items: [{ id: 'x/I9', kind: 'item', title: 'nested under a standard', work: [], delivered_by: ['5-approvals/I3', '5-approvals/I5', '11-station/I2'], parent: '3-4-verify-release-ci/S4', since: '2026-12-04T20:00:00Z', status: 'pending', measured_by: 'items' as const, progress: { done: 2, total: 5, unit: 'commits_on_prod' } }],
    }
    const b = linePlanBlock('3-4-verify-release-ci', { ok: true, data: cut }, at, false, undefined, null, {}, 'G2')
    const p = planOf(b)
    expect(p.inProgress.map(i => i.title)).toEqual(['nested under a standard'])
    expect(p.inProgress[0].deliveredBy).toEqual([{ line: '5-approvals', items: ['I3', 'I5'] }, { line: '11-station', items: ['I2'] }])
    expect(p.inProgress[0].stateWhy).toBeNull()
    expect(p.bar.percent).toBe(75)
    expect(p.measured).toMatchObject({ items: 1 })
    expect(b.notes?.join(' ')).toContain('Cut to G2 by the ledger (?parent=)')
    expect(b.notes?.join(' ')).toContain('I9 ← 5-approvals I3, I5; 11-station I2')
  })
  // 事故 2026-12-04 PROD: the page asked the UI engine's ledger-line and ledger-lines reads with days; that engine
  // answered 400 to a parameter a read does not take, and both plan blocks read nothing. The engine is asked with days
  // (and parent) first, and again with only what an older engine takes when it says it takes no such parameter.
  it('asks the engine\'s ledger reads again with less when it takes no such parameter', async () => {
    expect(LEDGER_LINE_ENGINE_ASKS('10-cockpit')).toEqual([{ line: '10-cockpit', days: '7', done: 'all' }, { line: '10-cockpit' }])
    expect(LEDGER_LINES_ENGINE_ASKS).toEqual([{ days: '7' }, {}])
    const seen: Record<string, string>[] = []
    const older = (p: Record<string, string>) => { seen.push(p); return p.days ? Promise.reject(new Error('ledger-line (engine): UI engine not reached: HTTP 400: ledger-line takes no parameter days')) : Promise.resolve('whole') }
    await expect(askInTurn(LEDGER_LINE_ENGINE_ASKS('10-cockpit'), older)).resolves.toBe('whole')
    expect(seen).toEqual([{ line: '10-cockpit', days: '7', done: 'all' }, { line: '10-cockpit' }])
    await expect(askInTurn([{ line: 'x' }, {}], () => Promise.reject(new Error('HTTP 404: no goal')))).rejects.toThrow('404')
  })
  // LANE-FACE2-STAGES, 2026-12-05: the line read served only its 5 newest done items (10-cockpit had 9), so How far it
  // got said 5 of 9 served and R1's list named the rest by id. Admin's b9bdbb44 (PROD 11:38 AM CT) gives every one with
  // ?done=all; read that way, they are the line's done items and their count.
  it('takes every done item when the ledger serves done.all', () => {
    const e = (n: number) => ({ id: `10-cockpit/I${n}`, kind: 'item', title: `I${n}`, status: 'ok' })
    const l = ledgerOf({ id: '10-cockpit', done: { count: 9, recent: [1, 2, 3, 4, 5].map(e), all: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(e) } })
    expect(l.done?.recent?.map(x => x.title)).toEqual(['I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7', 'I8', 'I9'])
    expect(l.done?.count).toBe(9)
  })
  // Its control: a platform or engine that does not pass done=all leaves the newest five as before.
  it('keeps the newest five when the read has no done.all', () => {
    const l = ledgerOf({ id: '10-cockpit', done: { count: 9, recent: [{ id: '10-cockpit/I1', title: 'I1' }] } })
    expect(l.done).toEqual({ count: 9, recent: [{ id: '10-cockpit/I1', title: 'I1' }] })
  })
  it('takes line= from the address and leaves the line blocks out of the default page', () => {
    expect(parseBriefHash('#brief?b=line-plan&line=3-4-verify-release-ci').line).toBe('3-4-verify-release-ci')
    expect(parseBriefHash('#brief').blocks).not.toContain('line-plan')
  })
})

// 2026-12-04 (step 2, needs-owner): "anything waiting for me" was answered from the live frame's Needs you count with
// no list; the block lists the requests awaiting a decision and the open questions, oldest first, by the line that asked.
describe('needs-owner', () => {
  const now = Date.parse('2026-12-04T23:00:00Z')
  const seats = { ok: true as const, data: [{ seat: '3-4-verify-release-ci', title: 'CI', thread: 'thread:local_ci' }] }
  const req = (n: number, extra: Record<string, unknown> = {}) => ({ id: `r${n}`, number: n, action: 'apply_manifest', tier: 'C', env: 'prod', summary: `card ${n}`, status: 'pending', requester: 'agent', requester_thread: 'thread:local_ci', created_at: '2026-12-04T20:00:00Z', expires_at: '2026-12-05T20:00:00Z', ...extra })
  const requests = { ok: true as const, data: pendingOf({ approvals: [req(1), req(2, { drill: true }), req(4, { requester_thread: 'thread:local_other', created_at: '2026-12-04T18:00:00Z' })] }) }
  const questions = { ok: true as const, data: [{ id: 'q1', number: 7, status: 'open', requester: 'agent', requester_thread: 'thread:local_ci', title: 'Which one?', created_at: '2026-12-04T22:30:00Z', expires_at: '2026-12-04T23:20:00Z' }] }
  it('lists what awaits a decision or an answer, oldest first, leaving drills out (the pending route expires a request itself)', () => {
    const b = needsOwnerBlock({ requests, questions }, seats, null, now)
    expect(b.rows.map(r => `${r[0].text} (${r[0].sub}) | ${r[1].text} | ${r[3].text}`)).toEqual(['card 4 (request #4 · prod) | local_other | 21h left', 'card 1 (request #1 · prod) | 3-4-verify-release-ci | 21h left', 'Which one? (question #7) | 3-4-verify-release-ci | 20m left'])
    expect(b.lead).toBe('2 requests awaiting your decision · 1 question waiting for your answer · oldest waiting 5h')
    expect(b.notes?.join(' ')).toContain('1 of 3 rows came from a session that sits no seat')
    expect(b.rows[0][0].title).toBe('apply_manifest · tier C')
    expect(briefDigest('head', [b])).toContain('card 4 (request #4 · prod) | local_other')
  })
  // 2026-12-04 PROD: requester_thread is free text ("thread:local_… （CI seat）"); the whole string never matched a seat.
  it('takes the asking session out of free text before matching it to a seat', () => {
    expect(askerSession({ requester: 'x', requester_thread: 'thread:local_7de640c4-4b19 （箭3，CI 席位）' })).toBe('local_7de640c4-4b19')
    expect(askerSession({ requester: 'local_abcdef12-3', requester_thread: '箭3 CI 线' })).toBe('local_abcdef12-3')
    const free = { ok: true as const, data: [req(9, { requester_thread: 'thread:local_0a1b2c3d-4e5f （CI seat）', requester: 'agent' })] }
    expect(needsOwnerBlock({ requests: free, questions: { ok: true, data: [] } }, { ok: true, data: [{ seat: 's', thread: 'thread:local_0a1b2c3d-4e5f' }] }, 's', now).rows).toHaveLength(1)
  })
  it('keeps one line with line=, and says what was not read instead of none', () => {
    const one = needsOwnerBlock({ requests, questions }, seats, '3-4-verify-release-ci', now)
    expect(one.rows).toHaveLength(2)
    const none = needsOwnerBlock({ requests: { ok: true, data: [] }, questions: { ok: false, reason: 'HTTP 502' } }, seats, null, now)
    expect(none.empty).toBe('nothing in what was read; questions: not read (HTTP 502)')
    expect(none.lead).toBe('0 requests awaiting your decision · questions not read')
    expect(needsOwnerBlock({ requests: { ok: true, data: [] }, questions: { ok: true, data: [] } }, seats, null, now).empty).toBe('no card or question waits on the Owner')
    expect(parseBriefHash('#brief').blocks).not.toContain('needs-owner')
  })
})

// 2026-12-04 (step 2, line-alive): "is it stuck" had no page; the map already computes each seat's signs (heartbeat,
// mail read, commit, unread mail, the item it is doing), so the block lists them per line and adds no rule of its own.
describe('line-alive', () => {
  const now = Date.parse('2026-12-04T23:40:00Z')
  const m = (seat: string, kind: string, awake: Record<string, unknown>, doing: Record<string, unknown> | null = null) => ({ seat, kind, display_name: seat.toUpperCase(), awake, doing })
  const map = { read_at: '2026-12-04T23:39:00Z', rule: { awake_within_minutes: 30 }, domains: [
    { domain: 'a', members: [m('ci', 'owner', { value: 'awake', last_beat: '2026-12-04T23:30:00Z', last_read: '2026-12-04T23:00:00Z', last_commit: null, unread: 0 }, { id: 'ci/I23', title: 'Raw record per install', updated_at: '2026-12-04T23:00:00Z' })] },
    { domain: 'b', members: [m('compute', 'owner', { value: 'awake', last_beat: '2026-12-04T23:20:00Z', unread: 4, oldest_unread_at: '2026-12-04T21:00:00Z' }), m('lineage', 'owner', { value: 'unknown', reason: 'no_signal', unread: null }), m('audit', 'owner', { value: 'asleep', last_commit: '2026-12-04T10:00:00Z', unread: 0 }), m('local_x', 'side', { value: 'awake', unread: 0 }), m('ci', 'owner', { value: 'awake' })] },
  ] }
  it('lists each line once, unread mail first, then unknown, asleep, awake, with its signs', () => {
    const b = lineAliveBlock({ ok: true, data: map }, null, now)
    expect(b.rows.map(r => `${r[0].text} | ${r[1].text} | ${r[2].text}`)).toEqual(['compute | awake · 20m | 4 unread', 'lineage | unknown | not read', 'audit | asleep · 13h | 0', 'ci | awake · 10m | 0'])
    expect(b.rows[0][2].sub).toBe('oldest 2h')
    expect(b.rows[3][1].sub).toBe('beat 10m · read 40m · commit –')
    expect(b.rows[3][3].text).toBe('Raw record per install')
    expect(b.lead).toBe('2 awake · 1 asleep · 1 unknown · 1 with unread mail')
    expect(b.notes?.join(' ')).toContain('within 30 minutes')
    expect(b.notes?.join(' ')).toContain('1 side sessions and temporary seats left out')
  })
  it('names one seat with line=, a side session too, and says when the map was not read', () => {
    expect(lineAliveBlock({ ok: true, data: map }, 'local_x', now).rows).toHaveLength(1)
    expect(lineAliveBlock({ ok: true, data: map }, 'nope', now).empty).toBe('nope is not a seat in the roster')
    expect(lineAliveBlock({ ok: false, reason: 'HTTP 502' }, null, now).empty).toBe('workforce not read: HTTP 502')
    expect(parseBriefHash('#brief').blocks).not.toContain('line-alive')
  })
})

// 2026-12-04: the all-lines overview asked for with the line-plan redraw; the ledger keeps no project goal, so the
// block must say none rather than write one.
describe('lines-plan', () => {
  const lines = {
    lines: [
      { id: '3-4-verify-release-ci', goal: 'Fast to PROD', done: 4, counts: { ok: 0, pending: 13, boundary: 3, warn: 1, unknown: 2 }, rollup: { items_done: 4, items_open: 17, percent_done: 19 }, headline: { title: 'late one', status: 'warn', status_reason: 'waited past' } },
      { id: '5-approvals', goal: '', done: 0, counts: {}, rollup: {} },
    ],
    rollup: { items_done: 43, items_open: 178, percent_done: 19.5, commits_done: 3438, commits_total: 4298 },
  }
  it('gives every line its goal, bar, waits and link, waits on the Owner first, and says the project has no goal', () => {
    const seats = { ok: true as const, data: [{ seat: '5-approvals', thread: 'thread:local_ap' }] }
    const asks = {
      requests: { ok: true as const, data: [{ id: 'b', number: 870, action: 'apply_manifest', status: 'pending', requester: 'agent', requester_thread: 'thread:local_ap', created_at: '2026-12-04T20:00:00Z', expires_at: '2099-01-01T00:00:00Z' }] },
      questions: { ok: true as const, data: [] },
    }
    const b = linesPlanBlock({ ok: true, data: lines }, asks, seats, Date.parse('2026-12-04T23:00:00Z'))
    const p = b.plan
    if (p?.kind !== 'lines') throw new Error('no lines plan')
    expect(p.goal).toBeNull()
    expect(p.total.percent).toBe(19.5)
    expect(p.total.commits).toEqual({ done: 3438, total: 4298 })
    expect(p.lines.map(l => [l.id, l.goal, l.bar.percent, l.waiting, l.overdue, l.href])).toEqual([
      ['5-approvals', null, null, 1, 0, '#brief?b=line-plan&line=5-approvals'],
      ['3-4-verify-release-ci', 'Fast to PROD', 19, 0, 1, '#brief?b=line-plan&line=3-4-verify-release-ci'],
    ])
    expect(p.lines[1].bar.segs.map(s => `${s.label} ${s.count}`)).toEqual(['done 4', 'in progress 13', 'waiting 3', 'overdue 1', 'not started 2'])
    expect(b.notes?.[0]).toMatch(/^The project's goal: none/)
    expect(linesPlanBlock({ ok: true, data: lines }).plan).toMatchObject({ lines: [{ waiting: null }, { waiting: null }] })
    expect(linesPlanBlock({ ok: false, reason: '404' }).empty).toBe('ledger not read: 404')
  })

})

// 2026-12-05, UI chief of staff: how much each block's two faces are used (agents reading the text, people opening the
// page). Each reader names its read once in X-Bifrost-View and the platform counts brief_block_reads{block,harness} and
// console_page_views{page,format} (8-3-metrics/I18); get_brief's total is mcp_tool_calls. Before the counters are
// exported the readout serves them unmeasured: the block says not measured with that note, never 0. Positive control:
// served counters split per block by harness (claude/codex = agents, console = the page).
describe('brief-use', () => {
  const ev = (rs: Evaluation['readings']): BriefSources => ({ evaluation: { ok: true, data: { readings: rs } } })
  const r = (name: string, labels: Record<string, string>, value: number | null, note?: string) => ({ name, labels, value, unit: 'count', ...(note ? { note } : {}) })
  it('counts reads per block and face from the platform, and says not measured before the counters exist', () => {
    const spec = parseBriefHash('#brief?b=brief-use')
    expect(spec.blocks).toEqual(['brief-use'])
    expect(parseBriefHash('#brief').blocks).not.toContain('brief-use')
    const [b] = buildBlocks(spec, ev([
      r('mcp_tool_calls', { tool: 'get_brief', harness: 'claude', status: '2xx' }, 30), r('mcp_tool_calls', { tool: 'get_ledger', harness: 'claude', status: '2xx' }, 9),
      r('console_page_views', { page: 'brief', format: 'page' }, 12), r('console_page_views', { page: 'brief', format: 'text' }, 31), r('console_page_views', { page: 'health', format: 'page' }, 50),
      r('brief_block_reads', { block: 'line-plan', harness: 'claude' }, 20), r('brief_block_reads', { block: 'line-plan', harness: 'codex' }, 3), r('brief_block_reads', { block: 'line-plan', harness: 'console' }, 9),
      r('brief_block_reads', { block: 'ci-runs', harness: 'console' }, 2),
    ]))
    expect(b.rows.map(x => x.map(c => c.text))).toEqual([['All blocks together', '30', '12'], ['line-plan', '23', '9'], ['ci-runs', '0', '2']])
    expect(b.notes?.[1]).toContain('get_brief and as=text together): 31')
    const note = 'brief_block_reads_total is not exported yet'
    const [none] = buildBlocks(spec, ev([r('mcp_tool_calls', { tool: 'get_ledger' }, 2), r('brief_block_reads', {}, null, note), r('console_page_views', {}, null, 'console_page_views_total is not exported yet')]))
    expect(none.rows.map(x => x.map(c => c.text))).toEqual([['All blocks together', '0', 'not measured'], ['Each block', 'not measured', 'not measured']])
    expect(none.rows[1][1].title).toBe(note)
  })
  // 2026-12-05: each face names its read once; the header carries the face and the blocks, at most 20, as the
  // platform's counter reads it (format page or text).
  it('names the face and blocks in one view header', () => {
    expect(briefViewHeader(parseBriefHash('#brief?b=line-plan,ci-runs&line=10-cockpit'))).toBe('page=brief; format=page; blocks=line-plan,ci-runs')
    expect(briefViewHeader(parseBriefHash('#brief?b=line-plan&line=x&as=text'))).toBe('page=brief; format=text; blocks=line-plan,line-background')
  })
})

// Plan page cut to sections (task m_01M933ATJ3, 2026-12-05): #brief part=handed-out sat on the skeleton 16 s while it
// waited for the commits (GET /api/v1/lineage), which Handed out does not draw. A part reads only what it draws.
describe('briefPlan with part=', () => {
  it('reads the commits, the map and the debt only for the sections that draw them', async () => {
    const { briefPlan } = await import('../briefText')
    const plan = (part: string) => briefPlan(parseBriefHash(`#brief?b=line-plan&line=10-cockpit${part}`))
    expect(plan('')).toMatchObject({ lineage: true, workforce: true, debt: true, tasks: true })
    expect(plan('&part=handed-out')).toMatchObject({ lineage: false, workforce: true, debt: false, tasks: true })
    expect(plan('&part=debt')).toMatchObject({ lineage: false, workforce: false, debt: true })
    expect(plan('&part=recent')).toMatchObject({ lineage: true, workforce: true, debt: false })
    // 2026-12-05: PROD part=idle led every row with the bare session id; the cut page never read the map's names.
    expect(plan('&part=idle')).toMatchObject({ workforce: true, debt: false })
    expect(briefPlan(parseBriefHash('#brief?b=line-alive&part=debt'))).toMatchObject({ workforce: true })
  })
})

// Seat-signed notes (task m_01M92NBR70, 2026-12-05): after a change of account a line's notes showed the session id
// (local_ and eight hex) of whichever thread wrote them, old and new apart. A note is signed by the roster's seat for
// its writer's thread, the one sitting it now or one it sat before (GET /catalog/seats past_threads). The control: a
// thread the roster never seated keeps its short session id.
describe('notes signed by seat', () => {
  it('names the seat for the thread that sits it now and for the one it sat before', async () => {
    const { seatByThread } = await import('../briefCells')
    const { withSeat } = await import('../briefNotes')
    const seats = seatByThread([
      { seat: '10-cockpit', thread: 'thread:local_bbbbbbbb-1111', past_threads: ['thread:local_aaaaaaaa-2222'] },
      { seat: '3-4-verify-release-ci', thread: 'thread:local_cccccccc-3333' },
    ])
    const note = (by: string) => ({ id: 'n1', text: 'x', by, at: '' })
    expect(noteByline(withSeat(note('thread:local_aaaaaaaa-2222'), seats))).toBe("Agent's note · 10-cockpit")
    expect(noteByline(withSeat(note('local_bbbbbbbb-1111'), seats))).toBe("Agent's note · 10-cockpit")
    expect(noteByline(withSeat(note('thread:local_dddddddd-4444-5555'), seats))).toBe("Agent's note · thread:local_dddddddd")
    expect(noteByline(withSeat(note('thread:local_aaaaaaaa-2222'), null))).toBe("Agent's note · thread:local_aaaaaaaa")
    expect(withSeat({ missing: 'not read' }, seats)).toEqual({ missing: 'not read' })
  })
})
