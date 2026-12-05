import { serverFetch } from '@/api/serverContact'
import { readThroughEngine } from '@/api/engineGroupRead'
import type { AuditResponse } from './auditTypes'
import type { AuthCapabilities } from './matrixTypes'
import type { ClusterEventsResponse, ClusterGovernanceResponse, ClusterMetricsResponse, ClusterNamespacesResponse, ClusterNodesResponse, ClusterObservabilityResponse, ClusterPlacementResponse, ClusterPostgresStatusResponse, ClusterRedisStatusResponse, ClusterServiceReadinessResponse, ClusterSummary, ClusterWorkloadsResponse, DataCloneSchedule, DataFreshnessResponse, NodePowerResponse } from './clusterTypes'
import { operatorToken } from './client'

/** A cluster read through the engine (group infra). */
function clusterRead<T>(read: string, params: Record<string, string | undefined> = {}): Promise<T> {
  return readThroughEngine<T>('infra', read, params)
}

export const fetchCluster = (): Promise<ClusterSummary> =>
  clusterRead('cluster')

export const fetchClusterNodes = (): Promise<ClusterNodesResponse> =>
  clusterRead('cluster.nodes')

export const fetchClusterGovernance = (): Promise<ClusterGovernanceResponse> =>
  clusterRead('cluster.governance')

export const fetchClusterServiceReadiness = (): Promise<ClusterServiceReadinessResponse> =>
  clusterRead('cluster.service-readiness')

export const fetchClusterPostgresStatus = (): Promise<ClusterPostgresStatusResponse> =>
  clusterRead('cluster.postgres')

export const fetchDataFreshness = (): Promise<DataFreshnessResponse> =>
  clusterRead('cluster.data-freshness')

export const fetchDataCloneSchedule = (): Promise<DataCloneSchedule> =>
  clusterRead('cluster.data-clone-schedule')

export const fetchClusterRedisStatus = (): Promise<ClusterRedisStatusResponse> =>
  clusterRead('cluster.redis')

export const fetchNodePower = (nodeName: string): Promise<NodePowerResponse> =>
  clusterRead('cluster.node-power', { node: nodeName })

export const fetchClusterPlacement = (): Promise<ClusterPlacementResponse> =>
  clusterRead('cluster.placement')

export const fetchClusterMetrics = (limit = 8): Promise<ClusterMetricsResponse> =>
  clusterRead('cluster.metrics', { limit: String(limit) })

export const fetchClusterObservability = (): Promise<ClusterObservabilityResponse> =>
  clusterRead('cluster.observability')

export function fetchClusterNamespaces(
  watch?: 'bifrost' | '',
): Promise<ClusterNamespacesResponse> {
  return clusterRead('cluster.namespaces', { watch: watch === 'bifrost' ? 'bifrost' : undefined })
}

export const fetchClusterWorkloads = (ns: string): Promise<ClusterWorkloadsResponse> =>
  clusterRead('cluster.workloads', { ns })

export function fetchClusterEvents(
  ns?: string,
  limit = 50,
): Promise<ClusterEventsResponse> {
  return clusterRead('cluster.events', { ns: ns || undefined, limit: String(limit) })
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
  return readThroughEngine<AuditResponse>('delivery', 'audit', {})
}
