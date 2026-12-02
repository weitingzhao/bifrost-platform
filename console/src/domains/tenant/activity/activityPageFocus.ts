import { envOfNamespace } from '@/api/environmentRegistry'
export type SatelliteBusTradeEnvFocus = 'dev' | 'stg' | 'prod'

/** The environment whose application runs in this namespace, as the platform's registry says. */
export function tradeEnvFromNamespace(namespace: string | undefined): SatelliteBusTradeEnvFocus | null {
  const env = envOfNamespace(namespace)
  return env === 'dev' || env === 'stg' || env === 'prod' ? env : null
}

/** Map K8s workload name → Runtime Consumers row id. */
export function workloadToRuntimeConsumerId(workload: string | undefined): string | null {
  if (workload == null || workload === '') return null
  if (workload === 'account-sync') return 'account-sync'
  if (workload === 'daemon') return 'trading_engine'
  return workload
}

