import type { ClusterWorkload } from '@/api/clusterTypes'
import {
  computeNamespaceReadyStats,
  computeReadyTones,
  type NamespaceReadyStats,
  type ReadyTone,
} from '@/lib/cluster/workloadReadyStats'

export type StorageServiceId = 'cnpg' | 'redis' | 'minio'

/** CloudNativePG's own operator Deployment name (the upstream chart's). */
const CNPG_OPERATOR_DEPLOYMENT = 'cnpg-controller-manager'

/**
 * What the platform's storage reads say (GET /cluster/postgres, /cluster/redis): which pods are CNPG instances, which
 * Redis instances exist, and each service's own summary. A workload belongs to a service only because a read names it.
 */
export type StorageEvidence = {
  pgPods: ReadonlySet<string>
  redisNames: readonly string[]
  summaries: Partial<Record<StorageServiceId, string>>
}
export const NO_STORAGE_EVIDENCE: StorageEvidence = { pgPods: new Set(), redisNames: [], summaries: {} }

export type StorageServiceDef = {
  id: StorageServiceId
  label: string
  role: string
  description: string
  sourceNamespaces: string[]
  matchWorkload: (workload: ClusterWorkload, ev: StorageEvidence) => boolean
}

const ownedBy = (name: string, base: string) => name === base || name.startsWith(`${base}-`)

export const STORAGE_SERVICES: StorageServiceDef[] = [
  {
    id: 'cnpg',
    label: 'CNPG (SQL)',
    role: 'SQL',
    description: 'The CloudNativePG operator and the instances the Postgres read names',
    sourceNamespaces: [],
    matchWorkload: (workload, ev) =>
      ownedBy(workload.name, CNPG_OPERATOR_DEPLOYMENT) || (workload.kind === 'Pod' && ev.pgPods.has(workload.name)),
  },
  {
    id: 'redis',
    label: 'Redis (Cache & Queue)',
    role: 'Cache & queue',
    description: 'The Redis instances the Redis read names',
    sourceNamespaces: [],
    matchWorkload: (workload, ev) => ev.redisNames.some(n => ownedBy(workload.name, n)),
  },
  {
    id: 'minio',
    label: 'MinIO (Object Store)',
    role: 'Object store',
    description: 'Object storage the backup reads name',
    sourceNamespaces: [],
    matchWorkload: workload => ownedBy(workload.name, 'minio'),
  },
]

export const DEFAULT_STORAGE_SERVICE: StorageServiceId = 'cnpg'

export function getStorageService(id: StorageServiceId): StorageServiceDef {
  const service = STORAGE_SERVICES.find(entry => entry.id === id)
  if (service == null) throw new Error(`Unknown storage service: ${id}`)
  return service
}

export function collectWorkloadsForStorageService(
  workloadsByNamespace: Map<string, ClusterWorkload[]>,
  serviceId: StorageServiceId,
  ev: StorageEvidence,
): ClusterWorkload[] {
  const service = getStorageService(serviceId)
  const result: ClusterWorkload[] = []
  for (const workloads of workloadsByNamespace.values()) {
    for (const workload of workloads) if (service.matchWorkload(workload, ev)) result.push(workload)
  }
  return result
}

/** The namespaces a service's workloads are in, as found. */
export const namespacesOf = (workloads: readonly ClusterWorkload[]): string[] => [...new Set(workloads.map(w => w.namespace))].sort()

export type StorageServiceChipStats = {
  podCount: number
  failingPods: number
  readyStats: NamespaceReadyStats
  readyTones: { deployment: ReadyTone; standalone: ReadyTone }
}

export function computeStorageServiceChipStats(
  workloads: ClusterWorkload[],
): StorageServiceChipStats {
  const pods = workloads.filter(workload => workload.kind === 'Pod')
  const readyStats = computeNamespaceReadyStats(workloads)
  return {
    podCount: pods.length,
    failingPods: pods.filter(pod => pod.reachability === 'fail' || pod.status === 'Failed').length,
    readyStats,
    readyTones: computeReadyTones(workloads, readyStats),
  }
}

export type CnpgServiceView = {
  operator: { deployment: ClusterWorkload; pods: ClusterWorkload[] } | null
  instances: ClusterWorkload[]
}

export function buildCnpgServiceView(workloads: ClusterWorkload[], ev: StorageEvidence): CnpgServiceView {
  const deployments = workloads.filter(workload => workload.kind === 'Deployment')
  const pods = workloads.filter(workload => workload.kind === 'Pod')
  const operatorDeployment = deployments.find(deployment => deployment.name === CNPG_OPERATOR_DEPLOYMENT)

  const operatorPods = operatorDeployment
    ? pods.filter(pod => pod.name.startsWith(`${CNPG_OPERATOR_DEPLOYMENT}-`))
    : []

  const instances = pods
    .filter(pod => ev.pgPods.has(pod.name))
    .sort((a, b) => a.name.localeCompare(b.name))

  return {
    operator: operatorDeployment
      ? { deployment: operatorDeployment, pods: operatorPods }
      : null,
    instances,
  }
}

export function storageServiceChipTitle(service: StorageServiceDef, stats: StorageServiceChipStats, ev: StorageEvidence, namespaces: readonly string[]): string {
  const parts = [service.label, `${stats.podCount} pods`]
  if (stats.failingPods > 0) parts.push(`${stats.failingPods} failing`)
  if (namespaces.length > 0) parts.push(`K8s: ${namespaces.join(', ')}`)
  if (ev.summaries[service.id]) parts.push(ev.summaries[service.id]!)
  return parts.join(' · ')
}

/** Aggregate deployment readiness across all storage services (for Storage tab segment badge). */
export function aggregateStorageCategoryDeployStats(
  workloadsByNamespace: Map<string, ClusterWorkload[]>,
  loadingNamespaces: Set<string>,
  ev: StorageEvidence,
): { ok: number; failed: number; loading: boolean } {
  let ok = 0
  let failed = 0
  const loading = loadingNamespaces.size > 0

  for (const service of STORAGE_SERVICES) {
    const workloads = collectWorkloadsForStorageService(workloadsByNamespace, service.id, ev)
    const stats = computeNamespaceReadyStats(workloads)
    ok += stats.deploymentOk
    failed += stats.deploymentFailed
  }

  return { ok, failed, loading }
}

/** The evidence from the two storage reads; either unread contributes nothing. */
export function storageEvidenceOf(
  pg: { instances?: { pod_name: string }[]; summary?: string; minio?: { detail?: string } } | undefined,
  redis: { target_instances?: { name: string }[]; summary?: string } | undefined,
): StorageEvidence {
  return {
    pgPods: new Set((pg?.instances ?? []).map(i => i.pod_name)),
    redisNames: (redis?.target_instances ?? []).map(t => t.name),
    summaries: { cnpg: pg?.summary, redis: redis?.summary, minio: pg?.minio?.detail },
  }
}
