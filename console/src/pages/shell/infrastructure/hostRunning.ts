import type { LineageGraphCommit, LineageResponse } from '@/api/lineage'

/** The repository the operator plane on the Mac hosts is built from. */
export const HOST_REPO = 'bifrost-platform'

/**
 * What a host's runner is running, read against the default branch the lineage graph lists (newest first):
 * the commit, and how many commits main has on top of it. Nothing is counted here beyond the commit's place in
 * that list; a version outside the window or a graph that was not read says so instead of guessing.
 */
export type HostRunning =
  | { kind: 'found'; commit: LineageGraphCommit; behind: number; head: LineageGraphCommit; asOf: string }
  | { kind: 'older'; days: number; head: LineageGraphCommit | undefined; asOf: string }
  | { kind: 'unknown'; why: string }

export function hostRunning(version: string | undefined, lineage: LineageResponse | undefined, repo = HOST_REPO): HostRunning {
  const v = (version ?? '').trim().toLowerCase()
  if (!v) return { kind: 'unknown', why: 'the runner reports no version' }
  if (!/^[0-9a-f]{7,40}$/.test(v)) return { kind: 'unknown', why: `version ${v} is not a commit` }
  if (!lineage) return { kind: 'unknown', why: 'lineage not read' }
  const g = lineage.graph?.find(x => x.repo === repo)
  if (!g) return { kind: 'unknown', why: `lineage has no ${repo} graph` }
  const at = g.main.findIndex(c => c.sha.toLowerCase().startsWith(v))
  if (at < 0) return { kind: 'older', days: lineage.days, head: g.main[0], asOf: lineage.generated_at }
  return { kind: 'found', commit: g.main[at], behind: at, head: g.main[0], asOf: lineage.generated_at }
}
