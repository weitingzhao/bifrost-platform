import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchOpenRegressions } from '@/api/regressions'
import { fetchBusContract, fetchBusWeekCounts } from '../busNextgen'
import { fetchBusReplay } from '../useBusStream'

afterEach(() => wire.read.mockReset())

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown) => ({ version: 1, model: 'bus', capturedAt: '2026-12-02T00:00:00Z', provenance: 'live', evidence: [], data })
const BUS = { routes: [], listed: { bus: ['contract', 'events', 'regressions', 'evaluation'] } }
const asked = (i: number) => {
  const url = new URL(String(wire.read.mock.calls[i][0]), 'http://x')
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) }
}

// 2026-12-02: Console views read through the UI engine where it serves the read; the platform directly only where none runs.
it('reads the bus group through the engine with only the params it allows, parsing the answer as before', async () => {
  setEngineLiveSnapshot(BUS)
  wire.read.mockResolvedValueOnce(json(envelope({ topics: [{ type: 'a' }] })))
  expect(await fetchBusContract()).toEqual({ topics: [{ type: 'a' }], subscriptions: [], clients: [] })
  expect(asked(0)).toEqual({ path: '/engine/v1/bus', query: { read: 'contract' } })

  wire.read.mockResolvedValueOnce(json(envelope({ events: [{ id: 'ev-1', time: '2026-12-02T01:00:00Z' }] })))
  wire.read.mockResolvedValueOnce(json(envelope({ events: [] })))
  const replay = await fetchBusReplay('2026-12-02T00:00:00.000Z', false)
  expect(replay.events.map(e => e.id)).toEqual(['ev-1'])
  expect(asked(1)).toEqual({ path: '/engine/v1/bus', query: { read: 'events', since: '2026-12-02T00:00:00.000Z', limit: '100', wait: '0', client: 'console' } })
  expect(asked(2).query.since).toBe('2026-12-02T01:00:00Z')

  wire.read.mockResolvedValueOnce(json(envelope({ regressions: [] })))
  expect(await fetchOpenRegressions('bifrost-platform')).toEqual([])
  expect(asked(3).query).toEqual({ read: 'regressions', repo: 'bifrost-platform', open: '1' })

  wire.read.mockResolvedValueOnce(json(envelope({ readings: [{ name: 'bus_events', labels: { type: 't', env: 'prod' }, value: 4, status: 'ok' }] })))
  expect((await fetchBusWeekCounts('prod')).counts.get('t')).toBe(4)
  expect(asked(4).query).toEqual({ read: 'evaluation', days: '7', name: 'bus_events' })
})
