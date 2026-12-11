import { describe, expect, it } from 'vitest'
import { networkAnomaliesOf, networkSlaOf, networkStatusBlock, NETWORK_ANOMALIES_SOURCE, NETWORK_STATUS_SOURCE } from '../networkStatusBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 0-foundation-decouple: network-status. SLA and ANOMALIES are GET /api/v1/network/sla and /anomalies as PROD
// gave them at 11:23 CT (6 of 6 devices up, no anomaly). The others are made from them: a device down, a probe failing,
// an anomaly alert (shape from api/internal/network/monitor.go: rule, severity, message), a failed read, an error.

const now = Date.parse('2026-12-09T17:30:00Z')
const spec = parseBriefHash('#brief?b=network-status')
const sKey = `src:${NETWORK_STATUS_SOURCE.name}` as const
const aKey = `src:${NETWORK_ANOMALIES_SOURCE.name}` as const
const SLA = {
  "autonomy": "L0",
  "devices_total": 6,
  "devices_up": 6,
  "devices_up_fraction": 1,
  "probe_fail_streak": 0,
  "probe_ok": true,
  "source": "network_probe",
  "summary": "Probe OK · 6/6 devices online (100%)",
  "tips": []
}
const ANOMALIES = {
  "alerts": [],
  "autonomy": "L0",
  "count": 0,
  "probe_ok": true,
  "rules": {
    "client_drop_enabled": false,
    "client_drop_floor": 0,
    "device_down": true,
    "flap_threshold": 3,
    "probe_fail_streak_min": 3
  },
  "tips": []
}
const read = (key: string, parse: (b: unknown) => unknown, body: unknown | null, name: string) => (body == null ? { ok: false, reason: `${name}: HTTP 502` } : { ok: true, data: parse(body) })
const sources = (sla: unknown | null, an: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [sKey]: read(sKey, networkSlaOf, sla, 'network devices'), [aKey]: read(aKey, networkAnomaliesOf, an, 'network anomalies') }) as unknown as BriefSources
const ALERT = { rule: 'device_down', severity: 'warning', message: 'U7 Pro Wall is offline' }

describe('network-status', () => {
  it('6 of 6 up and no anomaly: clear', () => {
    const b = networkStatusBlock('network-status', spec, sources(SLA, ANOMALIES), now)
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '6/6', unit: 'online', tone: 'done' }, say: 'Probe OK · 6/6 devices online (100%); no anomaly', exceptions: [] })
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([['Devices online', '6/6'], ['Probe', 'ok'], ['Platform says', 'Probe OK · 6/6 devices online (100%)'], ['Anomalies', '0']])
  })

  it('a device not up makes it watch and says how many', () => {
    const b = networkStatusBlock('network-status', spec, sources({ ...SLA, devices_up: 5, devices_up_fraction: 5 / 6, summary: 'Probe OK · 5/6 devices online (83%)' }, ANOMALIES), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '5/6', tone: 'you' }, say: '5/6 devices online; 0 anomaly alerts' })
    expect(b.card?.exceptions).toEqual([{ key: 'you', text: '1 device not online', aside: '5/6', href: '#brief?b=network-status' }])
    expect(b.rows[0]![1]).toMatchObject({ tone: 'down' })
  })

  it('an anomaly alert is an exception and a row, in the rule\'s own words', () => {
    const b = networkStatusBlock('network-status', spec, sources(SLA, { ...ANOMALIES, count: 1, alerts: [ALERT] }), now)
    expect(b.card).toMatchObject({ state: 'watch', say: '6/6 devices online; 1 anomaly alert' })
    expect(b.card?.exceptions[0]).toMatchObject({ key: 'idle', text: 'device_down', aside: 'warning', title: 'U7 Pro Wall is offline' })
    expect(b.rows.map(r => r.map(c => c.text))).toContainEqual(['device_down (warning)', 'U7 Pro Wall is offline'])
  })

  it('a probe that cannot see the controller is watch, not 0 devices down', () => {
    const b = networkStatusBlock('network-status', spec, sources({ ...SLA, probe_ok: false, probe_fail_streak: 4, devices_up: 0, devices_total: 0, summary: 'UniFi probe failing' }, ANOMALIES), now)
    expect(b.card).toMatchObject({ state: 'watch', say: 'probe failing (streak 4): devices not read' })
    expect(b.card?.exceptions[0]).toMatchObject({ key: 'you', text: 'probe failing', aside: 'streak 4' })
    expect(b.rows[1]![1]).toMatchObject({ text: 'failing (streak 4)', tone: 'down' })
  })

  it('at most three exceptions', () => {
    const b = networkStatusBlock('network-status', spec, sources({ ...SLA, devices_up: 4 }, { ...ANOMALIES, count: 3, alerts: [ALERT, ALERT, ALERT] }), now)
    expect(b.card?.exceptions).toHaveLength(3)
  })

  it('sla read failing says why, with no rows; anomalies failing keeps the devices but the card is unmeasured', () => {
    const a = networkStatusBlock('network-status', spec, sources(null, ANOMALIES), now)
    expect(a.rows).toEqual([])
    expect(a.empty).toBe('network devices not read: network devices: HTTP 502')
    expect(a.card).toMatchObject({ state: 'unmeasured', say: 'read failed: network devices: HTTP 502' })
    const b = networkStatusBlock('network-status', spec, sources(SLA, null), now)
    expect(b.rows[3]!.map(c => c.text)).toEqual(['Anomalies', 'not read: network anomalies: HTTP 502'])
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, say: 'read failed: network anomalies: HTTP 502' })
  })

  it('refuses what is not one object, missing counts, an alert without a rule, and an answer that says it could not look', () => {
    expect(() => networkSlaOf([SLA])).toThrow(/not one object/)
    expect(() => networkSlaOf({ summary: 'x' })).toThrow(/no devices_total/)
    expect(() => networkSlaOf({ error: 'controller unreachable' })).toThrow('controller unreachable')
    expect(() => networkAnomaliesOf({ count: 1, alerts: [{}], probe_ok: true })).toThrow(/without a rule/)
    expect(() => networkAnomaliesOf({ count: 0 })).toThrow(/no count, alerts or probe_ok/)
  })
})
