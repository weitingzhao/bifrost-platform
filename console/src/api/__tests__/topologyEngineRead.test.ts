import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { fetchTopology } from '@/api/core'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'

afterEach(() => {
  wire.read.mockReset()
  setEngineLiveSnapshot(null)
})

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown, evidence: unknown[] = []) => ({ version: 1, model: 'infra', capturedAt: '2026-12-02T00:00:00Z', provenance: 'live', evidence, data })
const TOPOLOGY = { label: 'Production', nodes: [{ id: 'n1', detail: 'written by the engine' }], edges: [] }
const asked = (i: number) => {
  const url = new URL(String(wire.read.mock.calls[i][0]), 'http://x')
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) }
}

// 2026-12-02: the engine writes the topology's node and edge detail (engine b606547) so the platform can drop its own.
it('reads the topology through the engine when it lists infra/topology', async () => {
  setEngineLiveSnapshot({ routes: [], listed: { infra: ['topology'] } })
  wire.read.mockResolvedValueOnce(json(envelope(TOPOLOGY)))
  expect(await fetchTopology('prod')).toEqual(TOPOLOGY)
  expect(asked(0)).toEqual({ path: '/engine/v1/infra', query: { read: 'topology', env: 'prod' } })
})

it('says the engine could not read rather than falling back to the platform', async () => {
  setEngineLiveSnapshot({ routes: [], listed: { infra: ['topology'] } })
  wire.read.mockResolvedValueOnce(json(envelope(null, [{ source: '/api/v1/topology', outcome: 'error', detail: 'HTTP 502' }])))
  await expect(fetchTopology('stg')).rejects.toThrow('topology (engine): ')
  expect(wire.read).toHaveBeenCalledTimes(1)
})

it('reads the platform directly where no engine runs', async () => {
  wire.read.mockResolvedValueOnce(json(TOPOLOGY))
  expect(await fetchTopology('stg')).toEqual(TOPOLOGY)
  expect(asked(0)).toEqual({ path: '/api/v1/topology', query: { env: 'stg' } })
})
