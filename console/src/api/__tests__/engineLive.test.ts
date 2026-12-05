import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { QueryClient } from '@tanstack/react-query'
import { ENGINE_LIVE_RETRY, engineDown, engineLiveQuery, engineLiveState, engineServes, fetchEngineLive, parseEngineLive } from '@/api/engineLive'

const delays = ENGINE_LIVE_RETRY.delaysMs, timeout = ENGINE_LIVE_RETRY.timeoutMs
beforeEach(() => { ENGINE_LIVE_RETRY.delaysMs = [0, 0, 0] })
afterEach(() => { wire.read.mockReset(); ENGINE_LIVE_RETRY.delaysMs = delays; ENGINE_LIVE_RETRY.timeoutMs = timeout })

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

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

// 2026-12-02 PROD engine observation (engine-prod-observation.md, risk 1): one failed live read put every view on the
// platform for 5 minutes, unsaid. No engine (404, nginx page) and an engine that does not answer are now apart.
it('takes 404 as no engine, and a 5xx, network error or timeout after retries as an engine that is down', async () => {
  wire.read.mockResolvedValue(json({ error: 'not found' }, 404))
  expect(await fetchEngineLive()).toBeNull()
  expect(wire.read).toHaveBeenCalledTimes(1)
  wire.read.mockReset()
  wire.read.mockResolvedValue(json({ error: 'bad gateway' }, 502))
  expect(await fetchEngineLive()).toEqual(engineDown('HTTP 502 (4 tries)'))
  expect(wire.read).toHaveBeenCalledTimes(4)
  wire.read.mockReset()
  wire.read.mockRejectedValue(new TypeError('Failed to fetch'))
  expect((await fetchEngineLive())?.down).toBe('Failed to fetch (4 tries)')
  wire.read.mockReset()
  ENGINE_LIVE_RETRY.delaysMs = []
  ENGINE_LIVE_RETRY.timeoutMs = 20
  wire.read.mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))))
  expect((await fetchEngineLive())?.down).toBe('no answer within 0.02 s')
})

// Same observation: a single failed try is retried, so a blip does not turn the engine down.
it('retries a failed live read and takes the engine answer that follows', async () => {
  wire.read.mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(json(live))
  expect(engineServes(await fetchEngineLive(), '/engine/v1/communication')).toBe(true)
  expect(wire.read).toHaveBeenCalledTimes(2)
})

// Same observation: a down engine keeps every read; the read fails with the engine's reason, never the platform.
it('names the four states and lets a down engine own every read, asked again in 30 s', () => {
  expect(engineLiveState(undefined)).toBe('loading')
  expect(engineLiveState(null)).toBe('absent')
  expect(engineLiveState(engineDown('HTTP 502'))).toBe('down')
  expect(engineLiveState(parseEngineLive(live))).toBe('live')
  expect(engineServes(engineDown('HTTP 502'), '/engine/v1/hardware')).toBe(true)
  expect(engineServes(engineDown('HTTP 502'), '/engine/v1/agents', 'plan-step')).toBe(true)
  expect(engineServes(null, '/engine/v1/hardware')).toBe(false)
  const client = new QueryClient()
  client.setQueryData(engineLiveQuery.queryKey, engineDown('HTTP 502'))
  const query = client.getQueryCache().find({ queryKey: engineLiveQuery.queryKey })!
  type Of = (q: typeof query) => unknown
  const stale = engineLiveQuery.staleTime as unknown as Of, every = engineLiveQuery.refetchInterval as unknown as Of
  expect([stale(query), every(query)]).toEqual([30_000, 30_000])
  client.setQueryData(engineLiveQuery.queryKey, parseEngineLive(live))
  expect([stale(query), every(query)]).toEqual([300_000, false])
})

// 2026-12-04: the engine lists what each read takes (reads.params); the parser keeps it, an engine without it parses as before.
it('keeps the parameters each read takes when the engine lists them', () => {
  expect(parseEngineLive({ live: true, reads: { routes: [], listed: {}, params: { agents: { 'ledger-lines': {}, 'ledger-line': { line: { pattern: '^x$', required: true }, days: { required: false } } } } } })?.params)
    .toEqual({ agents: { 'ledger-lines': {}, 'ledger-line': { line: { pattern: '^x$', required: true }, days: { required: false } } } })
  expect(parseEngineLive({ live: true, reads: { routes: [], listed: {} } })).toEqual({ routes: [], listed: {} })
})
