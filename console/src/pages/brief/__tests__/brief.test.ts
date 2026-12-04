import { describe, expect, it } from 'vitest'
import { buildBlocks, deltaText, knownPipeline, readingNames, secondsText, type Evaluation } from '../briefModel'
import { BLOCKS, briefHash, isBriefHash, parseBriefHash } from '../briefSpec'

// 2026-12-04, UI pilot (a line answers its progress question with blocks): the address is the whole recipe. It may
// choose blocks and a scope and nothing else; unknown parts are counted, never echoed.
describe('brief address', () => {
  it('reads blocks, pipeline and days', () => {
    const s = parseBriefHash('#brief?b=ci-runs,ci-failures&pipeline=platform&days=1')
    expect(s).toEqual({ blocks: ['ci-runs', 'ci-failures'], pipeline: 'platform', days: 1, ignored: 0 })
  })
  it('opens every block for a bare #brief', () => {
    expect(parseBriefHash('#brief').blocks).toEqual([...BLOCKS])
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
    { name: 'guard_blocks', value: 20, unit: 'count' },
  ],
}

// The page shows the readout's own values; it never fills a missing one (LAW-8).
describe('brief blocks', () => {
  it('asks the readout only for the readings its blocks show', () => {
    expect(readingNames(['ci-runs', 'ci-duration'])).toEqual(['ci_success_ratio', 'ci_run_p50_seconds'])
  })
  it('shows CI rows as the readout gives them, scoped to a pipeline', () => {
    const spec = parseBriefHash('#brief?b=ci-runs,ci-duration,ci-queue,ci-failures&pipeline=platform')
    const [runs, time, queue, fails] = buildBlocks(spec, { evaluation: { ok: true, data: ev } })
    expect(runs.rows.map(r => r.map(c => c.text))).toEqual([['platform', '2304', '93.4%', '95.8%', '−2.4']])
    expect(time.rows[0].map(c => c.text)).toEqual(['platform', '4m 15s', '2m 55s', '+1m 21s'])
    expect(time.rows[0][3].tone).toBe('down')
    expect(queue.rows).toEqual([])
    expect(fails.rows.map(r => r[1].text)).toEqual(['test-console', 'test-api'])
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
    expect(svc.rows.map(r => r.map(c => c.text))).toEqual([
      ['MCP tools', '145', '20 calls', '–'],
      ['Platform actions', '51', '312 records', '–'],
      ['Skills', '1', 'not measured', '–'],
      ['Hooks', '2', '20 blocked', '–'],
    ])
    expect(svc.notes).toEqual(['Skills: bifrost_agent_skill_calls_total is not exported yet'])
  })
  // STG review 2026-12-04 (Design, 55f84e455): Used had no window before; the two-window reading less this one
  // gives it exactly, including rows only the window before had (compare drops those).
  it('services: the window before is the two-window count less this one', () => {
    const two: Evaluation = { readings: [
      { name: 'mcp_tool_calls', labels: { tool: 'send_message' }, value: 30, unit: 'count' },
      { name: 'mcp_tool_calls', labels: { tool: 'get_ledger' }, value: 2, unit: 'count' },
      { name: 'mcp_tool_calls', labels: { tool: 'drain_node' }, value: 5, unit: 'count' },
      { name: 'agent_actions', labels: { law: 'x', outcome: 'done' }, value: 400, unit: 'count' },
      { name: 'guard_blocks', value: 25, unit: 'count' },
    ] }
    const [svc] = buildBlocks(parseBriefHash('#brief?b=services'), { evaluation: { ok: true, data: ev }, servicesTwoWindows: { ok: true, data: two } })
    expect(svc.rows.map(r => r[3].text)).toEqual(['17', '88', '–', '5'])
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
    expect(svc.rows[2][1].text).toBe('not measured')
  })
  it('formats time and change', () => {
    expect(secondsText(34)).toBe('34s')
    expect(secondsText(120)).toBe('2m')
    expect(deltaText({ name: 'x', value: 1, unit: 'ratio', delta: 0.011 }, false)).toEqual({ text: '+1.1', tone: 'up', title: 'percentage points' })
  })
})
