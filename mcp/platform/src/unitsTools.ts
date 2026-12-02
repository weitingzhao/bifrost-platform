/**
 * The paths of the units routes the CI tools read (index.ts registers the
 * tools). Kept apart so the query strings are tested without a server.
 */
const q = (pairs: Array<[string, string | number | undefined]>): string => {
  const kept = pairs.filter(([, v]) => v !== undefined && v !== '')
  return kept.length === 0 ? '' : '?' + kept.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')
}

export const unitScopePath = (repo: string, commit: string, base?: string): string =>
  '/api/v1/units/scope' + q([['repo', repo], ['commit', commit], ['base', base]])

export const unitConfigPath = (repo: string, commit?: string): string =>
  '/api/v1/units/config' + q([['repo', repo], ['commit', commit]])

export const unitRunsPath = (repo: string, limit?: number): string =>
  '/api/v1/units/runs' + q([['repo', repo], ['limit', limit]])

export const FULL_CI_PATH = '/api/v1/units/full-ci'

export const CI_SCORECARD_PATH = '/api/v1/ci/scorecard'

export const GET_CI_SCORECARD_DESCRIPTION =
  'How each repository\'s CI measures against the CI standards over the last window_days (read-only; from the cluster\'s PipelineRuns and TaskRuns, kept briefly by the platform). Returns {generated_at, window_days, standards: [{id, label, pass_when}], repos: [{repo, pipeline, tier, overall, items: [{id, label, verdict, value, samples}]}], repos_from?, registry?, provider: {overall, items}}. tier is selective (some runs test only what changed), full (every run tests everything) or none (no run in the window). repos_from says where the scored repositories came from (the landing pipeline\'s table, or the built-in pair and why). registry compares that landing table with the map\'s repository registry (get_catalog_repositories): {measured, note?, ready_not_landing, landing_not_registered, landing_retired}; measured false with note when the registry could not be read; absent on a platform that does not read it. provider scores the cluster side the repositories share (cleanup, capacity).'

export const fullCICheckPath = (repo: string, green: string, red: string, run?: string): string =>
  '/api/v1/units/full-ci/check' + q([['repo', repo], ['green', green], ['red', red], ['run', run]])
