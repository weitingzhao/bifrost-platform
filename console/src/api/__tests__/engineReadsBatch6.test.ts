import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))
vi.mock('@/api/client', async original => ({ ...(await original<typeof import('@/api/client')>()), authedFetch: (_l: string, path: string, init?: RequestInit) => wire.read(path, init) }))

import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchEnvironments } from '@/api/environmentRegistryLoad'
import { fetchPluginList } from '@/api/plugins'
import { fetchIbGatewaySelfHeal, fetchNetworkDevices } from '@/api/network'
import { fetchLineage } from '@/api/lineage'
import { fetchQueue, fetchRunning, fetchUnreleased } from '@/pages/shell/release/releaseReportReads'

const fetchDeliveryReport = { running: fetchRunning, queue: fetchQueue, unreleased: fetchUnreleased }

/*
 * 2026-12-02: the engine (3f33b45 and later) lists these reads: infra environments, plugins, ib-gateway.self-heal and the
 * six network reads; delivery released, unreleased and ready-queue; agents lineage. Each goes through the engine where
 * its live answer lists the read, and fails as not served where it does not (10-cockpit/I92).
 */

afterEach(() => wire.read.mockReset())

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown, evidence: unknown[] = []) => ({ version: 1, model: 'x', capturedAt: '2026-12-02T00:00:00Z', provenance: 'live', evidence, data })
const LIVE = { routes: [], listed: {
  infra: ['environments', 'plugins', 'ib-gateway.self-heal', 'network.devices'],
  delivery: ['released', 'unreleased', 'ready-queue'],
  agents: ['lineage'],
} }
const asked = (i: number) => {
  const url = new URL(String(wire.read.mock.calls[i][0]), 'http://x')
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) }
}

const ENV = { environments: [{ id: 'stg', label: 'Staging', namespace: 'bifrost-stg' }] }
const PLUGINS = { plugins: [{ id: 'ib-gateway', name: 'IB Gateway' }] }
const HEAL = { enabled: true }
const LINEAGE = { threads: [], commits: [] }

it('reads each listed infra and agents read through the engine with its parameters', async () => {
  setEngineLiveSnapshot(LIVE)
  wire.read.mockResolvedValueOnce(json(envelope(ENV)))
  expect(await fetchEnvironments()).toEqual(ENV.environments)
  expect(asked(0)).toEqual({ path: '/engine/v1/infra', query: { read: 'environments' } })

  wire.read.mockResolvedValueOnce(json(envelope(PLUGINS)))
  await fetchPluginList()
  expect(asked(1)).toEqual({ path: '/engine/v1/infra', query: { read: 'plugins' } })

  wire.read.mockResolvedValueOnce(json(envelope(HEAL)))
  expect(await fetchIbGatewaySelfHeal()).toEqual(HEAL)
  expect(asked(2)).toEqual({ path: '/engine/v1/infra', query: { read: 'ib-gateway.self-heal' } })

  wire.read.mockResolvedValueOnce(json(envelope(LINEAGE)))
  expect(await fetchLineage(14, true, true)).toEqual(LINEAGE)
  expect(asked(3)).toEqual({ path: '/engine/v1/agents', query: { read: 'lineage', days: '14', refresh: 'true', graph: 'true' } })
  wire.read.mockResolvedValueOnce(json(envelope(LINEAGE)))
  await fetchLineage(7)
  expect(asked(4)).toEqual({ path: '/engine/v1/agents', query: { read: 'lineage', days: '7' } })
})

// 2026-12-05, 10-cockpit/I92 (ZONE-2): with no engine these read the platform directly; now each fails as not served.
it('fails as not served, with no platform request, where no engine runs', async () => {
  setEngineLiveSnapshot(null)
  await expect(fetchEnvironments()).rejects.toThrow('environments (engine): not served by the engine')
  await expect(fetchPluginList()).rejects.toThrow('plugins (engine): not served by the engine')
  await expect(fetchIbGatewaySelfHeal()).rejects.toThrow('ib-gateway.self-heal (engine): not served by the engine')
  await expect(fetchLineage(14, false, true)).rejects.toThrow('lineage (engine): not served by the engine')
  expect(wire.read).not.toHaveBeenCalled()
})

it('fails with the engine reason, never the platform, when the engine has no answer for a listed read', async () => {
  setEngineLiveSnapshot(LIVE)
  wire.read.mockResolvedValueOnce(json(envelope(null, [{ source: '/api/v1/plugins/ib-gateway/self-heal', outcome: 'error', receivedAt: 'x', status: 503, detail: 'HTTP 503' }])))
  await expect(fetchIbGatewaySelfHeal()).rejects.toThrow('ib-gateway.self-heal (engine): HTTP 503')
  expect(wire.read).toHaveBeenCalledTimes(1)
})

it('keeps a network read\'s failure body with the platform status the engine evidence carries', async () => {
  setEngineLiveSnapshot(LIVE)
  wire.read.mockResolvedValueOnce(json(envelope({ error: 'controller offline' }, [{ source: '/api/v1/network/devices', outcome: 'error', receivedAt: 'x', status: 503, detail: 'HTTP 503' }])))
  expect(await fetchNetworkDevices()).toMatchObject({ error: 'controller offline' })
  expect(asked(0)).toEqual({ path: '/engine/v1/infra', query: { read: 'network.devices' } })
})

it('reads the release report\'s three delivery reads through the engine, and fails as not served where none runs', async () => {
  setEngineLiveSnapshot(LIVE)
  wire.read.mockResolvedValueOnce(json(envelope({ running: [{ deliverable: 'platform' }] })))
  wire.read.mockResolvedValueOnce(json(envelope({ repos: [{ repo: 'bifrost-platform', waiting: [], on_main: [] }] })))
  wire.read.mockResolvedValueOnce(json(envelope({ repo: 'bifrost-platform', count: 2 })))
  const signal = new AbortController().signal
  expect(await fetchDeliveryReport.running(signal)).toEqual([{ deliverable: 'platform' }])
  expect(await fetchDeliveryReport.queue(signal)).toEqual([{ repo: 'bifrost-platform', waiting: [], on_main: [] }])
  expect(await fetchDeliveryReport.unreleased('bifrost-platform', signal)).toEqual({ repo: 'bifrost-platform', count: 2 })
  expect([0, 1, 2].map(i => asked(i))).toEqual([
    { path: '/engine/v1/delivery', query: { read: 'released' } },
    { path: '/engine/v1/delivery', query: { read: 'ready-queue' } },
    { path: '/engine/v1/delivery', query: { read: 'unreleased', repo: 'bifrost-platform' } },
  ])
  // 2026-12-05, 10-cockpit/I92 (ZONE-2): with no engine these read the platform directly; now they fail as not served.
  setEngineLiveSnapshot(null)
  await expect(fetchDeliveryReport.running(signal)).rejects.toThrow('released (engine): not served by the engine')
  await expect(fetchDeliveryReport.queue(signal)).rejects.toThrow('ready-queue (engine): not served by the engine')
  await expect(fetchDeliveryReport.unreleased('r', signal)).rejects.toThrow('unreleased (engine): not served by the engine')
  expect(wire.read).toHaveBeenCalledTimes(3)
})
