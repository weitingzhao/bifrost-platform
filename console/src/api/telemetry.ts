import { serverFetch } from '@/api/serverContact'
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
  return readThroughEngine('infra', 'telemetry.overview', { group: 'compute' }, async () => {
    const r = await serverFetch('/api/v1/telemetry/overview?group=compute')
    if (!r.ok) {
      const detail = await r.text()
      throw new Error(`compute readings: HTTP ${r.status}${detail !== '' ? ` — ${detail}` : ''}`)
    }
    return r.json() as Promise<TelemetryOverviewResponse>
  })
}

export function fetchTelemetryOverview(ns?: string): Promise<TelemetryOverviewResponse> {
  return readThroughEngine('infra', 'telemetry.overview', { ns: ns != null && ns !== '' ? ns : undefined }, async () => {
    const query = ns != null && ns !== '' ? `?ns=${encodeURIComponent(ns)}` : ''
    const r = await serverFetch(`/api/v1/telemetry/overview${query}`)
    if (!r.ok) {
      const detail = await r.text()
      throw new Error(`telemetry overview: HTTP ${r.status}${detail !== '' ? ` — ${detail}` : ''}`)
    }
    return r.json() as Promise<TelemetryOverviewResponse>
  })
}

export async function fetchTelemetryAlerts(): Promise<TelemetryAlertsResponse> {
  const r = await serverFetch('/api/v1/telemetry/alerts')
  if (!r.ok) {
    const detail = await r.text()
    throw new Error(`telemetry alerts: HTTP ${r.status}${detail !== '' ? ` — ${detail}` : ''}`)
  }
  return r.json() as Promise<TelemetryAlertsResponse>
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

/** Instant query. Param name matches platform-api HandlePromQL (`q`). */
export async function fetchPromQL(query: string): Promise<PromQLResponse> {
  const params = new URLSearchParams({ q: query })
  const r = await serverFetch(`/api/v1/telemetry/promql?${params.toString()}`)
  if (!r.ok) {
    const detail = await r.text()
    throw new Error(`telemetry promql: HTTP ${r.status}${detail !== '' ? ` — ${detail}` : ''}`)
  }
  const body = (await r.json()) as Partial<PromQLResponse>
  return {
    query: body.query ?? query,
    points: Array.isArray(body.points) ? body.points : [],
    result_type: body.result_type,
  }
}

export function fetchTelemetryTargets(state?: string): Promise<TelemetryTargetsResponse> {
  return readThroughEngine('infra', 'telemetry.targets', { state: state != null && state !== '' ? state : undefined }, async () => {
    const query = state != null && state !== '' ? `?state=${encodeURIComponent(state)}` : ''
    const r = await serverFetch(`/api/v1/telemetry/targets${query}`)
    if (!r.ok) {
      const detail = await r.text()
      throw new Error(`telemetry targets: HTTP ${r.status}${detail !== '' ? ` — ${detail}` : ''}`)
    }
    return r.json() as Promise<TelemetryTargetsResponse>
  })
}

