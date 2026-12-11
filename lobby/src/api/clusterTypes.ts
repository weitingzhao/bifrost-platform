import type { Reachability } from './matrixTypes'

export type LayerBStatus = 'not_installed' | 'partial' | 'ready'

export interface TelemetrySamplePoint {
  labels: Record<string, string>
  value: number
  timestamp?: number
}

export interface TelemetryMetricResult {
  id: string
  title: string
  unit?: string
  /** Compute readings only: what the value should be, and what it answers. */
  target?: string
  note?: string
  status: 'ok' | 'empty' | 'error'
  detail?: string
  points: TelemetrySamplePoint[]
}

export interface TelemetryOverviewResponse {
  namespace: string
  prometheus_url?: string
  layer_b_status?: LayerBStatus
  reachability?: Reachability
  metrics: TelemetryMetricResult[]
  generated_at: string
}
