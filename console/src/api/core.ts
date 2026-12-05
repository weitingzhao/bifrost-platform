import { readThroughEngine } from '@/api/engineGroupRead'
import type { AllMatricesResponse, MatrixResponse, SelfHealthResponse, TopologyResponse } from './matrixTypes'
import type { AllSatelliteBusDeepResponse, SatelliteBusDeepResponse } from './satelliteBusTypes'
import type { OpsContextResponse } from './opsContextTypes'

export function fetchMatrix(env?: string): Promise<MatrixResponse | AllMatricesResponse> {
  return readThroughEngine('infra', 'matrix', { env: env || undefined })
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
  return readThroughEngine('infra', 'satellite.bus-deep', { env: env || undefined })
}

/** The topology, its node and edge detail written by the UI engine when it serves infra/topology. */
export function fetchTopology(env: string): Promise<TopologyResponse> {
  return readThroughEngine('infra', 'topology', { env })
}

export function fetchContext(): Promise<OpsContextResponse> {
  return readThroughEngine('infra', 'context', {})
}

export function fetchSelfHealth(): Promise<SelfHealthResponse> {
  return readThroughEngine('infra', 'self-health', {})
}
