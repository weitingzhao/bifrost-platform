// Block standard v2.0 W3 (SDK · Widget task m_01M9CRG6HX, 2026-12-09): the CI page's six sections and the five CI
// reading blocks each carry a card, picked from the page's own computation. The ready-queue rows are PROD's answer of
// 12-09 (get_evaluation_readings ready_queue_length,ready_queue_oldest_seconds,ready_to_main_p50_seconds compare).
import { describe, expect, it } from 'vitest'
import { parseBriefHash } from '../briefSpec'
import { buildBlock } from '../blockModules'
import type { BriefSources, Evaluation, Reading } from '../briefCells'
import { CI_SECTION_BLOCKS } from '../ciSections'

const r = (name: string, labels: Record<string, string>, value: number | null, prev: number | null, unit: string, samples = 100): Reading =>
  ({ name, labels, value, unit, status: value == null ? 'too_few' : 'ok', samples, prev, prev_status: prev == null ? 'absent' : 'ok', delta: value != null && prev != null ? value - prev : null })

const window = { from: '2026-12-02T06:00:00Z', to: '2026-12-09T06:00:00Z', days: 7 }
const ev = (queue: number, oldest: number): Evaluation => ({
  window, previous_window: { from: '2026-11-25T06:00:00Z', to: '2026-12-02T06:00:00Z', days: 7 },
  readings: [
    r('ci_success_ratio', { pipeline: 'all' }, 0.939, 0.97, 'ratio', 4590),
    r('ci_success_ratio', { pipeline: 'bifrost-ci-platform' }, 0.934, 0.959, 'ratio', 2927),
    r('ci_success_ratio', { pipeline: 'bifrost-ci-infra' }, 1, 1, 'ratio', 1355),
    r('ci_run_p50_seconds', { pipeline: 'all' }, 250, 191, 'seconds'),
    r('ci_run_p50_seconds', { pipeline: 'bifrost-ci-platform' }, 241, 167, 'seconds'),
    r('ci_queue_p50_seconds', { run_prefix: 'all' }, 3, null, 'seconds'),
    r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'test-console' }, 87, 28, 'count'),
    r('ci_failures', { pipeline: 'bifrost-ci-infra', failed_task: 'check' }, 81, 9, 'count'),
    // PROD 12-09: the all row and a repository row of each; the card takes the all row, never a sum.
    r('ready_queue_length', { repo: 'all' }, queue, 1, 'count', 0),
    r('ready_queue_length', { repo: 'bifrost-platform' }, queue, 1, 'count', 0),
    r('ready_queue_oldest_seconds', { repo: 'all' }, oldest, 287, 'seconds', 0),
    r('ready_to_main_p50_seconds', { repo: 'all' }, 236, 210, 'seconds', 1975),
    r('ready_to_main_p50_seconds', { repo: 'bifrost-platform' }, 285, 185.5, 'seconds', 1213),
  ],
})
const targets = { ok: true as const, data: [{ id: '3-4-verify-release-ci/S2', title: 's2', name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, target: 0.95, better: 'higher' as const }] }
const src = (e: Evaluation): BriefSources => ({ evaluation: { ok: true, data: e }, ciTargets: targets } as unknown as BriefSources)
const spec = parseBriefHash('#brief?b=ci-flow')
const card = (id: Parameters<typeof buildBlock>[0], e = ev(0, 0)) => buildBlock(id, spec, src(e)).card!

describe('CI cards', () => {
  it('answers how many wait to land and the oldest, from the all row at the end of the last whole day', () => {
    const none = card('ci-flow')
    expect([none.main.value, none.main.unit, none.main.aside, none.state, none.zero]).toEqual(['0', 'waiting to land', 'end of Dec 8', 'clear', undefined])
    expect(none.say).toMatch(/^at the end of Dec 8: ready → main 3m 56s median/)
    const two = card('ci-flow', ev(2, 5400))
    expect([two.main.value, two.state]).toEqual(['2', 'watch'])
    expect(two.say).toContain('oldest 1h 30m')
  })

  it('gives every CI block a card with a state, and three exceptions at most', () => {
    for (const id of [...CI_SECTION_BLOCKS, 'ci-highlights', 'ci-runs', 'ci-duration', 'ci-queue', 'ci-failures'] as const) {
      const c = card(id, ev(1, 60))
      expect(['clear', 'watch', 'unmeasured'], id).toContain(c.state)
      expect(c.exceptions.length, id).toBeLessThanOrEqual(3)
      for (const x of c.exceptions) expect(['you', 'idle', 'waiting', 'doing', 'todo', 'done'], id).toContain(x.key)
    }
  })

  it('reads the missed target and the steps that rose as the page does', () => {
    const g = card('ci-glance')
    expect([g.main.value, g.main.unit, g.state, g.exceptions[0]?.text]).toEqual(['1', 'target missed', 'watch', 'Success · platform 93.4%'])
    const w = card('ci-worse')
    expect([w.main.value, w.exceptions.map(x => x.text)]).toEqual(['2', ['infra · check', 'platform · test-console']])
    const runs = card('ci-runs')
    expect([runs.main.value, runs.main.tone, runs.say]).toEqual(['93.4%', 'you', '−2.5 pts against the week before · target 95.0%, missed'])
  })

  it('draws success by day, a day with no value left out and said, never a 0 (LAW-8)', () => {
    const DAY = 86_400_000
    const end = Date.parse(window.to)
    const day = (ago: number, value: number | null): Reading => ({ ...r('ci_success_ratio', { pipeline: 'bifrost-ci-platform' }, value, null, 'ratio'), window: { from: new Date(end - ago * DAY).toISOString(), to: new Date(end - (ago - 1) * DAY).toISOString(), days: 1 } } as Reading)
    const series: Evaluation = { window: { from: '2026-11-25T06:00:00Z', to: window.to, days: 14 }, readings: [day(3, 0.9), day(2, null), day(1, 0.95)] }
    const c = buildBlock('ci-trend', spec, { ...src(ev(0, 0)), 'src:ci-series': { ok: true, data: series } } as unknown as BriefSources).card!
    expect(c.chart?.kind === 'days' && c.chart.parts.map(p => p.value)).toEqual([90, 95])
    expect([c.main.value, c.state]).toEqual(['93.4%', 'watch'])
    expect(c.say).toContain('5 days not measured, left out')
  })

  it('says why when the readings are not read, never a 0', () => {
    const c = buildBlock('ci-flow', spec, { evaluation: { ok: false, reason: 'HTTP 502' } } as unknown as BriefSources).card!
    expect([c.state, c.main.value]).toEqual(['unmeasured', 'not measured'])
    const t = card('ci-trend')
    expect(t.state).toBe('unmeasured')
  })
})
