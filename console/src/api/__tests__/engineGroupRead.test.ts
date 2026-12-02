import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { readThroughEngine, setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchClusterEvents } from '@/api/cluster'

afterEach(() => wire.read.mockReset())

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown, evidence: unknown[] = []) => ({ version: 1, model: 'infra', capturedAt: '2026-12-02T00:00:00Z', provenance: 'live', evidence, data })
const INFRA = { routes: [], listed: { infra: ['cluster', 'cluster.events'] } }

// 2026-12-02: Console views read through the UI engine where it serves the read; the platform directly only where none runs.
it('reads through the engine when it lists the read, and returns the platform answer it carries unchanged', async () => {
  setEngineLiveSnapshot(INFRA)
  const platform = vi.fn()
  wire.read.mockResolvedValue(json(envelope({ events: [{ reason: 'Pulled' }] })))
  const got = await fetchClusterEvents('bifrost-stg', 20)
  expect(got).toEqual({ events: [{ reason: 'Pulled' }] })
  expect(platform).not.toHaveBeenCalled()
  const url = new URL(String(wire.read.mock.calls[0][0]), 'http://x')
  expect(url.pathname).toBe('/engine/v1/infra')
  expect(Object.fromEntries(url.searchParams)).toEqual({ read: 'cluster.events', ns: 'bifrost-stg', limit: '20' })
})

it('fails with the engine reason, and never reads the platform, when the engine cannot answer or has no data', async () => {
  setEngineLiveSnapshot(INFRA)
  const platform = vi.fn()
  wire.read.mockResolvedValue(json({ error: 'upstream down' }, 502))
  await expect(readThroughEngine('infra', 'cluster', {}, platform)).rejects.toThrow(/engine unreachable: HTTP 502: upstream down/)
  wire.read.mockResolvedValue(json(envelope(null, [{ source: '/api/v1/cluster', outcome: 'error', receivedAt: 'x', detail: 'HTTP 503' }])))
  await expect(readThroughEngine('infra', 'cluster', {}, platform)).rejects.toThrow(/HTTP 503/)
  expect(platform).not.toHaveBeenCalled()
})

it('reads the platform directly where no engine runs, or the engine does not list the read', async () => {
  setEngineLiveSnapshot(null)
  const platform = vi.fn().mockResolvedValue({ ok: 1 })
  expect(await readThroughEngine('infra', 'cluster', {}, platform)).toEqual({ ok: 1 })
  setEngineLiveSnapshot(INFRA)
  expect(await readThroughEngine('infra', 'cluster.redis', {}, platform)).toEqual({ ok: 1 })
  expect(platform).toHaveBeenCalledTimes(2)
  expect(wire.read).not.toHaveBeenCalled()
})

it('asks the engine once which reads it serves when nothing loaded that yet (HTML page: no engine)', async () => {
  setEngineLiveSnapshot(undefined)
  wire.read.mockResolvedValue(new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }))
  const platform = vi.fn().mockResolvedValue('direct')
  expect(await Promise.all([readThroughEngine('infra', 'cluster', {}, platform), readThroughEngine('infra', 'cluster', {}, platform)])).toEqual(['direct', 'direct'])
  expect(wire.read).toHaveBeenCalledTimes(1)
  expect(wire.read.mock.calls[0][0]).toBe('/engine/v1/live')
})
