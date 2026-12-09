/*
 * Firing alerts (#brief?b=telemetry-alerts; line 0-foundation-decouple): which Prometheus alerts are firing or pending
 * right now. Asked 「现在有什么告警」「哪些告警在响」.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (infra ·
 * telemetry.alerts, ZONE-2), get_brief from the platform (/api/v1/telemetry/alerts). The route answers one object: the
 * alerts Prometheus holds, each with its labels (alertname, severity), annotations (summary, description), its state
 * (firing or pending) and when it became active. Severity is the alert rule's own label; this file only picks the rows
 * and orders them (critical, then warning, then the rest, firing before pending), it works nothing out.
 *
 * "info" and "none" are not for a person to act on (an elastic-standby marker, a watchdog): they are listed but do not
 * make the card watch. An alert the platform marks inhibited (Alertmanager holds it back while a node is off on purpose)
 * is listed as inhibited, counted apart, and does not make it watch; when the platform could not ask Alertmanager
 * (inhibition_error) every alert counts and the card says so. A failed read, or an answer with `error`, is unmeasured, never 0 firing (LAW-8).
 * Made by scripts/ui-blocks/new_block.py --shape object, then filled in by hand.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason, secondsText } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import { clip } from './briefKit'

export const TELEMETRY_ALERTS_BLOCKS = defineBlocks('telemetry-alerts')
export type TelemetryAlertsId = (typeof TELEMETRY_ALERTS_BLOCKS)[number]

/** One alert as Prometheus holds it (the fields the block reads). */
export type PromAlert = {
  labels: Record<string, string>
  annotations?: Record<string, string>
  state: string
  active_at?: string
  value?: string
  inhibited?: boolean
}
export type TelemetryAlertsAnswer = { alerts: PromAlert[]; generated_at?: string; inhibition_error?: string }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The answer checked: alerts is a list of objects with labels and a state, or it throws, so a bad answer is a reason. */
export function telemetryAlertsOf(body: unknown): TelemetryAlertsAnswer {
  if (!isObj(body)) throw new Error('firing alerts: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (!Array.isArray(body.alerts)) throw new Error('firing alerts: unexpected answer: no alerts list')
  for (const a of body.alerts) {
    if (!isObj(a) || !isObj(a.labels) || typeof a.state !== 'string') throw new Error('firing alerts: unexpected answer: an alert without labels or state')
  }
  return body as unknown as TelemetryAlertsAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const TELEMETRY_ALERTS_SOURCE = blockSource<TelemetryAlertsAnswer>({
  name: 'telemetry-alerts', label: 'firing alerts', path: '/api/v1/telemetry/alerts', engine: { group: 'infra', name: 'telemetry.alerts', params: {} },
  parse: telemetryAlertsOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=telemetry-alerts'
const SOURCE = '/api/v1/telemetry/alerts (engine infra · telemetry.alerts)'

const sev = (a: PromAlert): string => a.labels.severity ?? 'none'
const isFiring = (a: PromAlert): boolean => a.state === 'firing' && !a.inhibited
/** Firing at critical or warning; info and none are listed only (a standby marker, a watchdog). */
const serious = (a: PromAlert): boolean => isFiring(a) && sev(a) !== 'info' && sev(a) !== 'none'
const RANK: Record<string, number> = { critical: 0, warning: 1, info: 2, none: 3 }
/** Order: firing first (critical, then warning), then the rest, then pending, then inhibited; ties by name. */
const order = (a: PromAlert, b: PromAlert): number =>
  (isFiring(a) ? 0 : a.inhibited ? 2 : 1) - (isFiring(b) ? 0 : b.inhibited ? 2 : 1)
  || (RANK[sev(a)] ?? 4) - (RANK[sev(b)] ?? 4)
  || (a.labels.alertname ?? '').localeCompare(b.labels.alertname ?? '')

const sinceText = (a: PromAlert, now: number): string => {
  const t = a.active_at ? Date.parse(a.active_at) : NaN
  return Number.isNaN(t) ? '–' : secondsText(Math.max(0, Math.round((now - t) / 1000)))
}
/** What it is about, from the alert's own labels: the most specific one it carries. */
const whereText = (a: PromAlert): string => ['job_name', 'id', 'plugin', 'slot', 'daemonset', 'deployment', 'node', 'probe', 'pod', 'job', 'namespace'].map(k => a.labels[k]).find(Boolean) ?? ''
/** Nodes the standby marker names (wake-on-LAN nodes that are off on purpose). */
const standbyNodes = (alerts: PromAlert[]): string[] => alerts.filter(a => a.labels.alertname === 'BifrostElasticStandbyMarker' && a.state === 'firing').map(a => a.labels.node ?? '').filter(Boolean)
const whatText = (a: PromAlert): string => a.annotations?.summary ?? a.annotations?.description ?? ''

/** The full form (XL, as=page, as=text): one row per alert. */
function table(id: TelemetryAlertsId, src: BriefSources, now: number): Block {
  const r = TELEMETRY_ALERTS_SOURCE.of(src)
  // The Alert, Where and What columns hold words; the others are short.
  const base = { id, title: NAME.get(id) ?? id, source: SOURCE, columns: ['Alert', 'Where', 'State', 'Severity', 'Active for', 'What'], cols: [{ role: 'text', wrap: 'word' }, { role: 'text', wrap: 'word' }, {}, {}, {}, { role: 'text', wrap: 'word' }] as Block['cols'], wholeInText: true as const }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `firing alerts not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const rows: Cell[][] = [...r.data.alerts].sort(order).map(a => [
    { text: a.labels.alertname ?? '–' },
    whereText(a) ? { text: whereText(a) } : muted('–'),
    a.inhibited ? muted('inhibited') : { text: a.state, ...(isFiring(a) ? { tone: 'down' as const } : {}) },
    serious(a) ? { text: sev(a), tone: 'down' as const } : muted(sev(a)),
    { text: sinceText(a, now) },
    whatText(a) ? { text: clip(whatText(a), 140) } : muted('–'),
  ])
  return { ...base, rows, empty: 'no alert is firing or pending' }
}

/** The serious ones: critical first, then warning. At most 3. */
function exceptionsOf(alerts: PromAlert[], now: number): CardException[] {
  return [...alerts].sort(order).filter(a => serious(a)).slice(0, 3).map(a => ({
    key: sev(a) === 'critical' ? 'you' as const : 'idle' as const,
    text: [a.labels.alertname ?? 'alert', whereText(a)].filter(Boolean).join(' · '),
    aside: `${sev(a)} · ${sinceText(a, now)}`,
    href: HREF,
    ...(whatText(a) ? { title: clip(whatText(a), 200) } : {}),
  }))
}

/** The card (S): how many alerts are firing, by severity. */
function card(id: TelemetryAlertsId, src: BriefSources, now: number): CardSummary {
  const r = TELEMETRY_ALERTS_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'Prometheus · firing now', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  if (!r.ok) {
    const { text } = plainReason(r.reason)
    return { ...base, main: { value: '–', unit: '' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured', exceptions: [] }
  }
  const alerts = r.data.alerts
  const firing = alerts.filter(isFiring)
  const inhibited = alerts.filter(a => a.inhibited).length
  const pending = alerts.length - firing.length - inhibited
  const bad = alerts.filter(serious)
  const crit = bad.filter(a => sev(a) === 'critical').length
  const standby = standbyNodes(alerts)
  const exceptions = exceptionsOf(alerts, now)
  const say = alerts.length === 0
    ? 'no alert is firing or pending'
    : `${crit} critical, ${bad.length - crit} warning, ${firing.length - bad.length} info or none; ${pending} pending${inhibited ? `; ${inhibited} inhibited` : ''}${standby.length ? `; ${standby.join(', ')} on standby` : ''}${r.data.inhibition_error ? '; inhibition not read, so all are counted' : ''}`
  return {
    ...base, at: r.data.generated_at || base.at,
    main: { value: String(firing.length), unit: 'firing', tone: bad.length === 0 ? 'done' : crit > 0 ? 'you' : 'idle' },
    say, state: bad.length === 0 ? 'clear' : 'watch', exceptions, ...(exceptions.length ? { size: 'm' as const } : {}),
  }
}

export function telemetryAlertsBlock(id: TelemetryAlertsId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src, now), card: card(id, src, now) }
}

/** Firing alerts (Brief spec 3b): its block, and the source it reads. */
export const TELEMETRY_ALERTS = blockModule({ ids: TELEMETRY_ALERTS_BLOCKS, readings: noReadings(TELEMETRY_ALERTS_BLOCKS), build: telemetryAlertsBlock, card: true, sources: [TELEMETRY_ALERTS_SOURCE] })
