import { serverFetch } from '@/api/serverContact'
import { readThroughEngine } from '@/api/engineGroupRead'
import type { ClusterPostgresBackupStatusResponse } from './types'

export function fetchClusterPostgresBackupStatus(): Promise<ClusterPostgresBackupStatusResponse> {
  return readThroughEngine<ClusterPostgresBackupStatusResponse>('infra', 'cluster.postgres-backup', {}, async () => {
    const r = await serverFetch('/api/v1/cluster/postgres/backup-status')
    if (!r.ok) throw new Error(`cluster postgres backup-status: HTTP ${r.status}`)
    return r.json() as Promise<ClusterPostgresBackupStatusResponse>
  })
}
