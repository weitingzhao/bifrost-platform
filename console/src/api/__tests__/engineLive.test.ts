import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { engineServes, fetchEngineLive, parseEngineLive } from '@/api/engineLive'

afterEach(() => wire.read.mockReset())

const live = { live: true, api: 'v1', reads: { routes: ['/engine/v1/communication', '/engine/v1/agents'], listed: { agents: ['laws', 'owner-issues'], catalog: ['seats'] } } }

// 2026-12-01 Console audit item 12: which environment has the engine is the engine's own word, not a table here.
it('reads which routes and ?read= names the engine serves', () => {
  const l = parseEngineLive(live)
  expect(engineServes(l, '/engine/v1/communication')).toBe(true)
  expect(engineServes(l, '/engine/v1/hardware')).toBe(false)
  expect(engineServes(l, '/engine/v1/agents', 'owner-issues')).toBe(true)
  expect(engineServes(l, '/engine/v1/agents', 'plan-step')).toBe(false)
  expect(engineServes(l, '/engine/v1/catalog', 'seats')).toBe(true)
})

// Engine line's rule (12-01): where no engine runs, nginx answers /engine/v1/live with its HTML page and 200.
it('takes an HTML page with status 200, or live other than true, as no engine', async () => {
  wire.read.mockResolvedValue(new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } }))
  expect(await fetchEngineLive()).toBeNull()
  wire.read.mockResolvedValue(new Response(JSON.stringify({ ...live, live: false }), { status: 200, headers: { 'content-type': 'application/json' } }))
  expect(await fetchEngineLive()).toBeNull()
  wire.read.mockResolvedValue(new Response(JSON.stringify(live), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } }))
  expect(engineServes(await fetchEngineLive(), '/engine/v1/agents', 'laws')).toBe(true)
  expect(wire.read.mock.calls[0][0]).toBe('/engine/v1/live')
})
