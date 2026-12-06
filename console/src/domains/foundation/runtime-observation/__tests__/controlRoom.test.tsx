import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RuntimeWorld, type ObservationSnapshot } from '@bifrost/ui/city/observation'
import { controlRoomOf, type ControlRoomInput } from '../controlRoom'
import { NO_ADDRESS } from '../read'

// 2026-11-24 (ISSUE-9): PROD Signals on a phone was a wall of cards where no signal showed; Signals is a power plant's
// big screen. 箭10 approved the control room prototype with corrections: count only what needs attention (fail, warn),
// "can't be read" apart, devices with no address and lights not measured by plan are boundary and quiet, and nothing
// read is dropped (the card wall stays behind "All signals").
const at = '2026-11-24T06:30:00.000Z'
const ev = (source: string) => [{ source, receivedAt: at, outcome: 'read' as const }]
const building = (id: string, state: string, cpu = 0.5) => ({ id, kind: 'building', label: id, question: '', dashboard: null, state,
  children: [{ id: 'cpu', kind: 'room', label: 'CPU', question: '', dashboard: null, state, meter: { unit: 'cores', used: 8 * cpu, of: 8, source: 'q' }, children: [] }] })
const hardware = {
  version: 1, id: 'h', capturedAt: at, provenance: 'live',
  evidence: { '@alerts': ev('/api/v1/telemetry/alerts'), 'utilities/win11': [...ev('/api/v1/topology?env=prod'), { source: '/api/v1/topology?env=prod', receivedAt: at, outcome: 'missing', detail: NO_ADDRESS }], 'utilities/node-a': ev('q'), 'utilities/node-b': ev('q') },
  content: { version: 2, tree: { id: 'town', kind: 'town', shape: '8x8', label: 'Runtime', question: '', dashboard: null, children: [{ id: 'utilities', kind: 'district', label: 'Utilities', question: '', dashboard: null,
    children: [building('win11', 'unread'), building('node-a', 'online'), building('node-b', 'down')] }] },
    alerts: { source: '/api/v1/telemetry/alerts', alerts: [
      { id: 'SmartDown|instance=10.0.0.1:9633', name: 'SmartDown', severity: 'warning', summary: 'No SMART data', at: ['utilities', 'node-a'] },
      { id: 'TargetDown|job=smartctl', name: 'TargetDown', severity: 'warning', summary: 'Some monitored targets are unreachable', at: null },
      { id: 'Watchdog|', name: 'Watchdog', severity: 'info', summary: '', at: null }] } },
} as unknown as ObservationSnapshot
const light = (value: string, why: string) => ({ value, why })
const good = light('good', 'fine')
const input: ControlRoomInput = {
  hardware,
  operations: { evidence: { '@domains': ev('/api/v1/catalog/status'), 'domain:plan': ev('/api/v1/catalog/status') }, raw: {
    domains: { domains: [
      { id: 'plan', alive: good, interfaces: good, boundary: good, fresh: good },
      { id: 'assembly', alive: good, interfaces: light('unknown', 'its contract names no interface'), boundary: good, fresh: good },
      { id: 'station', alive: light('unknown', 'no running workload of it on the map'), interfaces: light('unknown', 'its contract names no interface'), boundary: good, fresh: good },
    ] } as never,
    ciCatalog: true,
    ci: [
      { name: 'bifrost-ci-infra', data: { reachability: 'ok', generated_at: at, runs: [{ name: 'r2', status: 'False', reason: 'Failed', start_time: '2026-11-24T06:00:00Z' }, { name: 'r1', status: 'True', start_time: '2026-11-24T05:00:00Z' }] } as never },
      { name: 'bifrost-ci-platform', data: { reachability: 'ok', generated_at: at, runs: [{ name: 'p1', status: 'Unknown', reason: 'Running', start_time: '2026-11-24T06:20:00Z' }] } as never },
      { name: 'bifrost-ci-python', data: undefined },
    ],
    husbandry: { lanes: [{ id: 'market', label: 'Market batch', verdict: 'healthy', detail: 'queue idle' }, { id: 'olap', label: 'Research OLAP', verdict: 'degraded', detail: 'stale tables' }] } as never,
  } },
  databases: { states: [{ subject: 'data/bifrost-postgres', state: { ready: 'ready', backup: 'failed', archiving: 'ok', primary: 'pg-1', last_backup: at } }] },
  workloads: { states: [{ subject: 'ns/a', state: { ready: 'ready' } }, { subject: 'ns/b', state: { ready: 'not ready' } }] },
  edges: [{ from: 'assembly', to: 'plan', imports: 6 }],
  trends: [{ id: 'cpu', label: 'CPU busy cores', values: [1, null, 3], stepMinutes: 30, source: 'q' }, { id: 'none', label: 'Nothing', values: [null, null], stepMinutes: 30, source: 'q' }],
}
afterEach(() => cleanup())

it('words every signal it read: boundary by design is quiet, a failed read is unknown, nothing is dropped', () => {
  const m = controlRoomOf(input)
  const word = (id: string) => m.items.find(i => i.id === id)?.word
  expect(word('device:win11')).toBe('boundary')            // no address in the topology
  expect(word('domain:assembly')).toBe('boundary')         // its contract names no interface
  expect(word('domain:station')).toBe('unknown')           // no running workload seen: can't be read
  expect(word('domain:plan')).toBe('ok')
  expect(word('device:node-a')).toBe('warn')               // its placed alert
  expect(word('device:node-b')).toBe('fail')               // down
  expect(word('ci:bifrost-ci-infra')).toBe('fail')         // latest run failed
  expect(word('ci:bifrost-ci-platform')).toBe('pending')   // running is never a finding
  expect(word('ci:bifrost-ci-python')).toBe('unknown')     // its runs not read
  expect(word('data:olap')).toBe('warn')
  expect(word('db:data/bifrost-postgres')).toBe('fail')    // backup failed
  // 8-3-metrics 2026-12-03: not ready was drawn as unknown ("can't be read") though it was read; it is warn
  expect(word('workload:ns/b')).toBe('warn')
  // STG 2026-12-03: two not-ready DaemonSets sat in DEVICES as if they were machines; they stand in Other alerts, still one item each
  expect(m.items.find(i => i.id === 'workload:ns/b')).toMatchObject({ stage: 'alerts', name: 'b' })
  expect(m.stages.map(s => s.id)).toContain('alerts')
  // STG 2026-12-03: three affinity-assistant-<hash> workloads (one per CI run) took three cells; one cell, a lamp each
  const ci = controlRoomOf({ ...input, workloads: { states: ['0a1b2c3d4e', '5f6a7b8c9d', 'abcdef0123'].map(h => ({ subject: `cicd/affinity-assistant-${h}`, state: { ready: 'not ready' } })) } } as never)
  const aa = ci.items.filter(i => i.id.startsWith('workload:'))
  expect(aa).toHaveLength(1)
  expect(aa[0]).toMatchObject({ id: 'workload:cicd/affinity-assistant', name: 'affinity-assistant · 3', stage: 'alerts', word: 'info' })  // a CI run's copy: routine
  // control: a workload with no ready state at all is the one that cannot be read
  const none = controlRoomOf({ ...input, workloads: { states: [{ subject: 'ns/c', state: {} }] } } as never)
  expect(none.items.find(i => i.id === 'workload:ns/c')?.word).toBe('unknown')
  expect(aa[0].lamps?.map(l => l.label)).toEqual(['affinity-assistant-0a1b2c3d4e', 'affinity-assistant-5f6a7b8c9d', 'affinity-assistant-abcdef0123'])
  expect(m.items.find(i => i.id === 'alert:TargetDown')?.plain).toBe('Some monitored targets are unreachable')
  // STG 2026-11-25: same-name alerts are one group, one lamp per instance (20 groups were 9 names)
  const two = controlRoomOf({ ...input, hardware: { ...hardware, content: { ...hardware.content, alerts: { source: 'a', alerts: [
    { id: 'KubePodNotReady|pod=a', name: 'KubePodNotReady', severity: 'warning', summary: 'x', at: null },
    { id: 'KubePodNotReady|pod=b', name: 'KubePodNotReady', severity: 'critical', summary: 'x', at: null, since: '2026-11-30T15:00:00Z' }] } } } as never })
  const kp = two.items.filter(i => i.id.startsWith('alert:'))
  // STG 2026-12-03: the evidence panel showed "critical since 2026-11-30T15:00:00Z"; the time reads on the operator's clock
  expect(kp[0].lamps?.[1].detail).toBe('critical since Nov 30, 09:00 CST')
  expect(kp.map(i => [i.name, i.word, i.lamps?.map(l => l.label)])).toEqual([['KubePodNotReady', 'fail', ['a', 'b']]])
  expect(m.items.some(i => i.name.startsWith('Watchdog'))).toBe(false) // info alerts are not findings
  expect(m.items.find(i => i.id === 'domain:plan')?.usedBy).toEqual(['domain:assembly'])
  expect(m.stages.map(s => s.id)).toEqual(['domains', 'ci', 'data', 'services', 'devices', 'alerts'])
})

// 决定 2026-12-02（写死清账第 8 条）: the Observability page retires into Signals. What it answered and Signals did not
// (Trade API, trade bus consumers, IB Gateway slots, network, monitoring stack, scrape targets, platform probes) is one
// lamp group each in Services, worded by the source; shapes as PROD answered on 2026-12-02.
it('words the services stage from the platform routes as they answer, and names Grafana from the cluster config', () => {
  const services: ControlRoomInput['services'] = { evidence: { 'svc:trade-api': ev('/api/v1/telemetry/overview?ns=bifrost-prod') }, raw: {
    env: 'prod',
    telemetry: { namespace: 'bifrost-prod', generated_at: at, metrics: [
      { id: 'api_request_rate', title: 'API request rate', unit: 'req/s', status: 'ok', points: [{ labels: { service: 'api-monitor' }, value: 0.25 }] },
      { id: 'api_error_rate', title: 'API 5xx error rate', status: 'empty', points: [] }] },
    bus: { environment: 'prod', label: 'Production', generated_at: at, reachability: 'degraded', detail: '',
      monitor: { reachability: 'degraded', detail: 'health lamp=yellow · blocked: ib_not_connected', health: { reachability: 'degraded' }, daemon: { reachability: 'degraded', self_check: 'degraded', block_reasons: ['ib_not_connected'] },
        socket: { ib_ingestor: { reachability: 'ok', detail: 'ok' } } as never, account_sync: { daemon_alive: true, reachability: 'ok' } },
      ops: { reachability: 'ok', detail: 'ok' }, ingest: { services: [], reachability: 'ok', detail: '' } },
    gateway: { summary: 'live', deployment: { namespace: 'data', name: 'ib-gateway', ready: '1/1', mode: 'live', reachability: 'ok' }, redis_reachability: 'ok',
      slots: [{ slot: 'host', account_id: 'a', status: 'connected', connected: true, reachability: 'ok' }, { slot: 'secondary', account_id: 'b', status: 'reconnecting', connected: false, reachability: 'degraded' }] },
    network: { probe_ok: true, devices_up: 6, devices_total: 6, summary: 'Probe OK · 6/6 devices online (100%)' },
    monitoring: { cluster_id: 'c', namespace: 'monitoring', layer_b_status: 'ready', reachability: 'ok', detail: 'all 3 ready', generated_at: at, grafana_url: 'http://grafana.lan/',
      components: [{ id: 'grafana', label: 'Grafana', kind: 'Deployment', name: 'g', ready: '1/1', status: 'Ready', reachability: 'ok', detail: 'Ready', phase: 'required' }] } as never,
    targets: { total: 40, down: [{ job: 'monitoring/smartctl', instance: '10.0.0.9:9633' }] },
  } }
  const m = controlRoomOf({ ...input, services })
  const it_ = (id: string) => m.items.find(i => i.id === id)
  expect(it_('svc:trade-api')?.name).toBe('Trade API')
  expect(it_('svc:trade-api')?.lamps?.map(l => [l.label, l.word])).toEqual([['API request rate', 'ok'], ['API 5xx error rate', 'unknown']])
  expect(it_('svc:trade-api')?.lamps?.[0].detail).toBe('api-monitor 0.25 req/s')
  expect(it_('svc:trade-bus')?.word).toBe('warn')                           // degraded is the source's word
  expect(it_('svc:ib-gateway')?.plain).toBe('secondary: reconnecting')
  expect(it_('svc:network')?.word).toBe('ok')
  expect(it_('svc:targets')?.lamps?.map(l => [l.label, l.word])).toEqual([['smartctl', 'warn']])
  expect(it_('svc:monitoring')?.links).toEqual([{ label: 'Grafana dashboards', href: 'http://grafana.lan/dashboards' }]) // from cluster config
  expect(it_('svc:self-health')?.word).toBe('unknown')                      // not read: said so, not dropped
})

it('reads as pending, not unknown, before the operations answer', () => {
  const m = controlRoomOf({ hardware })
  expect(m.items.find(i => i.id === '@domains')?.word).toBe('pending')
})

// 2026-12-03 STG signed out: Domain status said "could not be read" when the read was refused with 401; a signed-out read
// says it needs a signed-in viewer (status or the source's own words); other failures still say could not be read, and why.
it('says a signed-out read needs a signed-in viewer, not that it could not be read', () => {
  const refused = (detail: string, status?: number) => ({ hardware, operations: { raw: {} as never, evidence: { '@domains': [{ source: '/api/v1/catalog/status', receivedAt: at, outcome: 'error' as const, detail, status }] } } })
  const plain = (i: ControlRoomInput) => controlRoomOf(i).items.find(x => x.id === '@domains')?.plain
  expect(plain(refused('Error: viewer or reporter or operator or admin or agentd token required'))).toBe('The domain status: needs a signed-in viewer')
  expect(plain(refused('Error: request failed', 401))).toBe('The domain status: needs a signed-in viewer')
  expect(plain(refused('TypeError: Failed to fetch'))).toBe('The domain status could not be read: the source could not be reached')
  expect(plain(refused('something new'))).toBe('The domain status could not be read')  // control: an unclassified failure keeps the old line
})

/**
 * From the health overview to the lamp board by the system card named; on a ui whose first screen is the board (CI
 * runs ui's stable pin, which reaches 0.115.0 only after these tests are on main), the board is already there.
 * Drop the branch once the stable pin is at 0.115.0 or later.
 */
function toBoard(card: RegExp) {
  const open = screen.queryByRole('button', { name: card })
  if (open) fireEvent.click(open)
}

// 2026-12-06 (ISSUE-9): the first screen is the health overview; a system card opens the lamp board at its stage.
it('shows the health overview first, then the control room a system card away: what needs attention counted apart from what cannot be read', () => {
  const snapshot = { ...hardware, layerPanels: { domains: [], ci: [], data: [] }, controlRoom: controlRoomOf(input) }
  render(<RuntimeWorld snapshot={snapshot} frame={{ hrefs: { city: '#city', agents: '#collaboration', console: '#system' }, env: 'PROD' }}/>)
  // fail: node-b, infra CI, postgres; warn: node-a, olap, TargetDown, ns/b (read as not ready) → 7; unknown: station, python CI → 2
  const health = screen.queryByLabelText('System health')
  if (health) {
    expect(health.querySelector('.hv-verdict')?.textContent).toBe('3 down. 4 need a look; the rest is healthy.')
    expect(screen.getAllByRole('listitem').map(l => l.textContent ?? '')[0]).toMatch(/Down$/)
  }
  toBoard(/^Devices: /)
  expect(screen.getByRole('heading', { name: /need attention/ }).textContent).toBe('7 need attention')
  expect(screen.getByText("2 can't be read")).toBeTruthy()
  const lamps = screen.getAllByRole('listitem').map(l => l.textContent ?? '')
  expect(lamps[0]).toMatch(/^fail/)
  expect(lamps.some(l => /win11|assembly/.test(l))).toBe(false) // boundary stays off the annunciator
  expect(screen.getByText('no history read')).toBeTruthy() // the all-unread trend says unknown, draws no line
  // 2026-11-24 (ISSUE-9): one lamp group per module, one lamp per state; the red one is seen at once.
  const node = screen.getByRole('button', { name: 'node-a: warn' })
  expect([...node.querySelectorAll('.cr-l')].map(l => l.className)).toEqual(['cr-l cr-ok', 'cr-l cr-warn'])
  expect(screen.getByRole('button', { name: 'win11: boundary' }).querySelector('.cr-l.cr-boundary')).toBeTruthy()
  fireEvent.click(screen.getAllByRole('listitem')[0])
  expect(screen.getByLabelText('Signal evidence').textContent).toContain('SOURCE SAYS')
  fireEvent.click(screen.getByRole('button', { name: 'All signals' }))
  expect(screen.getByRole('button', { name: 'Overview' })).toBeTruthy()
})

// 2026-11-30 (箭10, PROD at 390): three alert groups all read "BifrostIBG…" and the two red ones sat at the bottom;
// the subject stays ("Disconnected" alone did not say what disconnected): only the shared first word goes.
it('puts a stage\'s red groups first and names alert groups by the words that tell them apart', () => {
  const alerts = [
    { id: 'TargetDown|job=a', name: 'TargetDown', severity: 'warning', summary: 'x', at: null },
    { id: 'BifrostIBGatewayIngestSilent|', name: 'BifrostIBGatewayIngestSilent', severity: 'warning', summary: 'x', at: null },
    { id: 'BifrostIBGatewayDisconnected|', name: 'BifrostIBGatewayDisconnected', severity: 'critical', summary: 'x', at: null },
    { id: 'BifrostIBGatewaySecondaryDisconnected|', name: 'BifrostIBGatewaySecondaryDisconnected', severity: 'warning', summary: 'x', at: null }]
  const m = controlRoomOf({ hardware: { ...hardware, content: { ...hardware.content, alerts: { source: 'a', alerts } } } as never })
  render(<RuntimeWorld snapshot={{ ...hardware, layerPanels: { domains: [], ci: [], data: [] }, controlRoom: m }} frame={{ hrefs: { city: '#city', agents: '#collaboration', console: '#system' }, env: 'PROD' }}/>)
  toBoard(/^Other alerts: /)
  const groups = [...document.querySelectorAll('.cr-stage')].find(s => /^other alerts/i.test(s.querySelector('h3')?.textContent ?? ''))!.querySelectorAll('.cr-group')
  expect([...groups].map(g => g.querySelector('.cr-gname')?.textContent)).toEqual(['IBGatewayDisconnected', 'TargetDown', 'IBGatewayIngestSilent', 'IBGatewaySecondaryDisconnected'])
  expect(groups[0].getAttribute('aria-label')).toBe('BifrostIBGatewayDisconnected: fail') // the full name stays
  // names with separators keep every word (win11 is a device: "win11-host" losing "win11-" would say less)
  expect(screen.getByRole('button', { name: 'win11: boundary' }).querySelector('.cr-gname')?.textContent).toBe('win11')
})

