import { serverFetch } from '@/api/serverContact'
import { readThroughEngine } from '@/api/engineGroupRead'
import type { AllMatricesResponse, MatrixResponse, SelfHealthResponse, TopologyResponse } from './matrixTypes'
import type { AllSatelliteBusDeepResponse, SatelliteBusDeepResponse } from './satelliteBusTypes'
import type { OpsContextResponse } from './opsContextTypes'

export function fetchMatrix(env?: string): Promise<MatrixResponse | AllMatricesResponse> {
  return readThroughEngine('infra', 'matrix', { env: env || undefined }, async () => {
    const url = env ? `/api/v1/matrix?env=${encodeURIComponent(env)}` : '/api/v1/matrix'
    const r = await serverFetch(url)
    if (!r.ok) throw new Error(`matrix: HTTP ${r.status}`)
    return r.json() as Promise<MatrixResponse | AllMatricesResponse>
  })
}

export function isAllMatrices(
  data: MatrixResponse | AllMatricesResponse
): data is AllMatricesResponse {
  return 'matrices' in data
}

export function isAllSatelliteBusDeep(
  data: SatelliteBusDeepResponse | AllSatelliteBusDeepResponse
): data is AllSatelliteBusDeepResponse {
  return 'buses' in data
}

export function fetchSatelliteBusDeep(
  env?: string,
): Promise<SatelliteBusDeepResponse | AllSatelliteBusDeepResponse> {
  return readThroughEngine('infra', 'satellite.bus-deep', { env: env || undefined }, async () => {
    const url = env ? `/api/v1/satellite/bus-deep?env=${encodeURIComponent(env)}` : '/api/v1/satellite/bus-deep'
    const r = await serverFetch(url)
    if (!r.ok) throw new Error(`satellite bus deep: HTTP ${r.status}`)
    return r.json() as Promise<SatelliteBusDeepResponse | AllSatelliteBusDeepResponse>
  })
}

/** The topology, its node and edge detail written by the UI engine when it serves infra/topology. */
export function fetchTopology(env: string): Promise<TopologyResponse> {
  return readThroughEngine('infra', 'topology', { env }, async () => {
    const r = await serverFetch(`/api/v1/topology?env=${encodeURIComponent(env)}`)
    if (!r.ok) throw new Error(`topology: HTTP ${r.status}`)
    return r.json() as Promise<TopologyResponse>
  })
}

export function fetchContext(): Promise<OpsContextResponse> {
  return readThroughEngine('infra', 'context', {}, async () => {
    const r = await serverFetch('/api/v1/context')
    if (!r.ok) throw new Error(`context: HTTP ${r.status}`)
    return r.json() as Promise<OpsContextResponse>
  })
}

export function fetchSelfHealth(): Promise<SelfHealthResponse> {
  return readThroughEngine('infra', 'self-health', {}, async () => {
    const r = await serverFetch('/api/v1/self-health')
    if (!r.ok) throw new Error(`self-health: HTTP ${r.status}`)
    return r.json() as Promise<SelfHealthResponse>
  })
}
