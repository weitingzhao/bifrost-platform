import { alertCount } from '@/api/alertCount'
import type { ChecklistSignalsResponse } from '@/api/checklist'
import type { TelemetryAlertsResponse } from '@/api/clusterTypes'
import type { SelfHealthProbe, SelfHealthProbeStatus, SelfHealthResponse } from '@/api/matrixTypes'
import { normalizeViewerEnv } from '@/lib/control-room/fleetSnapshot'

/** Shell status reads this path and no environment query. */
export const SHELL_STATUS_PATH = '/api/v1/self-health'

const RANK: Record<SelfHealthProbeStatus, number> = {
  ok: 0,
  unknown: 1,
  degraded: 2,
  fail: 3,
}

/** Probes for the console's own seat. Other environments are not part of the sentence. */
export function probesForViewer(health: SelfHealthResponse): SelfHealthProbe[] {
  const env = normalizeViewerEnv(health.viewer_env)
  const matched = health.probes.filter(probe => probe.env.toLowerCase() === env)
  if (matched.length > 0) return matched
  return health.probes.filter(probe => probe.env === '')
}

function worstStatus(probes: readonly SelfHealthProbe[]): SelfHealthProbeStatus {
  let worst: SelfHealthProbeStatus = 'ok'
  for (const probe of probes) {
    if (RANK[probe.status] > RANK[worst]) worst = probe.status
  }
  return worst
}

export function shellViewerHealthy(health: SelfHealthResponse | undefined): boolean | undefined {
  if (health == null) return undefined
  const probes = probesForViewer(health)
  if (probes.length === 0) return health.overall === 'ok'
  return worstStatus(probes) === 'ok'
}

/** Header and Status share this verdict: worst of checklist, firing alerts, and the seat's self-health. */
export type VerdictTone = 'loading' | 'ok' | 'degraded' | 'failing' | 'unknown'

export type VerdictCause = {
  level: 'fail' | 'degraded'
  source: 'checklist' | 'alerts' | 'self-health'
  label: string
}

export type SystemVerdict = {
  tone: VerdictTone
  sentence: string
  causes: VerdictCause[]
  /** Sources that could not be read; All clear is never claimed while one is missing. */
  unreadable: string[]
}

type Source<T> = { data: T | undefined; loading: boolean; error: string | null }

export type VerdictInput = {
  health: Source<SelfHealthResponse>
  checklist: Source<ChecklistSignalsResponse>
  alerts: Source<TelemetryAlertsResponse>
}

/** A checklist item as the checklist read names it: its label, or its id where the read gives none. */
export function checklistItemLabel(itemId: string, label?: string): string {
  return label?.trim() || itemId.replace(/[-_]/g, ' ')
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

function checklistCauses(body: ChecklistSignalsResponse): VerdictCause[] {
  const out: VerdictCause[] = []
  for (const row of body.signals) {
    if (row.signal !== 'fail' && row.signal !== 'degraded') continue
    out.push({ level: row.signal, source: 'checklist', label: checklistItemLabel(row.item_id, row.label) })
  }
  return out
}

/**
 * Counted with alertCount, the one rule every view uses (the City's alerts corner too): firing only,
 * drills and severity none left out. Critical makes the line Failing, warning Degraded; info is a
 * hint, not a fault, so it does not move the verdict.
 */
function alertCauses(body: TelemetryAlertsResponse): VerdictCause[] {
  const { count, by_severity: n } = alertCount(body.alerts)
  const out: VerdictCause[] = []
  if (n.critical > 0) out.push({ level: 'fail', source: 'alerts', label: plural(n.critical, 'critical alert') })
  if (n.warning > 0) out.push({ level: 'degraded', source: 'alerts', label: plural(n.warning, 'warning alert') })
  // The frame's corner says how many fire in all; when info ones fire too, the line says the same total
  // so one screen never shows two numbers for one fact (World's score item 11, 2026-11-23).
  const last = out[out.length - 1]
  if (last != null && count > n.critical + n.warning) last.label = `${last.label} of ${count} firing`
  return out
}

function healthCauses(body: SelfHealthResponse): VerdictCause[] {
  const out: VerdictCause[] = []
  for (const probe of probesForViewer(body)) {
    if (probe.status !== 'fail' && probe.status !== 'degraded') continue
    out.push({ level: probe.status, source: 'self-health', label: probe.id })
  }
  return out
}

/**
 * The sentence after the verdict word, built from counts: checklist items and self-health probes are counted under
 * the verdict's word (a check's own label can read as the opposite of its state, so labels stay in the causes
 * list), alerts keep their own phrasing.
 */
function summarize(causes: VerdictCause[], word: 'failing' | 'degraded'): string {
  const checks = causes.filter(cause => cause.source === 'checklist').length
  const probes = causes.filter(cause => cause.source === 'self-health').length
  const parts: string[] = []
  if (checks > 0) parts.push(`${plural(checks, 'check')} ${word}`)
  if (probes > 0) parts.push(`${plural(probes, 'probe')} ${word}`)
  parts.push(...causes.filter(cause => cause.source === 'alerts').map(cause => cause.label))
  return parts.join(' · ')
}

/**
 * Critical alert or fail → Failing; warning alert or degraded → Degraded.
 * Unknown checklist rows (observe-only, local-only, stale) do not move the verdict.
 */
export function systemVerdict(input: VerdictInput): SystemVerdict {
  const sources = [
    { name: 'self-health', source: input.health },
    { name: 'checklist', source: input.checklist },
    { name: 'alerts', source: input.alerts },
  ] as const
  if (sources.some(({ source }) => source.loading && source.data == null)) {
    return { tone: 'loading', sentence: 'Checking health…', causes: [], unreadable: [] }
  }
  const unreadable = sources
    .filter(({ source }) => source.data == null || source.error != null)
    .map(({ name }) => name)
  const causes = [
    ...(input.checklist.data != null ? checklistCauses(input.checklist.data) : []),
    ...(input.health.data != null ? healthCauses(input.health.data) : []),
    ...(input.alerts.data != null ? alertCauses(input.alerts.data) : []),
  ]
  const failing = causes.filter(cause => cause.level === 'fail')
  if (failing.length > 0) {
    return { tone: 'failing', sentence: `Failing — ${summarize(failing, 'failing')}`, causes, unreadable }
  }
  const degraded = causes.filter(cause => cause.level === 'degraded')
  if (degraded.length > 0) {
    return { tone: 'degraded', sentence: `Degraded — ${summarize(degraded, 'degraded')}`, causes, unreadable }
  }
  if (unreadable.length > 0) {
    return {
      tone: 'unknown',
      sentence: `Unknown — ${unreadable.join(', ')} unreadable`,
      causes,
      unreadable,
    }
  }
  return { tone: 'ok', sentence: 'All clear', causes, unreadable }
}

export const VERDICT_DOT_COLOR: Record<VerdictTone, string> = {
  loading: 'var(--color-lamp-gray)',
  ok: 'var(--color-lamp-green)',
  degraded: 'var(--color-lamp-yellow)',
  failing: 'var(--color-lamp-red)',
  unknown: 'var(--color-lamp-gray)',
}
