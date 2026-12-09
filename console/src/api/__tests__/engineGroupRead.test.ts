import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { readRouteThroughEngine, readThroughEngine, responseThroughEngine, setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchClusterEvents } from '@/api/cluster'
import { fetchNetworkStatus } from '@/api/network'
import { fetchMatrix } from '@/api/core'

import { ENGINE_LIVE_RETRY } from '@/api/engineLive'

const delays = ENGINE_LIVE_RETRY.delaysMs
beforeEach(() => { ENGINE_LIVE_RETRY.delaysMs = [0, 0, 0] })
afterEach(() => { wire.read.mockReset(); ENGINE_LIVE_RETRY.delaysMs = delays })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown, evidence: unknown[] = []) => ({ version: 1, model: 'infra', capturedAt: '2026-12-02T00:00:00Z', provenance: 'live', evidence, data })
const INFRA = { routes: [], listed: { infra: ['cluster', 'cluster.events', 'network.status', 'ib-gateway.status', 'matrix'] } }

// 2026-12-02: Console views read through the UI engine where it serves the read.
it('reads through the engine when it lists the read, and returns the platform answer it carries unchanged', async () => {
  setEngineLiveSnapshot(INFRA)
  wire.read.mockResolvedValue(json(envelope({ events: [{ reason: 'Pulled' }] })))
  const got = await fetchClusterEvents('bifrost-stg', 20)
  expect(got).toEqual({ events: [{ reason: 'Pulled' }] })
  const url = new URL(String(wire.read.mock.calls[0][0]), 'http://x')
  expect(url.pathname).toBe('/engine/v1/infra')
  expect(Object.fromEntries(url.searchParams)).toEqual({ read: 'cluster.events', ns: 'bifrost-stg', limit: '20' })
})

it('fails with the engine reason when the engine cannot answer or has no data', async () => {
  setEngineLiveSnapshot(INFRA)
  wire.read.mockResolvedValue(json({ error: 'upstream down' }, 502))
  // 2026-12-02 PROD engine observation: the shared words for an engine that does not answer are now "UI engine not reached" (were "engine unreachable").
  await expect(readThroughEngine('infra', 'cluster', {})).rejects.toThrow(/UI engine not reached: HTTP 502: upstream down/)
  wire.read.mockResolvedValue(json(envelope(null, [{ source: '/api/v1/cluster', outcome: 'error', receivedAt: 'x', detail: 'HTTP 503' }])))
  await expect(readThroughEngine('infra', 'cluster', {})).rejects.toThrow(/HTTP 503/)
  expect(wire.read.mock.calls.every(c => String(c[0]).startsWith('/engine/'))).toBe(true)
})

// 2026-12-05, 10-cockpit/I92 (ZONE-2): a read the engine did not list, or every read where no engine ran, read the
// platform directly; PROD and STG both run an engine that lists every read the Console makes, so that path only hid a
// missing read. It now fails saying the engine does not serve it, and no platform request is made.
it('fails as not served, and makes no platform request, where no engine runs or the engine does not list the read', async () => {
  setEngineLiveSnapshot(null)
  await expect(readThroughEngine('infra', 'cluster', {})).rejects.toThrow('cluster (engine): not served by the engine')
  await expect(responseThroughEngine('infra', 'network.status', {})).rejects.toThrow('network.status (engine): not served by the engine')
  await expect(readRouteThroughEngine('/engine/v1/techtree', { repo: 'bifrost-platform' })).rejects.toThrow('/engine/v1/techtree (engine): not served by the engine')
  setEngineLiveSnapshot(INFRA)
  await expect(readThroughEngine('infra', 'cluster.redis', {})).rejects.toThrow('cluster.redis (engine): not served by the engine')
  await expect(responseThroughEngine('infra', 'network.sla', {})).rejects.toThrow('network.sla (engine): not served by the engine')
  await expect(readRouteThroughEngine('/engine/v1/techtree', {})).rejects.toThrow('/engine/v1/techtree (engine): not served by the engine')
  expect(wire.read).not.toHaveBeenCalled()
})

it('asks the engine once which reads it serves when nothing loaded that yet (HTML page: no engine)', async () => {
  setEngineLiveSnapshot(undefined)
  wire.read.mockResolvedValue(new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }))
  const both = await Promise.allSettled([readThroughEngine('infra', 'cluster', {}), readThroughEngine('infra', 'cluster', {})])
  expect(both.map(r => r.status)).toEqual(['rejected', 'rejected'])
  expect(wire.read).toHaveBeenCalledTimes(1)
  expect(wire.read.mock.calls[0][0]).toBe('/engine/v1/live')
})

// 2026-12-02: Console views read through the UI engine where it serves the read.
it('rebuilds the platform Response from the envelope for a read whose failure body the page shows', async () => {
  setEngineLiveSnapshot(INFRA)
  wire.read.mockResolvedValue(json(envelope({ reachable: true, sites: 2 }, [{ source: '/api/v1/network/status', outcome: 'read', receivedAt: 'x' }])))
  const ok = await responseThroughEngine('infra', 'network.status', {})
  expect(ok.status).toBe(200)
  expect(await ok.json()).toEqual({ reachable: true, sites: 2 })

  wire.read.mockResolvedValue(json(envelope({ error: 'unifi down' }, [{ source: '/api/v1/network/status', outcome: 'error', receivedAt: 'x', detail: 'HTTP 503' }])))
  const kept = await responseThroughEngine('infra', 'network.status', {})
  expect(kept.ok).toBe(false)
  expect(kept.status).toBe(503)
  expect(await kept.json()).toEqual({ error: 'unifi down' })

  wire.read.mockResolvedValue(json(envelope({ error: 'no gateway' }, [{ source: '/api/v1/plugins/ib-gateway/status', outcome: 'error', receivedAt: 'x' }])))
  expect((await responseThroughEngine('infra', 'ib-gateway.status', {})).status).toBe(502)
})

it('throws with the engine reason when the engine cannot answer or the failed read kept no body', async () => {
  setEngineLiveSnapshot(INFRA)
  wire.read.mockResolvedValue(json({ error: 'upstream down' }, 502))
  await expect(responseThroughEngine('infra', 'network.status', {})).rejects.toThrow(/UI engine not reached: HTTP 502: upstream down/)
  wire.read.mockResolvedValue(json(envelope(null, [{ source: '/api/v1/network/status', outcome: 'error', receivedAt: 'x', detail: 'platform unreachable: timed out' }])))
  await expect(responseThroughEngine('infra', 'network.status', {})).rejects.toThrow(/platform unreachable: timed out/)
})

it('keeps the fetcher parsing: a kept failure body reads as unreachable with its error, and env goes as a parameter', async () => {
  setEngineLiveSnapshot(INFRA)
  wire.read.mockResolvedValue(json(envelope({ error: 'unifi down' }, [{ source: '/api/v1/network/status', outcome: 'error', receivedAt: 'x', detail: 'HTTP 503' }])))
  expect(await fetchNetworkStatus()).toMatchObject({ reachable: false, error: 'unifi down' })
  wire.read.mockResolvedValue(json(envelope({ env: 'stg', rows: [] })))
  expect(await fetchMatrix('stg')).toEqual({ env: 'stg', rows: [] })
  const url = new URL(String(wire.read.mock.calls[1][0]), 'http://x')
  expect(Object.fromEntries(url.searchParams)).toEqual({ read: 'matrix', env: 'stg' })
})

// 2026-12-02 (engine 3f33b45 lists them): the kept failure body's status is the evidence's own field, not the detail's words.
it('takes a kept failure body\'s status from the evidence', async () => {
  setEngineLiveSnapshot(INFRA)
  wire.read.mockResolvedValue(json(envelope({ error: 'gateway down' }, [{ source: '/api/v1/plugins/ib-gateway/status', outcome: 'error', receivedAt: 'x', status: 504, detail: 'gateway answered badly' }])))
  const r = await responseThroughEngine('infra', 'ib-gateway.status', {})
  expect(r.status).toBe(504)
  expect(await r.json()).toEqual({ error: 'gateway down' })
})

// 2026-12-02 PROD engine observation (risk 1): a live read that gets no answer is an engine that is down, not no
// engine: the grouped read goes to the engine and fails with its reason, and the platform is not read in its place.
it('takes a live read with no answer as a down engine and never reads the platform instead', async () => {
  setEngineLiveSnapshot(undefined)
  wire.read.mockResolvedValue(json({ error: 'bad gateway' }, 502))
  await expect(readThroughEngine('infra', 'cluster', {})).rejects.toThrow(/cluster \(engine\): UI engine not reached: HTTP 502/)
  expect(wire.read.mock.calls.map(c => String(c[0]).split('?')[0])).toEqual([...Array(4).fill('/engine/v1/live'), '/engine/v1/infra'])
})

// 2026-12-04 PROD, needs-owner: the engine's questions read passes the viewer's X-Bifrost-Session on to the platform,
// and the brief sent none, so the platform answered 400 "X-Bifrost-Session is required". A caller's headers ride along.
it('sends the headers a caller gives with the engine read', async () => {
  setEngineLiveSnapshot({ routes: [], listed: { agents: ['questions'] } })
  wire.read.mockResolvedValue(json(envelope({ questions: [] })))
  await readThroughEngine('agents', 'questions', { status: 'open' }, undefined, { 'X-Bifrost-Session': 'owner-console' })
  expect(new Headers((wire.read.mock.calls[0][1] as RequestInit).headers).get('X-Bifrost-Session')).toBe('owner-console')
})

// 事故 2026-12-04 PROD: line-plan and lines-plan asked the engine's ledger reads with days, which they did not take;
// the engine answered 400 and both blocks read nothing. The engine now lists what each read takes (/engine/v1/live
// reads.params); a parameter it does not list is not sent. 12-08 (sdk-widget-shell, 17 reading names): a listed
// parameter whose value does not fit is the read's failure, named, not dropped (a dropped name= read everything).
it('sends a read only the parameters the engine lists it as taking', async () => {
  setEngineLiveSnapshot({ routes: [], listed: { agents: ['ledger-line', 'ledger-lines'] }, params: { agents: { 'ledger-line': { line: { pattern: '^[A-Za-z0-9:._-]{1,128}$', required: true }, days: { pattern: '^(?:[1-9]\\d{0,2})$' } }, 'ledger-lines': {} } } })
  wire.read.mockImplementation(() => Promise.resolve(json(envelope({ id: 'x' }))))
  await readThroughEngine('agents', 'ledger-line', { line: '10-cockpit', days: '7', parent: '10-cockpit/G2' })
  await expect(readThroughEngine('agents', 'ledger-line', { line: '10-cockpit', days: '0' })).rejects.toThrow(/days= does not fit what the engine takes/)
  await readThroughEngine('agents', 'ledger-lines', { days: '7' })
  const asked = wire.read.mock.calls.map(c => Object.fromEntries(new URL(String(c[0]), 'http://x').searchParams))
  expect(asked).toEqual([{ read: 'ledger-line', line: '10-cockpit', days: '7' }, { read: 'ledger-lines' }])
  // An engine that predates the list gets every parameter, as before.
  wire.read.mockClear()
  setEngineLiveSnapshot({ routes: [], listed: { agents: ['ledger-lines'] } })
  await readThroughEngine('agents', 'ledger-lines', { days: '7' })
  expect(Object.fromEntries(new URL(String(wire.read.mock.calls[0][0]), 'http://x').searchParams)).toEqual({ read: 'ledger-lines', days: '7' })
})
