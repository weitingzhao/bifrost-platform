import { readThroughEngine } from '@/api/engineGroupRead'
import type { TelemetryAlertsResponse, TelemetryOverviewResponse, TelemetryTargetsResponse } from './clusterTypes'
import { authedFetch, parseError } from './client'

export type AttentionMuteApiResponse = {
  ok: boolean
  attention_id: string
  expires_at: string
  alertmanager: 'created' | 'skipped' | 'error' | string
  alertmanager_detail?: string
  silence_id?: string
  message: string
}

export async function postAttentionMute(body: {
  attention_id: string
  signal_label: string
  domain: string
  env: string
  alertname?: string
  matchers?: Record<string, string>
  duration_hours?: number
  comment?: string
}): Promise<AttentionMuteApiResponse> {
  const r = await authedFetch('attention mute', '/api/v1/telemetry/attention-mute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw await parseError('attention mute', r)
  return r.json() as Promise<AttentionMuteApiResponse>
}

/** The compute readings: the same route as the overview, group=compute. */
export function fetchComputeReadings(): Promise<TelemetryOverviewResponse> {
  return readThroughEngine('infra', 'telemetry.overview', { group: 'compute' })
}

export function fetchTelemetryOverview(ns?: string): Promise<TelemetryOverviewResponse> {
  return readThroughEngine('infra', 'telemetry.overview', { ns: ns != null && ns !== '' ? ns : undefined })
}

export function fetchTelemetryAlerts(): Promise<TelemetryAlertsResponse> {
  return readThroughEngine('infra', 'telemetry.alerts', {})
}

export type PromSamplePoint = {
  labels?: Record<string, string>
  value: number
  timestamp?: number
}

export type PromQLResponse = {
  query: string
  points: PromSamplePoint[]
  result_type?: string
}

/** The engine's named instant queries (infra telemetry.query): it keeps the PromQL; a page names one. pods.on.nodes
 *  takes the node names (lowercase letters, digits and hyphens, 20 at most) and matches them literally. */
export type NamedQuery = 'nodes.reboot' | 'nodes.reboot.since' | 'daemonsets.gaps' | 'pods.on.nodes'

export async function fetchNamedQuery(q: NamedQuery, nodes?: readonly string[]): Promise<PromQLResponse> {
  const body = await readThroughEngine<Partial<PromQLResponse>>('infra', 'telemetry.query', { q, nodes: nodes && nodes.length > 0 ? nodes.join(',') : undefined })
  return { query: body.query ?? q, points: Array.isArray(body.points) ? body.points : [], result_type: body.result_type }
}

export function fetchTelemetryTargets(state?: string): Promise<TelemetryTargetsResponse> {
  return readThroughEngine('infra', 'telemetry.targets', { state: state != null && state !== '' ? state : undefined })
}

