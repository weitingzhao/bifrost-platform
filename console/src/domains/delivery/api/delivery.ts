import { serverFetch } from '@/api/serverContact'
import { readThroughEngine } from '@/api/engineGroupRead'

import type { CompareResponse, DeliveryPipelineRunsResponse, DeliveryPipelinesResponse, DeliveryRunLogsResponse, ReleaseWindowResponse, SupplyChainResponse } from './deliveryTypes'
import { authedFetch } from '@/api/client'

/** Needs a viewer token; the other delivery reads are anonymous. */
export async function fetchReleaseWindow(): Promise<ReleaseWindowResponse> {
  return readThroughEngine('delivery', 'release-window', {}, async () => {
    const r = await authedFetch('release window', '/api/v1/delivery/release-window')
    return r.json() as Promise<ReleaseWindowResponse>
  })
}

export async function fetchDeliveryPipelines(): Promise<DeliveryPipelinesResponse> {
  return readThroughEngine('delivery', 'pipelines', {}, async () => {
    const r = await serverFetch('/api/v1/delivery/pipelines')
    if (!r.ok) throw new Error(`delivery pipelines: HTTP ${r.status}`)
    return r.json() as Promise<DeliveryPipelinesResponse>
  })
}

export async function fetchPipelineRuns(name: string, options?: { signal?: AbortSignal }): Promise<DeliveryPipelineRunsResponse> {
  const r = await serverFetch(`/api/v1/delivery/pipelines/${encodeURIComponent(name)}/runs`, options?.signal ? { signal: options.signal } : undefined)
  if (!r.ok) throw new Error(`pipeline runs: HTTP ${r.status}`)
  return r.json() as Promise<DeliveryPipelineRunsResponse>
}

export async function fetchSupplyChain(): Promise<SupplyChainResponse> {
  return readThroughEngine('delivery', 'supply-chain', {}, async () => {
    const r = await serverFetch('/api/v1/delivery/supply-chain')
    if (!r.ok) throw new Error(`supply chain: HTTP ${r.status}`)
    return r.json() as Promise<SupplyChainResponse>
  })
}

/** Read-only Gitea compare — fail-soft callers treat errors as empty paths. */
export async function fetchCompare(
  repo: string,
  from: string,
  to: string,
): Promise<CompareResponse> {
  return readThroughEngine('delivery', 'compare', { repo, from, to }, async () => {
    const params = new URLSearchParams({ repo, from, to })
    const r = await serverFetch(`/api/v1/delivery/compare?${params}`)
    if (!r.ok) throw new Error(`compare: HTTP ${r.status}`)
    return r.json() as Promise<CompareResponse>
  })
}

export async function fetchPipelineRunLogs(
  runId: string,
  namespace?: string,
): Promise<DeliveryRunLogsResponse> {
  const qs = namespace != null && namespace !== '' ? `?ns=${encodeURIComponent(namespace)}` : ''
  const r = await serverFetch(`/api/v1/delivery/runs/${encodeURIComponent(runId)}/logs${qs}`)
  if (!r.ok) throw new Error(`pipeline logs: HTTP ${r.status}`)
  return r.json() as Promise<DeliveryRunLogsResponse>
}

