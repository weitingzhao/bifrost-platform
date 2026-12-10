import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import progressFixture from '@/api/__fixtures__/agentrt-progress.stg.json'
import { parseRuntimeProgress } from '@/api/agentRuntime'
import alertsFixture from './fixtures/telemetry-alerts.prod.json'
import evidenceFixture from './fixtures/standby-evidence.prod.json'

/** The real hook, with the network replaced: what each source's failure does to the verdict and the one count. */
const api = vi.hoisted(() => ({
  alerts: vi.fn(), nodes: vi.fn(), promql: vi.fn(), targets: vi.fn(), pipelines: vi.fn(), runs: vi.fn(), window: vi.fn(), records: vi.fn(), goal: vi.fn(),
  backup: vi.fn(async () => ({ fresh: true, max_age_hours: 26 })),
  plugin: { reach: 'ok' as 'ok' | 'unknown', loading: false },
  probeEnabled: [] as boolean[],
}))
vi.mock('@/api/telemetry', () => ({ fetchTelemetryAlerts: api.alerts, fetchTelemetryTargets: api.targets, fetchNamedQuery: api.promql }))
vi.mock('@/domains/foundation/backup/api', () => ({ fetchClusterPostgresBackupStatus: api.backup }))
vi.mock('@/api/cluster', () => ({ fetchClusterNodes: api.nodes,
  fetchDataFreshness: vi.fn(async () => ({ databases: [], fresh_threshold_days: 3, stale_threshold_days: 7 })) }))
vi.mock('@/api/delivery', () => ({ fetchDeliveryPipelines: api.pipelines, fetchPipelineRuns: api.runs, fetchReleaseWindow: api.window }))
vi.mock('@/api/releases', () => ({ fetchReleaseRecords: api.records }))
vi.mock('@/api/client', async importOriginal => ({ ...(await importOriginal<object>()), operatorToken: () => 'token' }))
vi.mock('@/api/agentRuntimeGoals', () => ({ fetchRuntimeGoal: api.goal }))
vi.mock('@/api/researchEngine', async importOriginal => ({ ...(await importOriginal<object>()), fetchOrchestrationStatus: vi.fn(async () => ({ ok: true, data: { verdict: 'healthy', job_name: 'x', overdue: false, detail: '' } })) }))
vi.mock('@/api/marketDataPlugin', async importOriginal => ({ ...(await importOriginal<object>()), fetchMarketStatus: vi.fn(async () => ({ ok: true, session: '2026-10-16', freshness_summary: [{ dimension: 'stock_daily', last_run_at: '2026-10-16T21:05:00Z', due_at: null, late: false }] })) }))
vi.mock('@/api/plugins', () => ({ usePlugins: (enabled = true) => {
  api.probeEnabled.push(enabled)
  return { list: [{ id: 'ib-gateway', name: 'IB Gateway', repo: 'r', status_path: '/s', ...api.plugin }], error: null, refetch: () => {} }
} }))
const runtime = parseRuntimeProgress(progressFixture)
// The board's document, when a test publishes one.
const boardDoc = vi.hoisted(() => ({ value: undefined as unknown }))
vi.mock('@/pages/shell/needs-you/useNeedsYou', () => ({ useNeedsYou: () => ({
  count: { state: 'known', count: 0 }, openCount: { state: 'known', count: 0 }, decisionItems: [], silentItems: [], decide: [], openQuestions: [], runtimeItems: [],
  recentCount: { state: 'known', count: 0 }, runtimeQuery: { data: runtime, isError: false, isPaused: false }, progressQuery: { data: boardDoc.value }, query: { dataUpdatedAt: 0 },
}) }))

const { useOwnerConsole } = await import('../useOwnerConsole')
const { yoursNavBadge } = await import('../ownerModel')

function run(blocks: { system: boolean; work: boolean; chief: boolean; services?: boolean } = { system: false, work: false, chief: false }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { client, ...renderHook(() => useOwnerConsole(blocks), { wrapper }) }
}
const ready = (name: string, ip: string, mode?: 'standby') => ({ name, status: mode ? 'NotReady' : 'Ready', internal_ip: ip, elastic_mode: mode, roles: '', version: '', reachability: 'ok' })

beforeEach(() => {
  for (const f of [api.alerts, api.nodes, api.promql, api.targets, api.pipelines, api.runs, api.window, api.records, api.goal]) f.mockReset()
  api.backup.mockClear()
  api.probeEnabled = []
  api.plugin = { reach: 'ok', loading: false }
  api.alerts.mockResolvedValue({ alerts: [] })
  api.nodes.mockResolvedValue({ nodes: [ready('ubt-k3s-02', '192.168.10.70')] })
  api.window.mockResolvedValue({ open: false })
  api.pipelines.mockResolvedValue({ pipelines: [{ name: 'bifrost-deliver-platform' }] })
  api.runs.mockResolvedValue({ runs: [] })
  api.records.mockResolvedValue({ status: { rule_list: [{ match: { pipeline: 'bifrost-deliver-platform' }, lane: 'platform', env: 'stg', deploys: true }] }, records: [] })
  api.goal.mockResolvedValue({ mission: { goal: 'Add a comment' }, tasks: [], events: [] })
})

afterEach(() => { onlineManager.setOnline(true); vi.unstubAllGlobals(); boardDoc.value = undefined })

describe('useOwnerConsole', () => {
  it('nothing waiting and every source read: Nothing needs you', async () => {
    const { result } = run()
    await waitFor(() => expect(result.current.verdict.headline).toBe('Nothing needs you'))
    expect(yoursNavBadge(result.current.yours)).toBeUndefined()
  })

  it('alerts that cannot be read make Yours unknown, never nothing (review 221 A1)', async () => {
    api.alerts.mockRejectedValue(new Error('HTTP 503'))
    const { result } = run()
    await waitFor(() => expect(result.current.verdict.tone).toBe('unknown'))
    expect(result.current.yours).toEqual({ state: 'unknown', reason: 'Alerts could not be read: HTTP 503' })
    expect(yoursNavBadge(result.current.yours)).toMatchObject({ text: '?', tone: 'unknown' })
  })

  it('alerts read once and then failing are unknown too, not the last answer', async () => {
    const { result, client } = run()
    await waitFor(() => expect(result.current.verdict.headline).toBe('Nothing needs you'))
    api.alerts.mockRejectedValue(new Error('HTTP 502'))
    await client.refetchQueries({ queryKey: ['telemetry', 'alerts'] })
    await waitFor(() => expect(result.current.verdict.tone).toBe('unknown'))
  })

  it('reads business probes only in Services and backup summaries only in System; the verdict reads on regardless (review 226 B-226-2)', async () => {
    const away = run({ system: false, work: true, chief: false })
    await waitFor(() => expect(away.result.current.verdict.headline).toBe('Nothing needs you'))
    expect(api.backup).not.toHaveBeenCalled()
    expect(api.probeEnabled.length).toBeGreaterThan(0)
    expect(api.probeEnabled.every(e => e === false)).toBe(true)
    away.unmount()
    api.probeEnabled = []
    const system = run({ system: true, services: false, work: false, chief: false })
    await waitFor(() => expect(api.backup).toHaveBeenCalled())
    expect(api.probeEnabled.every(e => e === false)).toBe(true)
    await waitFor(() => expect(system.result.current.tiles.find(t => t.name === 'Backups')?.tone).toBe('ok'))
    system.unmount()
    api.probeEnabled = []
    api.backup.mockClear()
    run({ system: false, services: true, work: false, chief: false })
    await waitFor(() => expect(api.probeEnabled.length).toBeGreaterThan(0))
    expect(api.probeEnabled.every(e => e === true)).toBe(true)
    expect(api.backup).not.toHaveBeenCalled()
  })

  // 决定 2026-11-19: the IB slot without TWS is a notice, not work waiting on the Owner.
  it('does not count the IB slot without TWS as his once the alerts are read', async () => {
    api.alerts.mockResolvedValue({ alerts: alertsFixture.alerts })
    const { result } = run()
    await waitFor(() => expect(result.current.alerts?.worth.some(r => r.title === 'IB secondary slot has no TWS session')).toBe(true))
    expect(result.current.yours).toEqual({ state: 'known', count: 0 })
    expect(yoursNavBadge(result.current.yours)?.text ?? '').not.toBe('1')
  })

  it('a run list that cannot be read is reported, so the lane never says nothing is delivering (review 221 A6)', async () => {
    api.runs.mockRejectedValue(new Error('HTTP 500'))
    const { result } = run({ system: false, work: true, chief: false })
    await waitFor(() => expect(result.current.runsError).toBe('HTTP 500'))
    expect(result.current.lane.state).toBe('free')
  })

  it('a run list paused offline is unread, even with a good answer before it (review 222 A-R3)', async () => {
    const { result, client } = run({ system: false, work: true, chief: false })
    await waitFor(() => expect(result.current.runsRead).toBe(true))
    onlineManager.setOnline(false)
    void client.refetchQueries({ queryKey: ['delivery', 'runs', 'bifrost-deliver-platform'] })
    await waitFor(() => expect(result.current.runsRead).toBe(false))
    expect(result.current.runsError).toBe('offline')
  })

  it('opened offline, the run lists are unread, not empty', async () => {
    onlineManager.setOnline(false)
    const { result } = run({ system: false, work: true, chief: false })
    await waitFor(() => expect(result.current.runsError).toBe('offline'))
    expect(result.current.runsRead).toBe(false)
    expect(result.current.inFlight).toEqual([])
  })

  it('reads release runs only while Work is shown', async () => {
    const { result } = run()
    await waitFor(() => expect(result.current.verdict.headline).toBe('Nothing needs you'))
    expect(api.pipelines).not.toHaveBeenCalled()
    expect(api.records).not.toHaveBeenCalled()
  })

  it('a plugin whose latest read failed is Unknown, not its last OK (review 221 A7)', async () => {
    api.plugin = { reach: 'unknown', loading: false }
    const { result } = run()
    await waitFor(() => expect(result.current.tiles[1]).toMatchObject({ name: 'Plugins', state: 'Unknown' }))
  })

  // 2026-12-09 (TD-590): the tile took its session from a cached report and stayed on the day before all evening.
  it('counts the feeds for the session their own read names', async () => {
    const { result } = run({ system: false, work: false, chief: false, services: true })
    await waitFor(() => expect(result.current.tiles[0]).toMatchObject({ name: 'Market data', figure: '1/1 for session', detail: 'feeds that ran for session 2026-10-16' }))
  })

  it('with a node on standby, the cluster\'s evidence moves its alerts to noise; without it they stay', async () => {
    api.alerts.mockResolvedValue({ alerts: alertsFixture.alerts })
    api.nodes.mockResolvedValue({ nodes: [ready('ubt-k3s-02', '192.168.10.70'), ready('gpu-server', '192.168.10.60', 'standby')] })
    api.promql.mockImplementation(async (q: string) => ({ query: q, points: q === 'pods.on.nodes' ? evidenceFixture.pods : evidenceFixture.gaps }))
    api.targets.mockResolvedValue({ active_targets: evidenceFixture.targets })
    const read = run()
    await waitFor(() => expect(read.result.current.alerts?.noise).toBe(12)) // watchdog not counted (alertCount, 2026-11-23)
    expect(read.result.current.standbyEvidence).toBe('read')
    // 2026-12-05, 10-cockpit/I92: the evidence is the engine's named queries: the standby node's pods by name, and each
    // DaemonSet's unavailable plus mis-scheduled pods (review 222 A-R1).
    expect(api.promql).toHaveBeenCalledWith('pods.on.nodes', ['gpu-server'])
    expect(api.promql).toHaveBeenCalledWith('daemonsets.gaps')

    api.targets.mockRejectedValue(new Error('HTTP 504'))
    const unread = run()
    await waitFor(() => expect(unread.result.current.standbyEvidence).toBe('unread'))
    await waitFor(() => expect(unread.result.current.alerts?.noise).toBe(1))
  })
})
