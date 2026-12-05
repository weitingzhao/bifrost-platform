import { readThroughEngine, responseThroughEngine } from '@/api/engineGroupRead'
import type {
  IbGatewayControlResponse,
  IbGatewaySelfHealResponse,
  IbGatewayStatusResponse,
  MarketDataStatusResponse,
} from './satelliteBusTypes'
import type { NetworkAnomaliesResponse, NetworkAuditResponse, NetworkClientsResponse, NetworkDevicesResponse, NetworkSlaResponse, NetworkStatusResponse } from './networkTypes'
import { authedFetch } from './client'

/** A read whose failure body the page shows, through the engine (group infra or tenant). */
const infraResponse = (read: string): Promise<Response> => responseThroughEngine('infra', read, {})
const tenantResponse = (read: string): Promise<Response> => responseThroughEngine('tenant', read, {})

async function fetchNetworkJson<T>(read: string): Promise<T> {
  const r = await infraResponse(read)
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
  const r = await infraResponse('network.status')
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
  const r = await infraResponse('network.audit')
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
  return fetchNetworkJson('network.devices')
}

export async function fetchNetworkClients(): Promise<NetworkClientsResponse> {
  return fetchNetworkJson('network.clients')
}

export async function fetchNetworkAnomalies(): Promise<NetworkAnomaliesResponse> {
  return fetchNetworkJson('network.anomalies')
}

export async function fetchNetworkSla(): Promise<NetworkSlaResponse> {
  return fetchNetworkJson('network.sla')
}

export async function fetchIbGatewayStatus(): Promise<IbGatewayStatusResponse> {
  const r = await infraResponse('ib-gateway.status')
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
  const r = await tenantResponse('market.plugin-status')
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
  const r = await tenantResponse('flex.plugin-status')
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
  // The engine keeps no failure body for infra/ib-gateway.self-heal, so a failed read fails with the engine's reason.
  return readThroughEngine('infra', 'ib-gateway.self-heal', {})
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

