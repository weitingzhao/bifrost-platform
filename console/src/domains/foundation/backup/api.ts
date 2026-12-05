import { readThroughEngine } from '@/api/engineGroupRead'
import type { ClusterPostgresBackupStatusResponse } from './types'

export function fetchClusterPostgresBackupStatus(): Promise<ClusterPostgresBackupStatusResponse> {
  return readThroughEngine<ClusterPostgresBackupStatusResponse>('infra', 'cluster.postgres-backup', {})
}
