/*
 * Firing alerts (#brief?b=telemetry-alerts; line 0-foundation-decouple): which Prometheus alerts are firing or pending
 * right now. Asked 「现在有什么告警」「哪些告警在响」.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (infra ·
 * telemetry.alerts, ZONE-2), get_brief from the platform (/api/v1/telemetry/alerts). The route answers one object: the
 * alerts Prometheus holds, each with its labels (alertname, severity), annotations (summary, description), its state
 * (firing or pending) and when it became active. Severity is the alert rule's own label; this file only picks the rows
 * and orders them (critical, then warning, then the rest, firing before pending), it works nothing out. One the rule
 * marks owner_notice is left so on purpose: listed, and not among what has stopped (sdk-audit m_01M9JDV1SC).
 *
 * "info" and "none" are not for a person to act on (an elastic-standby marker, a watchdog): they are listed but do not
 * make the card watch. An alert the platform marks inhibited (Alertmanager holds it back while a node is off on purpose)
 * is listed as inhibited, counted apart, and does not make it watch; when the platform could not ask Alertmanager
 * (inhibition_error) every alert counts and the card says so. A failed read, or an answer with `error`, is unmeasured, never 0 firing (LAW-8).
 * Made by scripts/ui-blocks/new_block.py --shape object, then filled in by hand.
 */

import { defineBlocks } from './blockRegistry'
import { type Block, type Cell, muted, secondsText } from './briefCells'
import type { CardException } from './cards/cardTypes'
import { blockSource } from './blockSource'
import { clip, isObj } from './briefKit'
import { type CardFace, type Face, answerObject, sourceBlock } from './sourceBlock'

export const TELEMETRY_ALERTS_BLOCKS = defineBlocks('telemetry-alerts')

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

/** The answer checked: alerts is a list of objects with labels and a state, or it throws, so a bad answer is a reason. */
export function telemetryAlertsOf(body: unknown): TelemetryAlertsAnswer {
  answerObject(body, 'firing alerts')
  if (!Array.isArray(body.alerts)) throw new Error('firing alerts: unexpected answer: no alerts list')
  for (const a of body.alerts) {
    if (!isObj(a) || !isObj(a.labels) || typeof a.state !== 'string') throw new Error('firing alerts: unexpected answer: an alert without labels or state')
  }
  return body as unknown as TelemetryAlertsAnswer
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const TELEMETRY_ALERTS_SOURCE = blockSource<TelemetryAlertsAnswer>({
  name: 'telemetry-alerts', label: 'firing alerts', engine: { group: 'infra', name: 'telemetry.alerts', params: {} },
  parse: telemetryAlertsOf, page: { staleTime: 60_000, retry: false },
})

const HREF = '#brief?b=telemetry-alerts'

const sev = (a: PromAlert): string => a.labels.severity ?? 'none'
const isFiring = (a: PromAlert): boolean => a.state === 'firing' && !a.inhibited
/** Firing at critical or warning; info and none are listed only (a standby marker, a watchdog). */
const serious = (a: PromAlert): boolean => isFiring(a) && sev(a) !== 'info' && sev(a) !== 'none'
/** Shown to the Owner, and nothing waits: the rule says it is left so on purpose (owner_notice). */
const leftSo = (a: PromAlert): boolean => a.labels.owner_notice === 'true'
/** What the Owner is to do about it, where the rule says that only he can (owner_hands; infra bifrost-alerting-rules). */
const handsOf = (a: PromAlert): string | undefined => (a.labels.owner_hands === 'true' && !leftSo(a) ? a.annotations?.owner_title || whatText(a) || a.labels.alertname : undefined)
/** What has stopped: serious, and not left so. */
const stopped = (a: PromAlert): boolean => serious(a) && !leftSo(a)
const sinceMs = (a: PromAlert): number => { const t = a.active_at ? Date.parse(a.active_at) : NaN; return Number.isNaN(t) ? Infinity : t }
const RANK: Record<string, number> = { critical: 0, warning: 1, info: 2, none: 3 }
/** Order: firing first (critical, then warning, what is left so on purpose after the rest of its kind), then pending,
 *  then inhibited; of alike ones the longest first. */
const order = (a: PromAlert, b: PromAlert): number =>
  (isFiring(a) ? 0 : a.inhibited ? 2 : 1) - (isFiring(b) ? 0 : b.inhibited ? 2 : 1)
  || (RANK[sev(a)] ?? 4) - (RANK[sev(b)] ?? 4)
  || Number(leftSo(a)) - Number(leftSo(b)) || (sinceMs(a) === sinceMs(b) ? 0 : sinceMs(a) - sinceMs(b))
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
function table(answer: TelemetryAlertsAnswer, now: number): Face {
  const rows: Cell[][] = [...answer.alerts].sort(order).map(a => [
    { text: a.labels.alertname ?? '–' },
    whereText(a) ? { text: whereText(a) } : muted('–'),
    a.inhibited ? muted('inhibited') : { text: a.state, ...(isFiring(a) ? { tone: 'down' as const } : {}) },
    serious(a) ? { text: sev(a), tone: 'down' as const } : muted(sev(a)),
    { text: sinceText(a, now) },
    whatText(a) ? { text: clip(whatText(a), 140) } : muted('–'),
  ])
  return { rows, empty: 'no alert is firing or pending' }
}

/** The ones that have stopped: critical first, then warning. At most 3. */
function exceptionsOf(alerts: PromAlert[], now: number): CardException[] {
  return [...alerts].sort(order).filter(stopped).slice(0, 3).map(a => ({
    key: sev(a) === 'critical' ? 'you' as const : 'idle' as const,
    text: [a.labels.alertname ?? 'alert', whereText(a)].filter(Boolean).join(' · '),
    aside: `${sev(a)} · ${sinceText(a, now)}`,
    href: HREF,
    ...(whatText(a) ? { title: clip(whatText(a), 200) } : {}),
  }))
}

/** The card (S): how many alerts are firing, by severity. */
function card(answer: TelemetryAlertsAnswer, now: number): CardFace {
  const alerts = answer.alerts
  const firing = alerts.filter(isFiring)
  const inhibited = alerts.filter(a => a.inhibited).length
  const pending = alerts.length - firing.length - inhibited
  const bad = alerts.filter(stopped), left = alerts.filter(a => serious(a) && leftSo(a)).length
  const crit = bad.filter(a => sev(a) === 'critical').length
  const standby = standbyNodes(alerts)
  const exceptions = exceptionsOf(alerts, now)
  const say = alerts.length === 0
    ? 'no alert is firing or pending'
    : `${crit} critical, ${bad.length - crit} warning, ${left ? `${left} left so on purpose, ` : ''}${firing.length - bad.length - left} info or none; ${pending} pending${inhibited ? `; ${inhibited} inhibited` : ''}${standby.length ? `; ${standby.join(', ')} on standby` : ''}${answer.inhibition_error ? '; inhibition not read, so all are counted' : ''}`
  return {
    at: answer.generated_at,
    counted: { stops: bad.map(a => { const s = a.active_at ? Math.max(0, (now - Date.parse(a.active_at)) / 1000) : 0, name = [a.labels.alertname ?? 'alert', whereText(a)].filter(Boolean).join(' · '); return { text: name, seconds: s, who: 'Foundation', say: `${name} has fired for ${sinceText(a, now)}`, note: sev(a), ...(sev(a) === 'critical' ? { grave: true as const } : {}), ...(handsOf(a) ? { yours: handsOf(a)! } : {}) } }), called: 'critical or warning' },
    names: { standby },
    main: { value: String(firing.length), unit: 'firing', tone: bad.length === 0 ? 'done' : crit > 0 ? 'you' : 'idle' },
    say, state: bad.length === 0 ? 'clear' : 'watch', exceptions, ...(exceptions.length ? { size: 'm' as const } : {}),
  }
}

/** Firing alerts (Brief spec 3b): its block, and the source it reads. */
export const TELEMETRY_ALERTS = sourceBlock({
  ids: TELEMETRY_ALERTS_BLOCKS, source: TELEMETRY_ALERTS_SOURCE, scope: 'Prometheus · firing now',
  frame: { columns: ['Alert', 'Where', 'State', 'Severity', 'Active for', 'What'], cols: [{ role: 'text', wrap: 'word' }, { role: 'text', wrap: 'word' }, {}, {}, {}, { role: 'text', wrap: 'word' }] as Block['cols'], wholeInText: true as const },
  table, card,
})
export const telemetryAlertsBlock = TELEMETRY_ALERTS.build
