import { describe, expect, it } from 'vitest'
import { telemetryAlertsBlock, telemetryAlertsOf, TELEMETRY_ALERTS_SOURCE } from '../telemetryAlertsBlock'
import { parseBriefHash } from '../briefSpec'
import { cardWidget } from '../widgets/card'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 0-foundation-decouple: telemetry-alerts. ANSWER is five of the 32 alerts GET /api/v1/telemetry/alerts gave
// on PROD at 11:23 CT (two warnings firing, the elastic-standby info marker, the Watchdog, one warning pending), the
// annotations cut to 160 characters. The other answers are made from it: what a critical one, an empty one and an error look like.

const now = Date.parse('2026-12-09T17:30:00Z')
const spec = parseBriefHash('#brief?b=telemetry-alerts')
const key = `src:${TELEMETRY_ALERTS_SOURCE.name}` as const
const ANSWER = {
  "prometheus_url": "http://kube-prometheus-stack-prometheus.monitoring.svc.cluster.local:9090",
  "alerts": [
    {
      "labels": {
        "alertname": "BifrostIBGatewaySecondaryDisconnected",
        "owner_notice": "true",
        "same_event": "ib-gateway-session",
        "severity": "warning",
        "slot": "secondary"
      },
      "annotations": {
        "description": "The secondary slot holds no TWS session. The Owner shelved this on 2026-11-12 (the login drops daily; fixing it comes last), so this is a notice at warning leve",
        "owner_detail": "Positions, account values and live streams stop behind this slot until TWS is logged in; only you hold the TWS login, when you want it.",
        "owner_title": "IB secondary slot has no TWS session",
        "summary": "IB gateway secondary slot has no TWS session (left down on purpose)"
      },
      "state": "firing",
      "active_at": "2026-12-01T21:49:39Z",
      "value": "0e+00"
    },
    {
      "labels": {
        "alertname": "BifrostPluginDegraded",
        "plugin": "ib-gateway",
        "same_event": "ib-gateway-session",
        "severity": "warning"
      },
      "annotations": {
        "description": "ib-gateway answers but reports degraded — for market-data this is usually stale freshness on part of the universe. Long window on purpose: degraded is common an",
        "summary": "Platform plugin ib-gateway degraded for 2h"
      },
      "state": "firing",
      "active_at": "2026-12-09T14:31:09.411655403Z",
      "value": "1e+00"
    },
    {
      "labels": {
        "alertname": "BifrostElasticStandbyMarker",
        "elastic_standby": "true",
        "node": "gpu-server",
        "severity": "info"
      },
      "annotations": {
        "description": "Node gpu-server is NotReady and is a wake-on-LAN node: expected elastic standby. Alertmanager suppresses its node, DaemonSet and TargetDown noise while this fir",
        "summary": "Elastic node gpu-server standby"
      },
      "state": "firing",
      "active_at": "2026-12-07T23:43:12.217010092Z",
      "value": "1e+00"
    },
    {
      "labels": {
        "alertname": "Watchdog",
        "severity": "none"
      },
      "annotations": {
        "description": "This is an alert meant to ensure that the entire alerting pipeline is functional.\nThis alert is always firing, therefore it should always be firing in Alertmana",
        "runbook_url": "https://runbooks.prometheus-operator.dev/runbooks/general/watchdog",
        "summary": "An alert that should always be firing to certify that Alertmanager is working properly."
      },
      "state": "firing",
      "active_at": "2026-12-06T22:18:48.402667544Z",
      "value": "1e+00"
    },
    {
      "labels": {
        "alertname": "BifrostAPIHighLatency",
        "namespace": "bifrost-platform-prod",
        "service": "ui-engine",
        "severity": "warning"
      },
      "annotations": {
        "description": "Service ui-engine in bifrost-platform-prod P99 latency to the response headers has been above 5s for 10m.",
        "summary": "Bifrost API high P99 latency"
      },
      "state": "pending",
      "active_at": "2026-12-09T17:21:45.845434683Z",
      "value": "6.249999999999973e+00"
    }
  ],
  "generated_at": "2026-12-09T17:23:15.267690432Z"
}
type Alert = (typeof ANSWER)['alerts'][number]
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'firing alerts: HTTP 502' } : { ok: true, data: telemetryAlertsOf(body) } }) as unknown as BriefSources
const withSeverity = (a: Alert, severity: string, state = 'firing'): Alert => ({ ...a, state, labels: { ...a.labels, severity } })

describe('telemetry-alerts', () => {
  it('counts what is firing, by severity, names the standby node, and is watch while a warning fires', () => {
    const b = telemetryAlertsBlock('telemetry-alerts', spec, sources(ANSWER), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '4', unit: 'firing', tone: 'idle' }, say: '0 critical, 1 warning, 1 left so on purpose, 2 info or none; 1 pending; gpu-server on standby' })
    expect(b.card?.exceptions.map(e => e.text)).toEqual(['BifrostPluginDegraded · ib-gateway'])
    expect(b.card?.exceptions[0]).toMatchObject({ key: 'idle', aside: expect.stringMatching(/^warning · /) })
  })

  it('lists every alert, firing before pending, warnings before info, the standby marker and the Watchdog not marked', () => {
    const b = telemetryAlertsBlock('telemetry-alerts', spec, sources(ANSWER), now)
    expect(b.rows.map(r => [r[0]!.text, r[2]!.text, r[3]!.text])).toEqual([
      ['BifrostPluginDegraded', 'firing', 'warning'],
      ['BifrostIBGatewaySecondaryDisconnected', 'firing', 'warning'],
      ['BifrostElasticStandbyMarker', 'firing', 'info'],
      ['Watchdog', 'firing', 'none'],
      ['BifrostAPIHighLatency', 'pending', 'warning'],
    ])
    expect(b.rows[0]![3]).toMatchObject({ tone: 'down' })
    expect(b.rows[2]![3]!.tone).toBe('muted')
    expect(b.wholeInText).toBe(true)
  })

  it('a critical alert comes first, is red, and turns the number red', () => {
    const crit = withSeverity(ANSWER.alerts[1]!, 'critical')
    const b = telemetryAlertsBlock('telemetry-alerts', spec, sources({ ...ANSWER, alerts: [...ANSWER.alerts, { ...crit, labels: { ...crit.labels, alertname: 'NodeDown' } }] }), now)
    expect(b.card?.main.tone).toBe('you')
    expect(b.card?.exceptions[0]).toMatchObject({ key: 'you', text: 'NodeDown · ib-gateway' })
    expect(b.rows[0]![0]!.text).toBe('NodeDown')
  })

  // sdk-audit m_01M9JDV1SC (2026-12-11): what had fired longest was said first, and it was one left down on purpose.
  it('what has stopped is the critical and warning ones not left so on purpose, a critical one before one that fired longer', () => {
    const at = (a: Alert, alertname: string, severity: string, active_at: string): Alert => ({ ...withSeverity(a, severity), active_at, labels: { ...withSeverity(a, severity).labels, alertname } })
    const plain = ANSWER.alerts[1]!, alerts = [ANSWER.alerts[0]!, at(plain, 'Old', 'warning', '2026-12-05T00:00:00Z'), at(plain, 'New', 'critical', '2026-12-09T17:00:00Z')]
    const c = telemetryAlertsBlock('telemetry-alerts', spec, sources({ ...ANSWER, alerts }), now).card!
    expect((c.counted as { stops: { text: string }[] }).stops.map(s => s.text)).toEqual(['Old · ib-gateway', 'New · ib-gateway'])
    expect(cardWidget(c, 'now')).toMatchObject({ value: '2', say: 'New · ib-gateway has fired for 30m.' })
    expect(c.exceptions.map(e => e.text)).toEqual(['New · ib-gateway', 'Old · ib-gateway'])
  })

  it('only info, none and pending left: clear, though they are listed', () => {
    const b = telemetryAlertsBlock('telemetry-alerts', spec, sources({ ...ANSWER, alerts: ANSWER.alerts.slice(2) }), now)
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '2', tone: 'done' }, exceptions: [] })
    expect(b.rows).toHaveLength(3)
  })

  // Origin: 0-foundation-decouple/I73 (2026-12-09): alerts a node off on purpose explains read as firing.
  it('an inhibited alert is listed last and counted apart; inhibition not read counts all and says so', () => {
    const held = { ...ANSWER.alerts[1]!, inhibited: true }
    const b = telemetryAlertsBlock('telemetry-alerts', spec, sources({ ...ANSWER, alerts: [held, ...ANSWER.alerts.slice(2)] }), now)
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '2' }, say: '0 critical, 0 warning, 2 info or none; 1 pending; 1 inhibited; gpu-server on standby', exceptions: [] })
    expect(b.rows.at(-1)!.map(c => c.text).slice(0, 3)).toEqual(['BifrostPluginDegraded', 'ib-gateway', 'inhibited'])
    const c = telemetryAlertsBlock('telemetry-alerts', spec, sources({ ...ANSWER, inhibition_error: 'alertmanager HTTP 502' }), now)
    expect(c.card).toMatchObject({ main: { value: '4' } })
    expect(c.card?.say).toContain('inhibition not read, so all are counted')
  })

  it('no alert at all says so, and is clear', () => {
    const b = telemetryAlertsBlock('telemetry-alerts', spec, sources({ ...ANSWER, alerts: [] }), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('no alert is firing or pending')
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '0' }, say: 'no alert is firing or pending' })
  })

  it('a failed read says why, with no rows, and is not 0 firing', () => {
    const b = telemetryAlertsBlock('telemetry-alerts', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('firing alerts not read: firing alerts: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, say: 'read failed: firing alerts: HTTP 502' })
  })

  it('refuses what is not one object, a missing list, a bad alert, and an answer that says it could not look', () => {
    expect(() => telemetryAlertsOf([ANSWER])).toThrow(/not one object/)
    expect(() => telemetryAlertsOf({ prometheus_url: 'x' })).toThrow(/no alerts list/)
    expect(() => telemetryAlertsOf({ alerts: [{ state: 'firing' }] })).toThrow(/without labels or state/)
    expect(() => telemetryAlertsOf({ error: 'prometheus unreachable' })).toThrow('prometheus unreachable')
  })
})
