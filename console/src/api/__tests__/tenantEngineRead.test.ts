import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchFlexCoverageRawPeek } from '@/api/flexQueryPlugin'
import { fetchMarketDataDoctor } from '@/api/marketDataDoctor'
import { fetchCoverageGreeks, fetchMarketStatus, fetchReadinessFinancialsFillRate } from '@/api/marketDataPlugin'
import { fetchQueueHistory } from '@/domains/tenant/market-observation/api/marketDataQueueHistory'

afterEach(() => {
  wire.read.mockReset()
  setEngineLiveSnapshot(null)
})

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown, evidence: unknown[] = []) => ({ version: 1, model: 'tenant', capturedAt: '2026-12-02T00:00:00Z', provenance: 'live', evidence, data })
const TENANT = {
  routes: [],
  listed: { tenant: ['market.status', 'market.greeks', 'market.doctor', 'market.queue-history', 'market.financials-fill-rate', 'flex.raw-peek'] },
}
const asked = (i: number) => {
  const url = new URL(String(wire.read.mock.calls[i][0]), 'http://x')
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) }
}

// 2026-12-02: Console views read through the UI engine where it serves the read.
it('reads the tenant group through the engine with the same params, answering as the platform did', async () => {
  setEngineLiveSnapshot(TENANT)

  wire.read.mockResolvedValueOnce(json(envelope({ ok: true, service: 'market-data' })))
  expect(await fetchMarketStatus()).toEqual({ ok: true, service: 'market-data' })
  expect(asked(0)).toEqual({ path: '/engine/v1/tenant', query: { read: 'market.status' } })

  wire.read.mockResolvedValueOnce(json(envelope({ ok: true, rows: [] })))
  await fetchCoverageGreeks({ symbol: 'SPY', limit: 50 })
  expect(asked(1).query).toEqual({ read: 'market.greeks', symbol: 'SPY', limit: '50' })

  wire.read.mockResolvedValueOnce(json(envelope({ verdict: 'ok', findings: [] })))
  await fetchMarketDataDoctor(false)
  expect(asked(2).query).toEqual({ read: 'market.doctor', probes: 'false' })

  wire.read.mockResolvedValueOnce(json(envelope({ ok: true, data: { hours: 24, points: [] } })))
  expect((await fetchQueueHistory(24, 'snapshot')).hours).toBe(24)
  expect(asked(3).query).toEqual({ read: 'market.queue-history', hours: '24', kind: 'snapshot' })

  wire.read.mockResolvedValueOnce(json(envelope({ ok: true, rows: [] })))
  await fetchFlexCoverageRawPeek('trades', 5)
  expect(asked(4).query).toEqual({ read: 'flex.raw-peek', table: 'trades', limit: '5' })
})

it('keeps the ok:false shape when the engine cannot answer a plugin read', async () => {
  setEngineLiveSnapshot(TENANT)
  wire.read.mockResolvedValueOnce(json(envelope(null, [{ source: '/x', outcome: 'error', detail: 'HTTP 502' }])))
  expect(await fetchMarketStatus()).toEqual({ ok: false, error: 'market.status (engine): HTTP 502' })
})

// 2026-12-05, 10-cockpit/I92 (ZONE-2): the fill rate no longer sends a symbol list the engine read does not take, and
// with no engine a plugin read gave the platform's answer; now it is the ok:false error saying the engine does not serve it.
it('reads the fill rate through the engine without a symbol list, and without an engine fails as not served', async () => {
  setEngineLiveSnapshot(TENANT)
  wire.read.mockResolvedValueOnce(json(envelope({ ok: true, tables: {} })))
  await fetchReadinessFinancialsFillRate()
  expect(asked(0)).toEqual({ path: '/engine/v1/tenant', query: { read: 'market.financials-fill-rate' } })

  setEngineLiveSnapshot(null)
  expect(await fetchMarketStatus()).toEqual({ ok: false, error: 'market.status (engine): not served by the engine' })
  expect(wire.read).toHaveBeenCalledTimes(1)
})
