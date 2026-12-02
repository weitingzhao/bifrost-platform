import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchProdJudgements } from '@/api/prodJudgements'
import { fetchCompare, fetchDeliveryPipelines, fetchPipelineRuns } from '../delivery'
import { fetchReleaseRecords } from '../releases'

afterEach(() => wire.read.mockReset())

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown, evidence: unknown[] = []) => ({ version: 1, model: 'delivery', capturedAt: '2026-12-02T00:00:00Z', provenance: 'live', evidence, data })
const DELIVERY = { routes: [], listed: { delivery: ['pipelines', 'compare', 'releases', 'prod-judgements'] } }
const asked = (i: number) => {
  const url = new URL(String(wire.read.mock.calls[i][0]), 'http://x')
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) }
}

// 2026-12-02: Console views read through the UI engine where it serves the read; the platform directly only where none runs.
it('reads the delivery group through the engine with the params it allows, parsing the answer as before', async () => {
  setEngineLiveSnapshot(DELIVERY)
  wire.read.mockResolvedValueOnce(json(envelope({ pipelines: [{ name: 'bifrost-deliver-stg' }] })))
  expect(await fetchDeliveryPipelines()).toEqual({ pipelines: [{ name: 'bifrost-deliver-stg' }] })
  expect(asked(0)).toEqual({ path: '/engine/v1/delivery', query: { read: 'pipelines' } })

  wire.read.mockResolvedValueOnce(json(envelope({ commits: [] })))
  await fetchCompare('bifrost-platform', 'abc1234', 'main')
  expect(asked(1).query).toEqual({ read: 'compare', repo: 'bifrost-platform', from: 'abc1234', to: 'main' })

  wire.read.mockResolvedValueOnce(json(envelope({ records: [{ id: 1 }] })))
  expect(await fetchReleaseRecords(40)).toEqual({ status: {}, records: [{ id: 1 }], error: undefined })
  expect(asked(2).query).toEqual({ read: 'releases', limit: '40' })

  wire.read.mockResolvedValueOnce(json(envelope({ mode: 'on', judgements: [] })))
  expect(await fetchProdJudgements()).toEqual({ mode: 'on', judgements: [] })
  expect(asked(3).query).toEqual({ read: 'prod-judgements', limit: '5' })
})

it('keeps reads the engine does not list, and limits outside its range, on the platform', async () => {
  setEngineLiveSnapshot(DELIVERY)
  wire.read.mockResolvedValueOnce(json({ runs: [] }))
  await fetchPipelineRuns('bifrost-deliver-stg')
  expect(asked(0).path).toBe('/api/v1/delivery/pipelines/bifrost-deliver-stg/runs')

  wire.read.mockResolvedValueOnce(json({ records: [] }))
  await fetchReleaseRecords(0)
  expect(asked(1)).toEqual({ path: '/api/v1/releases', query: { limit: '0' } })
})

it('fails with the engine reason when the engine serves the read but has no answer', async () => {
  setEngineLiveSnapshot(DELIVERY)
  wire.read.mockResolvedValueOnce(json(envelope(null, [{ outcome: 'unreachable', detail: 'HTTP 503 from platform' }])))
  await expect(fetchDeliveryPipelines()).rejects.toThrow('pipelines (engine): HTTP 503 from platform')
  expect(wire.read).toHaveBeenCalledTimes(1)
})
