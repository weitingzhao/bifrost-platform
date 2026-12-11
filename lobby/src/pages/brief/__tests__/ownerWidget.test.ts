import { expect, it } from 'vitest'
import owner from '../widgets/owner.widget'
import { telemetryAlertsBlock, TELEMETRY_ALERTS_SOURCE } from '../telemetryAlertsBlock'
import { cardWidget } from '../widgets/card'
import { parseBriefHash } from '../briefSpec'
import type { ScopeData } from '../widgets/widget'

// sdk-audit m_01M9JFBR0Z (2026-12-11): an alert of seven hours said "Log in to TWS for the IB host slot", which the Owner
// alone can do, and the page said that nothing waited on him.
const NOW = Date.parse('2026-12-11T12:00:00Z')
const alert = (over: Record<string, string>, title: string, hours: number) => ({ labels: { alertname: 'BifrostIBGatewayDisconnected', severity: 'critical', slot: 'host', owner_hands: 'true', ...over }, annotations: { owner_title: title, summary: 'no TWS session' }, state: 'firing', active_at: new Date(NOW - hours * 3_600_000).toISOString() })
const alertsCard = (alerts: unknown[]) => telemetryAlertsBlock('telemetry-alerts', parseBriefHash('#brief?b=telemetry-alerts'), { [`src:${TELEMETRY_ALERTS_SOURCE.name}`]: { ok: true, data: { alerts } } } as never, NOW).card!
const cards = (n: number) => ({ id: 'needs-owner', name: 'What waits on the Owner', main: { value: String(n), unit: '' }, say: '', state: 'clear', exceptions: [], face: { kind: 'stations', stations: ['Asked', 'You', 'Answered'], runs: Array.from({ length: n }, (_, i) => ({ id: String(i), text: 'A card', station: 1, seconds: 7200, state: 'waiting' })) } })
const made = (n: number, alerts: unknown[] | null) => owner.make({ cards: new Map(alerts ? [['telemetry-alerts', alertsCard(alerts)]] : []), dark: new Map(alerts ? [] : [['telemetry-alerts', 'HTTP 503']]) } as unknown as ScopeData, cards(n) as never) as Record<string, unknown>
const TWS = 'Log in to TWS for the IB host slot', hands = alert({}, TWS, 7)

it('an alert only the Owner can clear waits on him, in the words its rule has for him, and is stopped where it fires alone', () => {
  expect(made(0, [hands])).toMatchObject({ value: '1', unit: 'to do', stops: [], say: `${TWS}: it has waited 7 hours.`, asks: `${TWS}: it has waited 7 hours` })
  expect(made(2, [hands])).toMatchObject({ value: '3', say: `${TWS}: it has waited 7 hours. 2 cards for you to decide, the oldest 2 hours.`, asks: `${TWS}: it has waited 7 hours; 2 cards wait on you, the oldest 2 hours` })
  expect(cardWidget(alertsCard([hands]), 'now').stops).toMatchObject([{ yours: TWS }])
})
it('two alerts of one thing to do are one, as old as the older; two of two are two', () => {
  expect(made(0, [hands, alert({ alertname: 'Other' }, TWS, 9)])).toMatchObject({ value: '1', asks: `${TWS}: it has waited 9 hours` })
  expect(made(0, [hands, alert({ slot: 'primary' }, 'Plug it in', 9)])).toMatchObject({ value: '2', asks: 'Plug it in, and 1 more to do: it has waited 9 hours' })
})
it('one he said to leave, or that is anyone’s to clear, does not wait on him', () => {
  for (const x of [alert({ owner_notice: 'true' }, TWS, 7), alert({ owner_hands: 'false' }, TWS, 7)]) { const w = made(0, [x]); expect([w.value, w.say, w.asks]).toEqual(['0', 'No card waits on you.', undefined]) }
})
it('with the alerts not read it does not say that nothing waits', () => expect(made(0, null)).toMatchObject({ value: '0', unread: ['firing alerts'] }))
