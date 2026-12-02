import { expect, it } from 'vitest'
import type { ClusterWorkload } from '@/api/clusterTypes'
import { collectWorkloadsForStorageService, storageEvidenceOf } from '@/lib/cluster/storageServiceCatalog'

// 2026-12-01 Console audit item 7: storage services matched workloads by name prefixes written here (Redis only as a
// Deployment, MinIO in a namespace that does not exist); a workload now belongs to a service because a storage read
// names it.
const w = (namespace: string, name: string, kind = 'Pod') => ({ namespace, name, kind }) as ClusterWorkload
it('takes CNPG instances and Redis instances from the storage reads, any kind', () => {
  const ev = storageEvidenceOf(
    { instances: [{ pod_name: 'bifrost-postgres-1' }], summary: 'pg ok', minio: { detail: 'MinIO outside the cluster' } },
    { target_instances: [{ name: 'redis-live-stg' }], summary: 'redis ok' },
  )
  const byNs = new Map([
    ['data', [w('data', 'bifrost-postgres-1'), w('data', 'bifrost-postgres-9'), w('data', 'redis-live-stg-0'), w('data', 'redis-live-stg', 'StatefulSet'), w('data', 'redis-ib', 'Deployment')]],
    ['cnpg-system', [w('cnpg-system', 'cnpg-controller-manager', 'Deployment')]],
  ])
  expect(collectWorkloadsForStorageService(byNs, 'cnpg', ev).map(x => x.name).sort()).toEqual(['bifrost-postgres-1', 'cnpg-controller-manager'])
  expect(collectWorkloadsForStorageService(byNs, 'redis', ev).map(x => x.name).sort()).toEqual(['redis-live-stg', 'redis-live-stg-0'])
  expect(ev.summaries.minio).toBe('MinIO outside the cluster')
  expect(collectWorkloadsForStorageService(byNs, 'redis', storageEvidenceOf(undefined, undefined))).toEqual([])
})
