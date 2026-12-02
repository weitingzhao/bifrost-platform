import { serverFetch } from '@/api/serverContact'
import { readThroughEngine } from '@/api/engineGroupRead'
import type { AuditResponse } from './auditTypes'
import type { AuthCapabilities } from './matrixTypes'
import type { ClusterEventsResponse, ClusterGovernanceResponse, ClusterMetricsResponse, ClusterNamespacesResponse, ClusterNodesResponse, ClusterObservabilityResponse, ClusterPlacementResponse, ClusterPostgresStatusResponse, ClusterRedisStatusResponse, ClusterServiceReadinessResponse, ClusterSummary, ClusterWorkloadsResponse, DataCloneSchedule, DataFreshnessResponse, NodePowerResponse } from './clusterTypes'
import { operatorToken } from './client'

/** A cluster read: through the engine (group infra) where it serves the read, else the platform route directly. */
function clusterRead<T>(read: string, label: string, path: string, params: Record<string, string | undefined> = {}): Promise<T> {
  return readThroughEngine<T>('infra', read, params, async () => {
    const r = await serverFetch(path)
    if (!r.ok) throw new Error(`${label}: HTTP ${r.status}`)
    return r.json() as Promise<T>
  })
}

export const fetchCluster = (): Promise<ClusterSummary> =>
  clusterRead('cluster', 'cluster', '/api/v1/cluster')

export const fetchClusterNodes = (): Promise<ClusterNodesResponse> =>
  clusterRead('cluster.nodes', 'cluster nodes', '/api/v1/cluster/nodes')

export const fetchClusterGovernance = (): Promise<ClusterGovernanceResponse> =>
  clusterRead('cluster.governance', 'cluster governance', '/api/v1/cluster/governance')

export const fetchClusterServiceReadiness = (): Promise<ClusterServiceReadinessResponse> =>
  clusterRead('cluster.service-readiness', 'cluster service-readiness', '/api/v1/cluster/service-readiness')

export const fetchClusterPostgresStatus = (): Promise<ClusterPostgresStatusResponse> =>
  clusterRead('cluster.postgres', 'cluster postgres', '/api/v1/cluster/postgres')

export const fetchDataFreshness = (): Promise<DataFreshnessResponse> =>
  clusterRead('cluster.data-freshness', 'cluster data-freshness', '/api/v1/cluster/data-freshness')

export const fetchDataCloneSchedule = (): Promise<DataCloneSchedule> =>
  clusterRead('cluster.data-clone-schedule', 'data-clone schedule', '/api/v1/cluster/data-clone/schedule')

export const fetchClusterRedisStatus = (): Promise<ClusterRedisStatusResponse> =>
  clusterRead('cluster.redis', 'cluster redis', '/api/v1/cluster/redis')

export const fetchNodePower = (nodeName: string): Promise<NodePowerResponse> =>
  clusterRead('cluster.node-power', 'node power', `/api/v1/cluster/nodes/${encodeURIComponent(nodeName)}/power`, { node: nodeName })

export const fetchClusterPlacement = (): Promise<ClusterPlacementResponse> =>
  clusterRead('cluster.placement', 'cluster placement', '/api/v1/cluster/placement')

export const fetchClusterMetrics = (limit = 8): Promise<ClusterMetricsResponse> =>
  clusterRead('cluster.metrics', 'cluster metrics', `/api/v1/cluster/metrics?limit=${limit}`, { limit: String(limit) })

export const fetchClusterObservability = (): Promise<ClusterObservabilityResponse> =>
  clusterRead('cluster.observability', 'cluster observability', '/api/v1/cluster/observability')

export function fetchClusterNamespaces(
  watch?: 'bifrost' | '',
): Promise<ClusterNamespacesResponse> {
  const qs = watch === 'bifrost' ? '?watch=bifrost' : ''
  return clusterRead('cluster.namespaces', 'cluster namespaces', `/api/v1/cluster/namespaces${qs}`, { watch: watch === 'bifrost' ? 'bifrost' : undefined })
}

export const fetchClusterWorkloads = (ns: string): Promise<ClusterWorkloadsResponse> =>
  clusterRead('cluster.workloads', 'cluster workloads', `/api/v1/cluster/workloads?ns=${encodeURIComponent(ns)}`, { ns })

export function fetchClusterEvents(
  ns?: string,
  limit = 50,
): Promise<ClusterEventsResponse> {
  const params = new URLSearchParams()
  if (ns) params.set('ns', ns)
  params.set('limit', String(limit))
  return clusterRead('cluster.events', 'cluster events', `/api/v1/cluster/events?${params}`, { ns: ns || undefined, limit: String(limit) })
}

export async function fetchAuthCapabilities(token = operatorToken(), signal?: AbortSignal): Promise<AuthCapabilities> {
  const headers = new Headers()
  if (token !== '') headers.set('Authorization', `Bearer ${token}`)
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  let timer: ReturnType<typeof setTimeout> | undefined
  let rejectAbort!: (error: Error) => void
  const cancelled = new Promise<never>((_, reject) => { rejectAbort = reject })
  const onAbort = () => rejectAbort(new Error('auth capabilities read cancelled'))
  controller.signal.addEventListener('abort', onAbort, { once: true })
  if (controller.signal.aborted) onAbort()
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('auth capabilities read timed out'))
      controller.abort()
    }, 15_000)
  })
  try {
    // The deadline covers the body as well as the headers, even if the transport
    // does not settle its promise after cancellation.
    return await Promise.race([
      (async () => {
        const r = await serverFetch('/api/v1/auth/capabilities', { headers, signal: controller.signal })
        if (!r.ok) throw new Error(`auth capabilities: HTTP ${r.status}`)
        return await r.json() as AuthCapabilities
      })(),
      deadline,
      cancelled,
    ])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    controller.signal.removeEventListener('abort', onAbort)
  }
}

/** The audit list is the delivery group's read in the engine (not infra). */
export function fetchAudit(): Promise<AuditResponse> {
  return readThroughEngine<AuditResponse>('delivery', 'audit', {}, async () => {
    const r = await serverFetch('/api/v1/audit')
    if (!r.ok) throw new Error(`audit: HTTP ${r.status}`)
    return r.json() as Promise<AuditResponse>
  })
}
