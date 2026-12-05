import { describe, expect, it } from 'vitest'
import { briefHash, parseBriefHash } from '../briefSpec'
import { breakable, ciPage, isCiPage } from '../ciPage'
import type { Evaluation, Reading } from '../briefCells'
import type { Reach } from '../reachBlock'

// CI page relayout (LANE-FACE1-CIPAGE, task m_01M92NTXVW, 2026-12-05): the five ci-* blocks were five tables in one
// 400px column with no verdict; the page is now six sections. The tiles read the readout's pipeline=all rows (task
// m_01M92PGMZ0); ci_failures has no such row, so Failed steps is the pipeline with the most and says so.

const ALL = '#brief?b=ci-highlights,ci-runs,ci-duration,ci-queue,ci-failures'
const r = (name: string, labels: Record<string, string>, value: number | null, prev: number | null, unit: string, samples = 100): Reading =>
  ({ name, labels, value, unit, status: value == null ? 'too_few' : 'ok', samples, prev, prev_status: prev == null ? 'absent' : 'ok', delta: value != null && prev != null ? value - prev : null })

const ev: Evaluation = {
  window: { from: '2026-11-28T06:00:00Z', to: '2026-12-05T06:00:00Z', days: 7 },
  previous_window: { from: '2026-11-21T06:00:00Z', to: '2026-11-28T06:00:00Z', days: 7 },
  readings: [
    r('ci_success_ratio', { pipeline: 'all' }, 0.939, 0.97, 'ratio', 4590),
    r('ci_success_ratio', { pipeline: 'bifrost-ci-platform' }, 0.934, 0.959, 'ratio', 2927),
    r('ci_success_ratio', { pipeline: 'bifrost-ci-infra' }, 1, 1, 'ratio', 1355),
    r('ci_run_p50_seconds', { pipeline: 'all' }, 250, 191, 'seconds'),
    r('ci_run_p50_seconds', { pipeline: 'bifrost-ci-platform' }, 241, 167, 'seconds'),
    r('ci_queue_p50_seconds', { run_prefix: 'all' }, 3, null, 'seconds'),
    r('ci_queue_p50_seconds', { run_prefix: 'ci-platform' }, 10, 4, 'seconds'),
    r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'test-console' }, 87, 28, 'count'),
    r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'test-api' }, 2, 1, 'count'),
    r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'test-api/TestAssemblyOnlyShrinks' }, 26, 1, 'count'),
    r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'reason:PipelineRunTimeout' }, 8, 10, 'count'),
    r('ci_failures', { pipeline: 'bifrost-ci-infra', failed_task: 'check' }, 81, 9, 'count'),
  ],
}

describe('CI page', () => {
  it('is drawn only for an address naming the five CI blocks as a page', () => {
    expect(isCiPage(parseBriefHash(ALL))).toBe(true)
    expect(isCiPage(parseBriefHash('#brief?b=ci-failures'))).toBe(false)
    expect(isCiPage(parseBriefHash(`${ALL}&as=text`))).toBe(false)
    expect(isCiPage(parseBriefHash(`${ALL}&view=trend`))).toBe(false)
  })

  it('reads part= as CI sections, leaves the plan sections alone and round-trips', () => {
    const spec = parseBriefHash(`${ALL}&part=worse,nope`)
    expect(spec.ciPart).toEqual(['worse'])
    expect(spec.part).toBeNull()
    expect(spec.ignored).toBe(1)
    expect(briefHash(spec)).toBe(`${ALL}&part=worse`)
    expect(parseBriefHash('#brief?b=line-plan&line=x&part=tiles').ciPart).toBeNull()
  })

  it('takes the tiles from the all-pipelines rows, Failed steps from the pipeline with the most', () => {
    const p = ciPage(parseBriefHash(ALL), { ok: true, data: ev }, undefined, undefined)
    const [s, t, q, f] = p.tiles
    expect(s).toMatchObject({ value: '93.9%', sub: 'all pipelines, 4,590 runs', delta: { text: '−3.1 pts from 97.0%', tone: 'worse' } })
    expect(t).toMatchObject({ value: '4m 10s', delta: { text: '+59s from 3m 11s', tone: 'worse' } })
    expect(q).toMatchObject({ value: '3s', delta: { text: 'no week before to compare' } })
    expect(f).toMatchObject({ value: '123', sub: 'platform, the most of any pipeline (the others 81)', delta: { text: '+83 from 40', tone: 'bad' } })
  })

  it('puts a test under its step and ranks what rose by failures added over at least ten', () => {
    const p = ciPage(parseBriefHash(ALL), { ok: true, data: ev }, undefined, undefined)
    const api = p.failures.groups[0].steps.find(s => s.name === 'test-api')
    expect(api).toMatchObject({ now: 28, before: 2, tests: [{ name: 'TestAssemblyOnlyShrinks', now: 26, before: 1 }] })
    expect(p.failures.groups[0].steps.map(s => s.name)).toContain('timed out')
    expect(p.worse.items.map(i => `${i.where}/${i.name}`)).toEqual(['infra/check', 'platform · test-api/TestAssemblyOnlyShrinks', 'platform/test-console', 'platform/test-api'])
    expect(p.verdict.strong).toBe('Success fell on 1 of 2 pipelines')
  })

  it('says why when the readings are not read, the raw error behind the i', () => {
    const raw = 'prometheus query: Get "http://prom:9090/api/v1/query?query=x": context deadline exceeded'
    const p = ciPage(parseBriefHash(ALL), { ok: false, reason: raw }, undefined, undefined)
    expect(p.failed).toBe('readings not read: Prometheus could not be read (timed out)')
    expect(p.details).toEqual([raw])
  })

  it('counts the places that run main and lists the stuck ones, longest wait first', () => {
    const reach: Reach = {
      released: { running: [
        { deliverable: 'trade-prod', environment: 'prod', commits: { api: 'a0' } },
        { deliverable: 'trade-stg', environment: 'stg', commits: { api: 'a2', ui: 'u0' } },
      ] },
      unreleased: {
        api: { ok: true, data: { repo: 'api', main: 'a2', prod: { deliverable: 'trade-prod', commit: 'a0' }, count: 2, oldest: { commit: 'a1', waiting_seconds: 7200, entered_main_at: '2026-12-03T00:00:00Z' }, commits: [{ commit: 'a2', waiting_seconds: 60, entered_main_at: '2026-12-04T00:00:00Z' }, { commit: 'a1', waiting_seconds: 7200, entered_main_at: '2026-12-03T00:00:00Z' }] } },
        ui: { ok: true, data: { repo: 'ui', main: 'u0', count: 0, commits: [] } },
      },
    }
    const f = ciPage(parseBriefHash(ALL), { ok: true, data: ev }, undefined, { ok: true, data: reach }).flow
    expect(f.stops.map(s => s.value)).toEqual([null, '2', '2 of 2', '0 of 1'])
    expect(f.lines).toEqual([{ key: 'api@trade-prod', name: 'api', at: 'main → trade-prod', reading: '2 behind · 2h' }])
  })
})

// Got worse on a phone (task m_01M933ATJ3, 2026-12-05): test names were cut to "TestAssem…" at 390 px and a phone cannot
// hover for the title; they now wrap at their words, never letter by letter.
describe('breakable', () => {
  it('puts a zero-width break after each word of a test name, and nowhere else', () => {
    expect(breakable('TestAssembleLedgerLine')).toBe('Test\u200bAssemble\u200bLedger\u200bLine')
    expect(breakable('test-api/TestX_y')).toBe('test-\u200bapi/\u200bTest\u200bX_\u200by')
    expect(breakable('check')).toBe('check')
    expect(breakable('ABC')).toBe('ABC')
  })
})
