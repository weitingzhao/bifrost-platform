import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { engineDown } from '@/api/engineLive'
import { SIGNAL_READS, signalQueryPath, signalSource } from '../signalSource'

afterEach(() => {
  wire.read.mockReset()
  setEngineLiveSnapshot(null)
})

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown, evidence: unknown[] = [{ source: '/x', outcome: 'read' }]) => ({ version: 1, model: 'm', capturedAt: '2026-12-05T00:00:00Z', provenance: 'live', evidence, data })
const listedOf = (): Record<string, string[]> => {
  const listed: Record<string, string[]> = {}
  for (const [group, read] of Object.values(SIGNAL_READS)) (listed[group] ??= []).push(read)
  return listed
}
const LIVE = { routes: [], listed: listedOf() }
const asked = (i: number) => {
  const url = new URL(String(wire.read.mock.calls[i][0]), 'http://x')
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) }
}

// 2026-12-05, 10-cockpit/I2 (ZONE-2): Signals read the platform direct for every route; a listed route now goes through the engine.
it('reads a listed route through the engine with the query as the read parameters, answering the platform JSON', async () => {
  setEngineLiveSnapshot(LIVE)
  wire.read.mockResolvedValueOnce(json(envelope({ states: [] })))
  expect(await signalSource('/api/v1/bus/states?type=cluster.workload.changed')).toEqual({ states: [] })
  expect(asked(0)).toEqual({ path: '/engine/v1/bus', query: { read: 'states', type: 'cluster.workload.changed' } })

  wire.read.mockResolvedValueOnce(json(envelope({ buses: [] })))
  await signalSource('/api/v1/satellite/bus-deep?env=prod')
  expect(asked(1)).toEqual({ path: '/engine/v1/infra', query: { read: 'satellite.bus-deep', env: 'prod' } })
})

// Positive control for the case above: the engine's keepErrorBody reads carry the platform's failure body as data, which
// must not read as an answer that went well (direct, authedFetch throws on a non-2xx).
it('throws on a failed keepErrorBody read as a direct read would, never returning the error body as data', async () => {
  setEngineLiveSnapshot(LIVE)
  wire.read.mockResolvedValueOnce(json(envelope({ error: 'gateway down' }, [{ source: '/api/v1/plugins/ib-gateway/status', outcome: 'error', status: 503, detail: 'HTTP 503' }])))
  await expect(signalSource('/api/v1/plugins/ib-gateway/status')).rejects.toThrow()
  expect(asked(0).query).toEqual({ read: 'ib-gateway.status' })
})

it('reads a route the engine does not list direct, with an engine running', async () => {
  setEngineLiveSnapshot(LIVE)
  wire.read.mockResolvedValueOnce(json({ points: [] }))
  await signalSource('/api/v1/telemetry/alerts')
  expect(asked(0)).toEqual({ path: '/api/v1/telemetry/alerts', query: {} })
})

// 2026-12-05, 10-cockpit/I2: Signals sent their own PromQL to the platform; they now name a query the engine holds.
it('reads a named query through the engine, and with no engine serving it fails without sending PromQL anywhere', async () => {
  setEngineLiveSnapshot({ ...LIVE, listed: { ...LIVE.listed, infra: [...LIVE.listed.infra, 'telemetry.query'] } })
  wire.read.mockResolvedValueOnce(json(envelope({ points: [{ value: 2 }] })))
  expect(await signalSource(signalQueryPath('memory', 30))).toEqual({ points: [{ value: 2 }] })
  expect(asked(0)).toEqual({ path: '/engine/v1/infra', query: { read: 'telemetry.query', q: 'memory', offset: '30' } })

  setEngineLiveSnapshot(LIVE)
  await expect(signalSource(signalQueryPath('cpu'))).rejects.toThrow(/needs the UI engine/)
  setEngineLiveSnapshot(null)
  await expect(signalSource(signalQueryPath('cpu'))).rejects.toThrow(/needs the UI engine/)
  expect(wire.read).toHaveBeenCalledTimes(1)
})

// 2026-12-05, 10-cockpit/I2: catalog/status and ci/domains were read direct although the engine passes both through.
it('reads domain status and the package graph on the engine routes that pass them through, direct where none runs', async () => {
  setEngineLiveSnapshot({ ...LIVE, routes: ['/engine/v1/domains', '/engine/v1/techtree'] })
  wire.read.mockResolvedValueOnce(json(envelope({ domains: [] }))).mockResolvedValueOnce(json(envelope({ edges: [] })))
  expect(await signalSource('/api/v1/catalog/status')).toEqual({ domains: [] })
  expect(await signalSource('/api/v1/ci/domains?repo=bifrost-platform')).toEqual({ edges: [] })
  expect([asked(0), asked(1)]).toEqual([{ path: '/engine/v1/domains', query: {} }, { path: '/engine/v1/techtree', query: { repo: 'bifrost-platform' } }])

  setEngineLiveSnapshot(null)
  wire.read.mockResolvedValueOnce(json({ domains: [] }))
  await signalSource('/api/v1/catalog/status')
  expect(asked(2).path).toBe('/api/v1/catalog/status')
})

it('reads the platform direct where no engine runs', async () => {
  wire.read.mockResolvedValueOnce(json({ contract: [] }))
  await signalSource('/api/v1/bus/contract')
  expect(asked(0).path).toBe('/api/v1/bus/contract')
})

it('fails with the engine reason when the engine is down, and asks the platform nothing', async () => {
  setEngineLiveSnapshot(engineDown('HTTP 503'))
  wire.read.mockRejectedValueOnce(new TypeError('fetch failed'))
  await expect(signalSource('/api/v1/self-health')).rejects.toThrow(/self-health \(engine\)/)
  expect(wire.read).toHaveBeenCalledTimes(1)
  expect(asked(0).path).toBe('/engine/v1/infra')
})
