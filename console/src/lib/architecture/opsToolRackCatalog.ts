import { useQuery } from '@tanstack/react-query'
import { fetchClusterObservability } from '@/api/cluster'
import type { ClusterObservabilityResponse } from '@/api/clusterTypes'

/**
 * Ops Tool Rack — external UIs (Gitea / Grafana / Dagster), opened in a new tab, never embedded.
 * Their addresses come from GET /cluster/observability (grafana_url, gitea_url, dagster_url, from the cluster's
 * clusters.yaml); the console keeps none. A tool the platform gives no address for is shown without a link.
 */

export type OpsToolId = 'gitea' | 'grafana' | 'dagster'

export type OpsTool = { id: OpsToolId; label: string; purpose: string }

export const OPS_TOOLS: readonly OpsTool[] = [
  { id: 'gitea', label: 'Gitea', purpose: 'Internal Git mirrors, PRs, and GitOps source' },
  { id: 'grafana', label: 'Grafana', purpose: 'Metrics evidence and dashboards' },
  { id: 'dagster', label: 'Dagster', purpose: 'Batch data husbandry schedule and materializations' },
] as const

export type OpsToolUrls = Partial<Record<OpsToolId, string>>

/** The tool addresses the platform gives, without a trailing slash; a missing or empty one is left out. */
export function opsToolUrlsOf(obs: Pick<ClusterObservabilityResponse, 'grafana_url' | 'gitea_url' | 'dagster_url'> | null | undefined): OpsToolUrls {
  const out: OpsToolUrls = {}
  const put = (id: OpsToolId, v: string | undefined) => {
    const t = (v ?? '').trim().replace(/\/$/, '')
    if (t !== '') out[id] = t
  }
  put('grafana', obs?.grafana_url)
  put('gitea', obs?.gitea_url)
  put('dagster', obs?.dagster_url)
  return out
}

/** The live base when the platform gives one; undefined otherwise (an anchor without href is not a link). */
export function resolveOpsToolUrl(_id: OpsToolId, liveBase?: string | null): string | undefined {
  const live = (liveBase ?? '').trim()
  return live !== '' ? live.replace(/\/$/, '') : undefined
}

/** Dagster UI runs list (optional run id deep-link). */
export function dagsterRunsUrl(base: string | null | undefined, runId?: string | null): string | undefined {
  if (!base) return undefined
  const id = (runId ?? '').trim()
  return id !== '' ? `${base}/runs/${encodeURIComponent(id)}` : `${base}/runs`
}

/** Dagster UI automation / schedules overview. */
export const dagsterSchedulesUrl = (base: string | null | undefined): string | undefined => (base ? `${base}/automation` : undefined)

/** A file on main in Gitea, given the base the platform names; null without one. */
export const giteaFileUrl = (base: string | null | undefined, repo: string, path: string): string | undefined =>
  base ? `${base}/bifrost/${repo}/src/branch/main/${path}` : undefined

/** The tool addresses, read once and shared (five minutes); empty until read or where the platform gives none. */
export function useOpsToolUrls(enabled = true): OpsToolUrls {
  const q = useQuery({ queryKey: ['cluster', 'observability', 'tool-urls'], queryFn: fetchClusterObservability, enabled, staleTime: 300_000, retry: 1 })
  return opsToolUrlsOf(q.data)
}
