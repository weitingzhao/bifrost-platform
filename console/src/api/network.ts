import { serverFetch } from '@/api/serverContact'
import { readThroughEngine, responseThroughEngine } from '@/api/engineGroupRead'
import type {
  IbGatewayControlResponse,
  IbGatewaySelfHealResponse,
  IbGatewayStatusResponse,
  MarketDataStatusResponse,
} from './satelliteBusTypes'
import type { NetworkAnomaliesResponse, NetworkAuditResponse, NetworkClientsResponse, NetworkDevicesResponse, NetworkSlaResponse, NetworkStatusResponse } from './networkTypes'
import { authedFetch } from './client'

/** An infra read whose failure body the page shows: through the engine where it serves the read, else the platform route. */
const infraResponse = (read: string, path: string): Promise<Response> =>
  responseThroughEngine('infra', read, {}, () => serverFetch(path))

async function fetchNetworkJson<T>(read: string, path: string): Promise<T> {
  const r = await infraResponse(read, path)
  const body = (await r.json()) as T
  if (!r.ok) {
    return {
      ...(body as object),
      error: (body as { error?: string }).error ?? `HTTP ${r.status}`,
    } as T
  }
  return body
}

export async function fetchNetworkStatus(): Promise<NetworkStatusResponse> {
  const r = await infraResponse('network.status', '/api/v1/network/status')
  const body = (await r.json()) as NetworkStatusResponse
  if (!r.ok) {
    return {
      ...body,
      reachable: false,
      error: body.error ?? `HTTP ${r.status}`,
    }
  }
  return body
}

export async function fetchNetworkAudit(): Promise<NetworkAuditResponse> {
  const r = await infraResponse('network.audit', '/api/v1/network/audit')
  const body = (await r.json()) as NetworkAuditResponse
  if (!r.ok) {
    return {
      ...body,
      error: body.error ?? `HTTP ${r.status}`,
    }
  }
  return body
}

export async function fetchNetworkDevices(): Promise<NetworkDevicesResponse> {
  return fetchNetworkJson('network.devices', '/api/v1/network/devices')
}

export async function fetchNetworkClients(): Promise<NetworkClientsResponse> {
  return fetchNetworkJson('network.clients', '/api/v1/network/clients')
}

export async function fetchNetworkAnomalies(): Promise<NetworkAnomaliesResponse> {
  return fetchNetworkJson('network.anomalies', '/api/v1/network/anomalies')
}

export async function fetchNetworkSla(): Promise<NetworkSlaResponse> {
  return fetchNetworkJson('network.sla', '/api/v1/network/sla')
}

export async function fetchIbGatewayStatus(): Promise<IbGatewayStatusResponse> {
  const r = await infraResponse('ib-gateway.status', '/api/v1/plugins/ib-gateway/status')
  const body = (await r.json()) as IbGatewayStatusResponse
  if (!r.ok) {
    return {
      ...body,
      reachable: false,
      error: body.error ?? `HTTP ${r.status}`,
    }
  }
  return body
}

export async function fetchMarketDataStatus(): Promise<MarketDataStatusResponse> {
  const r = await serverFetch('/api/v1/plugins/market-data/status')
  const body = (await r.json()) as MarketDataStatusResponse
  if (!r.ok) {
    return {
      ...body,
      reachable: false,
      error: body.error ?? `HTTP ${r.status}`,
    }
  }
  return body
}

export async function fetchFlexQueryStatus(): Promise<MarketDataStatusResponse> {
  const r = await serverFetch('/api/v1/plugins/flex-query/status')
  const body = (await r.json()) as MarketDataStatusResponse
  if (!r.ok) {
    return {
      ...body,
      reachable: false,
      error: body.error ?? `HTTP ${r.status}`,
    }
  }
  return body
}

export async function fetchIbGatewaySelfHeal(): Promise<IbGatewaySelfHealResponse> {
  // Through the engine where it serves infra/ib-gateway.self-heal: it keeps no failure body there, so a failed read
  // fails with the engine's reason. The platform directly where no engine runs, its failure body shown as before.
  return readThroughEngine('infra', 'ib-gateway.self-heal', {}, async () => {
    const r = await serverFetch('/api/v1/plugins/ib-gateway/self-heal')
    const body = (await r.json()) as IbGatewaySelfHealResponse
    if (!r.ok) {
      return { ...body, error: body.error ?? `HTTP ${r.status}` }
    }
    return body
  })
}

export async function postIbGatewayControl(
  action: 'reconnect' | 'maintenance' | 'mode' | 'self-heal',
  body: { account_id?: string; enabled?: boolean; mode?: 'mock' | 'live' } = {},
): Promise<IbGatewayControlResponse> {
  const r = await authedFetch(`ib-gateway ${action}`, `/api/v1/plugins/ib-gateway/control/${action}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
  return r.json() as Promise<IbGatewayControlResponse>
}

