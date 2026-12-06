import type { ReadEvidence, SignalTrend } from '@bifrost/ui/city/observation'
import { signalQueryPath } from './signalSource'

type Get = (path: string) => Promise<unknown>
type Points = { points?: { labels?: Record<string, string>; value: number }[] }

/**
 * The control room's trends: real history only, from Prometheus recording rules, as named queries the UI engine holds
 * (bifrost-engine config/signal-queries.json: alerts counts warning and critical only, as the alert lamps do). The
 * route answers instant vectors, so a history is one instant query per point `offset` minutes back: every point is a
 * value Prometheus kept, never interpolated. A point whose read fails stays null (a gap).
 */
// Seven days, one point per six hours: the health overview's history (Prometheus keeps 5-10 days, infra
// kube-prometheus-stack retention). Read every 30 minutes, about as many queries per hour as the six-hour trend took.
export const STEP_MINUTES = 360
export const POINTS = 29
export const REFRESH_MS = 30 * 60000
/** At most this many reads in flight at once, so one refresh does not burst 87 queries at the engine. */
const BATCH = 8
const HISTORY = [
  { id: 'alerts', label: 'Warnings firing', unit: '' },
  { id: 'cpu', label: 'CPU busy cores', unit: '' },
  { id: 'memory', label: 'Memory used', unit: '%' },
] as const

export async function readHistory(get: Get): Promise<{ trends: SignalTrend[]; evidence: Record<string, ReadEvidence[]> }> {
  const evidence: Record<string, ReadEvidence[]> = {}
  const trends = await Promise.all(HISTORY.map(async h => {
    const offsets = Array.from({ length: POINTS }, (_, i) => (POINTS - 1 - i) * STEP_MINUTES)
    const reads: ReadEvidence[] = []
    const one = async (min: number) => {
      const source = signalQueryPath(h.id, min), receivedAt = new Date().toISOString()
      try {
        const b = await get(source) as Points
        const v = b.points?.[0]?.value
        reads.push({ source, receivedAt, outcome: typeof v === 'number' ? 'read' : 'missing', detail: `Prometheus value ${min} min before now` })
        return typeof v === 'number' && Number.isFinite(v) ? v : null
      } catch (e) {
        reads.push({ source, receivedAt, outcome: 'error', detail: String(e) })
        return null
      }
    }
    const values: (number | null)[] = []
    for (let i = 0; i < offsets.length; i += BATCH) values.push(...await Promise.all(offsets.slice(i, i + BATCH).map(one)))
    evidence['trend:' + h.id] = reads
    return { id: h.id, label: h.label, unit: h.unit, values, stepMinutes: STEP_MINUTES, source: `${signalQueryPath(h.id)} at ${STEP_MINUTES}-minute offsets` }
  }))
  return { trends, evidence }
}

export type DomainEdge = { from: string; to: string; imports: number }
/** Who imports whom between domains, at main (the map line's package graph). Shown only when a domain is opened. */
export async function readDomainEdges(get: Get): Promise<{ edges: DomainEdge[] | undefined; evidence: ReadEvidence }> {
  const source = '/api/v1/ci/domains?repo=bifrost-platform', receivedAt = new Date().toISOString()
  try {
    const b = await get(source) as { edges?: DomainEdge[]; commit?: string }
    if (!Array.isArray(b.edges)) return { edges: undefined, evidence: { source, receivedAt, outcome: 'missing', detail: 'incomplete answer: no edges' } }
    return { edges: b.edges.map(e => ({ from: e.from, to: e.to, imports: e.imports })), evidence: { source, receivedAt, outcome: 'read', detail: `package imports at ${b.commit?.slice(0, 8) ?? 'unknown commit'}` } }
  } catch (e) {
    return { edges: undefined, evidence: { source, receivedAt, outcome: 'error', detail: String(e) } }
  }
}
