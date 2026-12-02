import { expect, it } from 'vitest'
import { before, ciPipelines, shown, sumBy, unmeasured, type Readout } from '../releaseReportModel'

// ISSUE-113: CI and release numbers on one page, each the platform readout's; a missing value says why.
const r: Readout = { readings: [
  { name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, value: 0.957, unit: 'ratio', previous: 0.951 },
  { name: 'ci_run_p50_seconds', labels: { pipeline: 'bifrost-ci-platform' }, value: 200, unit: 'seconds' },
  { name: 'ci_failures', labels: { pipeline: 'bifrost-ci-platform', failed_task: 'test-api' }, value: 16, unit: 'count' },
  { name: 'ci_failures', labels: { pipeline: 'bifrost-ci-platform', failed_task: 'test-console' }, value: 8, unit: 'count' },
  { name: 'land_outcomes', labels: { outcome: 'landed' }, value: 451, unit: 'count' },
  { name: 'post_release_fixes', value: null, unit: 'count', status: 'unmeasured', note: 'no raw record yet; more' },
  { name: 'ci_run_p50_seconds', labels: { pipeline: 'bifrost-ci-cache-ab' }, value: null, unit: 'seconds', status: 'too_few' },
] }
it('formats by the readout unit and keeps its reasons for a missing value', () => {
  expect(shown(r.readings[0])).toBe('95.7%')
  expect(before(r.readings[0])).toBe('95.1%')
  expect(shown(r.readings[1])).toBe('3 min')
  expect(shown(r.readings[5])).toBe('not measured (no raw record yet)')
  expect(shown(r.readings[6])).toBe('too few samples')
})
it('groups CI by pipeline and lists what is not measured', () => {
  const ci = ciPipelines(r)
  expect(ci.map(p => p.pipeline)).toEqual(['bifrost-ci-cache-ab', 'bifrost-ci-platform'])
  expect(ci[1].failures).toEqual([['test-api', 16], ['test-console', 8]])
  expect(sumBy(r.readings.filter(x => x.name === 'land_outcomes'), 'outcome')).toEqual([['landed', 451]])
  expect(unmeasured(r).map(x => x.name)).toEqual(['post_release_fixes', 'ci_run_p50_seconds'])
})
