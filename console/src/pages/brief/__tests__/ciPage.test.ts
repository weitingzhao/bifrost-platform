import { describe, expect, it } from 'vitest'
import { briefHash, parseBriefHash } from '../briefSpec'
import { breakable, ciPage, isCiPage, reporterOf } from '../ciPage'
import { CI_LINE } from '../ciGlance'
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

  // Task m_01M979QGHS points 1–4 (12-06): Success is the pipeline the CI line set its target on with all pipelines
  // under it, Main → PROD joins with its target, Failed runs is every pipeline's total, Queue only with a value; Got
  // worse ranks steps by failed runs added with their tests under them.
  const targets = { ok: true as const, data: [
    { id: '3-4-verify-release-ci/S1', title: 's1', name: 'main_to_prod_p50_seconds', labels: {}, target: 1200, better: 'lower' as const },
    { id: '3-4-verify-release-ci/S2', title: 's2', name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, target: 0.95, better: 'higher' as const },
  ] }
  it('draws the four measures with their targets, and Queue only when it has a value', () => {
    const p = ciPage(parseBriefHash(ALL), { ok: true, data: ev }, undefined, undefined, targets)
    expect(p.tiles.map(t => t.key)).toEqual(['success', 'time', 'prod', 'failed', 'queue'])
    const [s, t, , f] = p.tiles
    expect(s).toMatchObject({ label: 'Success · platform', value: '93.4%', sub: 'all pipelines 93.9% (−3.1)', delta: { text: '−2.5 pts from 95.9% · target 95.0%', tone: 'worse' }, tone: 'bad', target: { missed: true } })
    expect(t).toMatchObject({ value: '4m 10s', delta: { text: '+59s from 3m 11s', tone: 'worse' }, sub: 'all pipelines, median · no target set' })
    expect(f).toMatchObject({ label: 'Failed runs', value: '204', sub: 'platform 123, was 40 · the others 81' })
    expect(p.verdict).toMatchObject({ tone: 'worse', strong: 'Platform success 93.4%, below its 95.0% target' })
    const quiet = ciPage(parseBriefHash(ALL), { ok: true, data: { ...ev, readings: ev.readings!.filter(x => x.name !== 'ci_queue_p50_seconds' || x.labels?.run_prefix !== 'all') } }, undefined, undefined, targets)
    expect(quiet.tiles.map(t => t.key)).toEqual(['success', 'time', 'prod', 'failed'])
  })

  it('puts a test under its step and ranks what rose by failed runs added', () => {
    const p = ciPage(parseBriefHash(ALL), { ok: true, data: ev }, undefined, undefined)
    const api = p.failures.groups[0].steps.find(s => s.name === 'test-api')
    expect(api).toMatchObject({ now: 28, before: 2, tests: [{ name: 'TestAssemblyOnlyShrinks', now: 26, before: 1 }] })
    expect(p.failures.groups[0].steps.map(s => s.name)).toContain('timed out')
    expect(p.worse.items.map(i => `${i.where}/${i.name}`)).toEqual(['infra/check', 'platform/test-console', 'platform · most: TestAssemblyOnlyShrinks +25/test-api'])
    expect(p.worse).toMatchObject({ nowLabel: 'this week', beforeLabel: 'week before' })
  })

  // Point 6: one day has no days to draw.
  it('leaves By day and the small lines out of a one-day window', () => {
    const p = ciPage(parseBriefHash(`${ALL}&days=1`), { ok: true, data: ev }, { ok: true, data: { window: ev.window, readings: [] } }, undefined)
    expect(p.sections).not.toContain('trend')
    expect(p.tiles.every(t => t.spark == null)).toBe(true)
    expect(p.worse).toMatchObject({ nowLabel: 'last day', beforeLabel: 'day before' })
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
    // Point 5: Trade PROD is the Owner's release; waiting on it is not stuck.
    expect(f.lines).toEqual([{ key: 'api@trade-prod', name: 'api', at: 'main → trade-prod', reading: '2 behind · 2h · waits on the Owner\'s release' }])
    expect(f.meta).toBe('nothing stuck · 1 waits on the Owner\'s Trade PROD release')
  })

  // Point 5: the ready stop reads the landing readings (I39), and the medians sit by STG and PROD.
  it('reads the ready queue and the medians between the stops', () => {
    const extra = [r('ready_queue_length', { repo: 'all' }, 2, 0, 'count'), r('ready_queue_oldest_seconds', { repo: 'all' }, 300, 0, 'seconds'), r('ready_to_main_p50_seconds', { repo: 'all' }, 241, 196, 'seconds'), r('main_to_stg_p50_seconds', {}, 348, 323, 'seconds'), r('main_to_prod_p50_seconds', {}, 906, 925, 'seconds'), r('stg_deploys', {}, 352, 179, 'count')]
    const f = ciPage(parseBriefHash(ALL), { ok: true, data: { ...ev, readings: [...ev.readings!, ...extra] } }, undefined, undefined).flow
    expect(f.stops[0]).toMatchObject({ value: '2', note: ' waiting to land · oldest 5m · ready → main 4m 1s median', tone: 'warn' })
    expect(f.stops.map(s => s.note).slice(2)).toEqual(['not read yet · main → STG 5m 48s median, 352 deploys', 'not read yet · main → PROD 15m 6s median'])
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

// Provenance: Owner 12-07 via the CI line (m_01M98KC597): the CI/CD page's head lacked the seat and agent rows, because
// the head only read line= and preset=ci addresses carry none.
describe('reporterOf', () => {
  it('names the CI line on the CI page, by preset or by blocks, whole or one section', () => {
    expect(CI_LINE).not.toBe('')
    expect(reporterOf(parseBriefHash('#brief?preset=ci'))).toBe(CI_LINE)
    expect(reporterOf(parseBriefHash('#brief?b=ci-highlights,ci-runs,ci-duration,ci-queue,ci-failures'))).toBe(CI_LINE)
    expect(reporterOf(parseBriefHash('#brief?preset=ci&part=failures'))).toBe(CI_LINE)
  })
  it('keeps the address line first, and none for a page of no line', () => {
    expect(reporterOf(parseBriefHash('#brief?preset=plan&line=8-5-ci-brief'))).toBe('8-5-ci-brief')
    expect(reporterOf(parseBriefHash('#brief?b=ci-runs'))).toBeNull()
  })
})
