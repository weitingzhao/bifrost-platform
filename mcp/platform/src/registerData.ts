import { z } from 'zod'
import { jsonResult, platformGet, platformPost } from './platformClient.js'
import type { Reg } from './toolRegistry.js'

/** Cluster and data reads: summary, nodes, freshness, market data, Postgres backups and data clones. Registered by index.ts on the full server and the focus slices. */
export function registerDataTools(reg: Reg): void {
  reg('get_cluster_summary', 'Cluster summary probe', {}, async () =>
    jsonResult(await platformGet('/api/v1/cluster/')),
    { level: 'read', method: 'GET', route: '/api/v1/cluster/', role: 'viewer', phase: 'P0' },
  )

  reg('get_cluster_nodes', 'Kubernetes node list', {}, async () =>
    jsonResult(await platformGet('/api/v1/cluster/nodes')),
    { level: 'read', method: 'GET', route: '/api/v1/cluster/nodes', role: 'viewer', phase: 'P0' },
  )

  reg(
    'get_data_freshness',
    'CNPG logical DB activity freshness (dev/stg vs prod)',
    {},
    async () => jsonResult(await platformGet('/api/v1/cluster/data-freshness')),
    { level: 'read', method: 'GET', route: '/api/v1/cluster/data-freshness', role: 'viewer', phase: 'Data' },
  )

  reg(
    'market_data_doctor',
    'Market Data Plugin doctor: what the last session should hold vs what it does (snapshot/OI/bars/ratios), staleness, failed jobs, workers, vendor — each finding carries a prescription',
    { probes: z.boolean().optional() },
    async ({ probes }) =>
      jsonResult(
        await platformGet(`/api/v1/plugins/market-data/api/market/doctor${probes === false ? '?probes=false' : ''}`),
      ),
    { level: 'read', method: 'GET', route: '/api/v1/plugins/market-data/api/market/doctor', role: 'viewer', phase: 'Data' },
  )

  reg(
    'market_data_heal',
    'Execute the Market Data doctor prescriptions (enqueue-slot / retry-jobs). dry_run=true previews; finding_ids restricts to chosen findings (operator)',
    { dry_run: z.boolean().optional(), finding_ids: z.array(z.string()).optional() },
    async ({ dry_run, finding_ids }) =>
      jsonResult(
        await platformPost('/api/v1/plugins/market-data/api/market/doctor/heal', {
          dry_run: dry_run ?? false,
          ...(finding_ids != null && finding_ids.length > 0 ? { finding_ids } : {}),
        }),
      ),
    { level: 'routine', method: 'POST', route: '/api/v1/plugins/market-data/api/market/doctor/heal', role: 'operator', phase: 'Data' },
  )

  reg(
    'get_postgres_backup_status',
    'CNPG Backup CR freshness (completed < 48h)',
    {},
    async () => jsonResult(await platformGet('/api/v1/cluster/postgres/backup-status')),
    { level: 'read', method: 'GET', route: '/api/v1/cluster/postgres/backup-status', role: 'viewer', phase: 'Data' },
  )

  reg(
    'trigger_cnpg_backup',
    'Create on-demand CNPG Backup CR (barmanObjectStore)',
    {},
    async () => jsonResult(await platformPost('/api/v1/cluster/postgres/backup', {})),
    { level: 'routine', method: 'POST', route: '/api/v1/cluster/postgres/backup', role: 'operator', phase: 'Data' },
  )

  reg(
    'repair_cnpg_wal_store',
    'Repair MinIO WAL object store, delete stuck Backup CRs, trigger on-demand backup',
    {},
    async () => jsonResult(await platformPost('/api/v1/cluster/postgres/wal-store/repair', {})),
    { level: 'routine', method: 'POST', route: '/api/v1/cluster/postgres/wal-store/repair', role: 'operator', phase: 'Data' },
  )

  reg(
    'trigger_data_clone',
    'Clone bifrost_prod → non-prod (admin; confirmation_token + confirm:true required). Default targets=["bifrost_dev"]; pass stg explicitly if needed.',
    {
      source: z.string().optional(),
      targets: z.array(z.string()).optional(),
      mode: z.enum(['full', 'selective']).optional(),
      tables: z.array(z.string()).optional(),
      confirmation_token: z.string(),
      confirm: z.literal(true),
    },
    async ({ source, targets, mode, tables, confirmation_token, confirm }) =>
      jsonResult(
        await platformPost('/api/v1/cluster/data-clone', {
          source: source ?? 'bifrost_prod',
          targets: targets ?? ['bifrost_dev'],
          mode: mode ?? 'full',
          tables,
          confirmation_token,
          confirm,
        }),
      ),
    { level: 'confirm', method: 'POST', route: '/api/v1/cluster/data-clone', role: 'admin', phase: 'Data' },
  )

  reg(
    'get_data_clone_status',
    'Poll data-clone job progress',
    { id: z.string() },
    async ({ id }) =>
      jsonResult(await platformGet(`/api/v1/cluster/data-clone/${encodeURIComponent(id)}`)),
    { level: 'read', method: 'GET', route: '/api/v1/cluster/data-clone/{id}', role: 'viewer', phase: 'Data' },
  )
}
