import { readThroughEngine } from '@/api/engineGroupRead'

import type { CompareResponse, DeliveryPipelineRunsResponse, DeliveryPipelinesResponse, DeliveryRunLogsResponse, ReleaseWindowResponse, SupplyChainResponse } from './deliveryTypes'

/** Needs a viewer token; the other delivery reads are anonymous. */
export async function fetchReleaseWindow(): Promise<ReleaseWindowResponse> {
  return readThroughEngine('delivery', 'release-window', {})
}

export async function fetchDeliveryPipelines(): Promise<DeliveryPipelinesResponse> {
  return readThroughEngine('delivery', 'pipelines', {})
}

export async function fetchPipelineRuns(name: string, options?: { signal?: AbortSignal }): Promise<DeliveryPipelineRunsResponse> {
  return readThroughEngine('delivery', 'pipeline-runs', { name }, options?.signal)
}

export async function fetchSupplyChain(): Promise<SupplyChainResponse> {
  return readThroughEngine('delivery', 'supply-chain', {})
}

/** Read-only Gitea compare — fail-soft callers treat errors as empty paths. */
export async function fetchCompare(
  repo: string,
  from: string,
  to: string,
): Promise<CompareResponse> {
  return readThroughEngine('delivery', 'compare', { repo, from, to })
}

export async function fetchPipelineRunLogs(
  runId: string,
  namespace?: string,
): Promise<DeliveryRunLogsResponse> {
  return readThroughEngine('delivery', 'run-logs', { id: runId, ns: namespace != null && namespace !== '' ? namespace : undefined })
}

