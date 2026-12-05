import type { ReadEvidence } from '@bifrost/ui/city/observation'
import type { ClusterObservabilityResponse, TelemetryOverviewResponse } from '@/api/clusterTypes'
import type { SelfHealthResponse } from '@/api/matrixTypes'
import type { NetworkSlaResponse } from '@/api/networkTypes'
import type { IbGatewayStatusResponse, SatelliteBusDeepResponse } from '@/api/satelliteBusTypes'
import { signalQueryPath } from './signalSource'

type Get = (path: string) => Promise<unknown>
type Points = { points?: { labels?: Record<string, string>; value: number }[] }
/** Scrape targets Prometheus reports down (one series per scrape path, so a target can repeat), and how many it
 * scrapes: two named queries the UI engine holds (targets.down, targets.count), not the 5 MB target list. */
export const DOWN_TARGETS = signalQueryPath('targets.down')
export const ALL_TARGETS = signalQueryPath('targets.count')

export type ServicesRaw = {
  /** The trade environment this platform is viewed from (self-health viewer_env), which picks the Trade namespace. */
  env?: string
  selfHealth?: SelfHealthResponse
  telemetry?: TelemetryOverviewResponse
  bus?: SatelliteBusDeepResponse
  gateway?: IbGatewayStatusResponse
  network?: NetworkSlaResponse
  monitoring?: ClusterObservabilityResponse
  targets?: { down: { job: string; instance: string }[]; total: number }
}

/**
 * The services stage's reads: the platform's own routes, each read as answered. The Trade namespace follows the
 * viewer's environment (dev, stg or prod), the same seat the platform reports in self-health.
 */
export async function readServices(get: Get): Promise<{ raw: ServicesRaw; evidence: Record<string, ReadEvidence[]> }> {
  const evidence: Record<string, ReadEvidence[]> = {}
  async function read<T>(id: string, path: string): Promise<T | undefined> {
    const receivedAt = new Date().toISOString()
    try {
      const value = await get(path) as T & { generated_at?: string }
      evidence[id] = [{ source: path, outcome: 'read', receivedAt, evaluatedAt: value.generated_at, detail: 'Platform route, read as answered' }]
      return value
    } catch (e) {
      evidence[id] = [{ source: path, outcome: 'error', receivedAt, detail: String(e) }]
      return undefined
    }
  }
  const raw: ServicesRaw = {}
  raw.selfHealth = await read<SelfHealthResponse>('svc:self-health', '/api/v1/self-health')
  const v = (raw.selfHealth?.viewer_env ?? '').trim().toLowerCase()
  raw.env = v === 'prod' || v === 'stg' ? v : v ? 'dev' : undefined
  const [telemetry, bus, gateway, network, monitoring, down, total] = await Promise.all([
    raw.env ? read<TelemetryOverviewResponse>('svc:trade-api', `/api/v1/telemetry/overview?ns=bifrost-${raw.env}`) : undefined,
    raw.env ? read<SatelliteBusDeepResponse>('svc:trade-bus', `/api/v1/satellite/bus-deep?env=${raw.env}`) : undefined,
    read<IbGatewayStatusResponse>('svc:ib-gateway', '/api/v1/plugins/ib-gateway/status'),
    read<NetworkSlaResponse>('svc:network', '/api/v1/network/sla'),
    read<ClusterObservabilityResponse>('svc:monitoring', '/api/v1/cluster/observability'),
    read<Points>('svc:targets', DOWN_TARGETS),
    read<Points>('svc:targets-total', ALL_TARGETS),
  ])
  Object.assign(raw, { telemetry, bus, gateway, network, monitoring })
  const n = total?.points?.[0]?.value
  if (down && typeof n === 'number') raw.targets = { total: n, down: [...new Map((down.points ?? []).map(p => [`${p.labels?.job}|${p.labels?.instance}`, { job: p.labels?.job ?? 'unknown job', instance: p.labels?.instance ?? '' }])).values()] }
  evidence['svc:targets'] = [...(evidence['svc:targets'] ?? []), ...(evidence['svc:targets-total'] ?? [])]
  delete evidence['svc:targets-total']
  return { raw, evidence }
}
