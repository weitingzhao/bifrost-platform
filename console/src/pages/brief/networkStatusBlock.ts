/*
 * Network devices (#brief?b=network-status; line 0-foundation-decouple): are the network devices online, and has the
 * probe seen an anomaly. Asked 「网络设备在线吗」「网络有没有异常」.
 *
 * It reads two sources of its own, declared here (blockSource.ts, Brief spec 3b), the page through the engine (infra ·
 * network.sla and network.anomalies, ZONE-2), get_brief from the platform (/api/v1/network/sla and
 * /api/v1/network/anomalies). Both answer one object. sla: devices_total, devices_up, probe_ok, probe_fail_streak and
 * the platform's own sentence (summary). anomalies: the L0 rules' alerts (rule, severity, message) and their count.
 * The platform judges both (api/internal/network/monitor.go); this file only picks and lays out.
 *
 * Either read failing, or an answer with `error`, is unmeasured, never "all online" (LAW-8): a UniFi probe that cannot
 * see the controller says probe_ok false, and that is a reading, not 0 devices down.
 * Made by scripts/ui-blocks/new_block.py --shape object, then filled in by hand: the second source was added by hand.
 */

import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import { clip } from './briefKit'

export const NETWORK_STATUS_BLOCKS = defineBlocks('network-status')
export type NetworkStatusId = (typeof NETWORK_STATUS_BLOCKS)[number]

/** GET /api/v1/network/sla as served (the fields the block reads). */
export type NetworkSla = { autonomy?: string; devices_total: number; devices_up: number; devices_up_fraction?: number; probe_fail_streak?: number; probe_ok: boolean; source?: string; summary?: string; tips?: string[] }
/** One alert of the L0 anomaly rules. */
export type NetworkAnomaly = { rule: string; severity?: string; message?: string }
/** GET /api/v1/network/anomalies as served. */
export type NetworkAnomalies = { autonomy?: string; count: number; alerts: NetworkAnomaly[]; probe_ok: boolean; tips?: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** sla checked: the counts are numbers and probe_ok a boolean, or it throws. */
export function networkSlaOf(body: unknown): NetworkSla {
  if (!isObj(body)) throw new Error('network devices: unexpected answer: not one object')
  // A route that answers 200 but says it could not look carries error: a reason, not a measurement (LAW-8).
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (typeof body.devices_total !== 'number' || typeof body.devices_up !== 'number' || typeof body.probe_ok !== 'boolean') {
    throw new Error('network devices: unexpected answer: no devices_total, devices_up or probe_ok')
  }
  return body as unknown as NetworkSla
}

/** anomalies checked: count and alerts, or it throws. */
export function networkAnomaliesOf(body: unknown): NetworkAnomalies {
  if (!isObj(body)) throw new Error('network anomalies: unexpected answer: not one object')
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
  if (typeof body.count !== 'number' || !Array.isArray(body.alerts) || typeof body.probe_ok !== 'boolean') throw new Error('network anomalies: unexpected answer: no count, alerts or probe_ok')
  for (const a of body.alerts) if (!isObj(a) || typeof a.rule !== 'string') throw new Error('network anomalies: unexpected answer: an alert without a rule')
  return body as unknown as NetworkAnomalies
}

/** Its sources: the page asks the engine, get_brief the platform path. */
export const NETWORK_STATUS_SOURCE = blockSource<NetworkSla>({
  name: 'network-status', label: 'network devices', path: '/api/v1/network/sla', engine: { group: 'infra', name: 'network.sla', params: {} },
  parse: networkSlaOf, page: { staleTime: 60_000, retry: false },
})
export const NETWORK_ANOMALIES_SOURCE = blockSource<NetworkAnomalies>({
  name: 'network-anomalies', label: 'network anomalies', path: '/api/v1/network/anomalies', engine: { group: 'infra', name: 'network.anomalies', params: {} },
  parse: networkAnomaliesOf, page: { staleTime: 60_000, retry: false },
})

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const HREF = '#brief?b=network-status'
const SOURCE = '/api/v1/network/sla + /api/v1/network/anomalies (engine infra · network.sla, network.anomalies)'

/** The full form (XL, as=page, as=text): the devices, the probe, then one row per anomaly. */
function table(id: NetworkStatusId, src: BriefSources): Block {
  const sla = NETWORK_STATUS_SOURCE.of(src)
  const an = NETWORK_ANOMALIES_SOURCE.of(src)
  const base = { id, title: NAME.get(id) ?? id, source: SOURCE, columns: ['What', 'Value'], cols: [{ width: '28%', wrap: 'word' }, { role: 'text', wrap: 'word' }] as Block['cols'] }
  if (!sla.ok) {
    const { text, raw } = plainReason(sla.reason)
    return { ...base, rows: [], empty: `network devices not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const s = sla.data
  const rows: Cell[][] = [
    [{ text: 'Devices online' }, { text: `${s.devices_up}/${s.devices_total}`, ...(s.devices_up < s.devices_total ? { tone: 'down' as const } : {}) }],
    [{ text: 'Probe' }, { text: s.probe_ok ? 'ok' : `failing (streak ${s.probe_fail_streak ?? '?'})`, ...(s.probe_ok ? {} : { tone: 'down' as const }) }],
    [{ text: 'Platform says' }, s.summary ? { text: s.summary } : muted('–')],
  ]
  if (!an.ok) rows.push([{ text: 'Anomalies' }, muted(`not read: ${plainReason(an.reason).text}`)])
  else {
    rows.push([{ text: 'Anomalies' }, { text: String(an.data.count), ...(an.data.count > 0 ? { tone: 'down' as const } : {}) }])
    for (const a of an.data.alerts) rows.push([{ text: `${a.rule}${a.severity ? ` (${a.severity})` : ''}` }, a.message ? { text: clip(a.message, 160) } : muted('–')])
  }
  const tips = [...(s.tips ?? []), ...(an.ok ? an.data.tips ?? [] : [])]
  if (tips.length) rows.push([{ text: 'Tips' }, { text: tips.join(' · ') }])
  return { ...base, rows }
}

/** What wants someone: devices not up, then each anomaly the rules raised. At most 3. */
function exceptionsOf(s: NetworkSla, an: NetworkAnomalies): CardException[] {
  const out: CardException[] = []
  if (!s.probe_ok) out.push({ key: 'you', text: 'probe failing', aside: `streak ${s.probe_fail_streak ?? '?'}`, href: HREF })
  else if (s.devices_up < s.devices_total) out.push({ key: 'you', text: `${s.devices_total - s.devices_up} device${s.devices_total - s.devices_up === 1 ? '' : 's'} not online`, aside: `${s.devices_up}/${s.devices_total}`, href: HREF })
  for (const a of an.alerts) out.push({ key: a.severity === 'critical' ? 'you' : 'idle', text: a.rule, aside: a.severity ?? '', href: HREF, ...(a.message ? { title: clip(a.message, 200) } : {}) })
  return out.slice(0, 3)
}

/** The card (S): devices online of all, and whether the anomaly rules raised anything. */
function card(id: NetworkStatusId, src: BriefSources, now: number): CardSummary {
  const sla = NETWORK_STATUS_SOURCE.of(src)
  const an = NETWORK_ANOMALIES_SOURCE.of(src)
  const base = { id, name: NAME.get(id) ?? id, scope: 'UniFi devices · L0 anomaly rules', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString(), chart: null }
  const miss = !sla.ok ? sla : !an.ok ? an : null
  if (miss && !miss.ok) {
    const { text } = plainReason(miss.reason)
    return { ...base, main: { value: '–', unit: '' }, say: `${READ_MISS_TEXT[failKind(miss.reason)]}: ${text}`, state: 'unmeasured', exceptions: [] }
  }
  if (!sla.ok || !an.ok) return { ...base, main: { value: '–', unit: '' }, say: 'not read', state: 'unmeasured', exceptions: [] }
  const s = sla.data
  const exceptions = exceptionsOf(s, an.data)
  const clear = s.probe_ok && s.devices_up === s.devices_total && an.data.count === 0
  const say = !s.probe_ok ? `probe failing (streak ${s.probe_fail_streak ?? '?'}): devices not read`
    : clear ? `${s.summary ?? 'all devices online'}; no anomaly`
    : `${s.devices_up}/${s.devices_total} devices online; ${an.data.count} anomaly alert${an.data.count === 1 ? '' : 's'}`
  return { ...base, main: { value: `${s.devices_up}/${s.devices_total}`, unit: 'online', tone: clear ? 'done' : 'you' }, met: { good: s.devices_up, of: s.devices_total }, say, state: clear ? 'clear' : 'watch', exceptions, ...(exceptions.length ? { size: 'm' as const } : {}) }
}

export function networkStatusBlock(id: NetworkStatusId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  return { ...table(id, src), card: card(id, src, now) }
}

/** Network devices (Brief spec 3b): its block, and the two sources it reads. */
export const NETWORK_STATUS = blockModule({ ids: NETWORK_STATUS_BLOCKS, readings: noReadings(NETWORK_STATUS_BLOCKS), build: networkStatusBlock, card: true, sources: [NETWORK_STATUS_SOURCE, NETWORK_ANOMALIES_SOURCE] })
