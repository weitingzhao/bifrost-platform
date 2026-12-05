import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { dayBefore, daysOf, failuresOn, linesOf, oneLine, valueText, type DaySeries } from '../ciDailyModel'

// The Owner's daily "how did CI do yesterday" (Console line 2026-12-03, ISSUE-19): one closed day beside the day
// before and two weeks, every value the readout's day series; shapes copied from PROD's series=day answer that day.
const w = (day: string) => ({ from: `${day}T06:00:00Z`, to: `${day}T06:00:00Z`, days: 1, zone: 'America/Chicago' })
const S: DaySeries = { definition_version: '1', readings: [
  { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, value: 0.943, unit: 'ratio', status: 'ok', window: w('2026-12-01') },
  { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, value: 0.909, unit: 'ratio', status: 'ok', window: w('2026-12-02') },
  { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-frontend' }, value: 1, unit: 'ratio', status: 'ok', window: w('2026-12-02') },
  { name: 'ci_run_p50_seconds', labels: { pipeline: 'bifrost-ci-platform' }, value: 299.5, unit: 'seconds', status: 'ok', window: w('2026-12-02') },
  { name: 'ci_failures', labels: {}, value: 0, unit: 'count', status: 'ok', window: w('2026-11-30') },
  { name: 'ci_failures', labels: { failed_task: 'test-api', pipeline: 'bifrost-ci-platform' }, value: 11, unit: 'count', status: 'ok', window: w('2026-12-01') },
  { name: 'ci_failures', labels: { failed_task: 'test-api', pipeline: 'bifrost-ci-platform' }, value: 20, unit: 'count', status: 'ok', window: w('2026-12-02') },
  { name: 'ci_failures', labels: { failed_task: 'test-console', pipeline: 'bifrost-ci-platform' }, value: 52, unit: 'count', status: 'ok', window: w('2026-12-02') },
  { name: 'land_outcomes', labels: { outcome: 'landed' }, value: 350, unit: 'count', status: 'ok', window: w('2026-12-02') },
  { name: 'land_run_p50_seconds', labels: { repo: 'bifrost-platform' }, value: 3595.5, unit: 'seconds', status: 'ok', window: w('2026-12-02') },
  { name: 'main_to_prod_p50_seconds', value: null, unit: 'seconds', status: 'too_few', window: w('2026-11-30') },
  { name: 'main_to_prod_p50_seconds', value: 983.094, unit: 'seconds', status: 'ok', window: w('2026-12-02') },
  { name: 'prod_deploys', labels: { 'bifrost-platform': '39' }, value: 39, unit: 'count', status: 'ok', window: w('2026-12-02') },
  { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-cache-ab' }, value: null, unit: 'ratio', status: 'too_few', window: w('2026-12-01') },
  { name: 'ci_run_p50_seconds', labels: { pipeline: 'bifrost-ci-cache-ab' }, value: null, unit: 'seconds', status: 'too_few', window: w('2026-12-02') },
] }

describe('ciDailyModel', () => {
  const days = daysOf(S)
  it('reads days from each reading window in Chicago, oldest first', () => {
    expect(days).toEqual(['2026-11-30', '2026-12-01', '2026-12-02'])
  })
  it('keeps a missing day as a gap and reads the day before from the series', () => {
    const l = linesOf(S, 'ci_success_ratio', days).find(x => x.labels.pipeline === 'bifrost-ci-platform')!
    expect(l.points.map(p => p.value)).toEqual([null, 0.943, 0.909])
    expect(dayBefore(l, '2026-12-02')?.value).toBe(0.943)
    expect(oneLine(S, 'main_to_prod_p50_seconds', days).points[0].status).toBe('too_few')
  })
  it('lists the day failures most first, beside the day before, without an empty day as a task', () => {
    expect(failuresOn(S, days, '2026-12-02')).toEqual([
      { task: 'test-console', pipeline: 'bifrost-ci-platform', value: 52, before: null },
      { task: 'test-api', pipeline: 'bifrost-ci-platform', value: 20, before: 11 },
    ])
  })
  it('says too few rather than a number, and keeps seconds legible', () => {
    expect(valueText(null, 'seconds', 'too_few')).toBe('too few')
    expect(valueText(299.5, 'seconds')).toBe('5m 00s')
    expect(valueText(3595.5, 'seconds')).toBe('59m 56s')
    expect(valueText(7260, 'seconds')).toBe('2h 01m')
    expect(valueText(0.909, 'ratio')).toBe('90.9%')
  })
})

// 2026-12-05, 10-cockpit/I92 (ZONE-2): the readout goes through the engine (bus · evaluation), which passes the platform
// answer stubbed by `platform` through; `platform` sees the platform route behind each engine read.
vi.mock('@/api/serverContact', async original => {
  const { engineFromPlatform } = await import('@/test/engineAnswers')
  return { ...await original<object>(), serverFetch: engineFromPlatform(async () => new Response(JSON.stringify(S), { status: 200, headers: { 'content-type': 'application/json' } })) }
})

describe('CiDaily', () => {
  afterEach(() => vi.clearAllMocks())
  it('opens on the last closed day and steps back a day', async () => {
    const { setEngineLiveSnapshot } = await import('@/api/engineGroupRead')
    const { ENGINE_FOR_TESTS } = await import('@/test/engineAnswers')
    setEngineLiveSnapshot(ENGINE_FOR_TESTS)
    const { CiDaily } = await import('../CiDaily')
    render(<QueryClientProvider client={new QueryClient()}><CiDaily /></QueryClientProvider>)
    expect(await screen.findByRole('heading', { name: 'Wed, Dec 2' })).toBeTruthy()
    const table = screen.getByRole('list', { name: 'CI by pipeline, this day' })
    // The weakest pipeline of the day leads.
    expect(within(table).getAllByRole('listitem')[0].textContent).toContain('platform')
    expect(within(table).getAllByRole('listitem')[0].textContent).toContain('was 94.3%')
    expect(screen.getByText('test-console')).toBeTruthy()
    // STG 77dde52b4 review (2026-12-04): at 14 days cache-ab and cache-trim showed rows of — only; a pipeline with no
    // value on any day is not listed. Control: frontend has a value on one day and stays.
    expect(within(table).queryByText('cache-ab')).toBeNull()
    expect(within(table).getByText('frontend')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Day before' }))
    expect(screen.getByRole('heading', { name: 'Tue, Dec 1' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Day after' }).hasAttribute('disabled')).toBe(false)
  })
})
