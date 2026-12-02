import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { fetchCiChanges } from '@/api/ciDomains'
import { fetchCiScorecard } from '@/api/ciScorecard'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchPool } from '@/domains/foundation/catalog/api/domainStatus'
import { fetchDataHusbandry } from '@/domains/tenant/husbandry/api/dataHusbandry'

afterEach(() => wire.read.mockReset())

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown, evidence: unknown[] = []) => ({ version: 1, model: 'catalog', capturedAt: '2026-12-02T00:00:00Z', provenance: 'live', evidence, data })
const CATALOG = { routes: [], listed: { catalog: ['index', 'unperceived', 'users', 'ci-changes', 'ci-scorecard', 'instruments', 'data-husbandry', 'seats'] } }
const asked = (i: number) => {
  const url = new URL(String(wire.read.mock.calls[i][0]), 'http://x')
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) }
}

// 2026-12-02: Console views read through the UI engine where it serves the read; the platform directly only where none runs.
it('reads the catalog group through the engine with only the params it allows, parsing the answer as before', async () => {
  setEngineLiveSnapshot(CATALOG)

  wire.read.mockResolvedValueOnce(json(envelope({ repo: 'bifrost-platform', measured: true, entries: [] })))
  expect((await fetchPool('bifrost-platform')).repo).toBe('bifrost-platform')
  expect(asked(0)).toEqual({ path: '/engine/v1/catalog', query: { read: 'unperceived', repo: 'bifrost-platform' } })

  wire.read.mockResolvedValueOnce(json(envelope({ version: 1, repo: 'bifrost-platform', measured: true, note: '', changes: [] })))
  expect((await fetchCiChanges('bifrost-platform', ['abc1234', 'def5678'])).changes).toEqual([])
  expect(asked(1).query).toEqual({ read: 'ci-changes', repo: 'bifrost-platform', commits: 'abc1234,def5678' })

  wire.read.mockResolvedValueOnce(json(envelope({ generated_at: 't', overall: 'pass', detail: '', lanes: [] })))
  expect((await fetchDataHusbandry()).overall).toBe('pass')
  expect(asked(2).query).toEqual({ read: 'data-husbandry' })

  // The platform's shape check still applies to the engine's answer.
  wire.read.mockResolvedValueOnce(json(envelope({ standards: [] })))
  await expect(fetchCiScorecard()).rejects.toThrow('CI scorecard: incomplete answer')
  expect(asked(3).query).toEqual({ read: 'ci-scorecard' })

  // A read the engine could not answer fails with its reason, not a quiet platform read.
  wire.read.mockResolvedValueOnce(json(envelope(null, [{ outcome: 'failed', detail: 'platform HTTP 503' }])))
  await expect(fetchDataHusbandry()).rejects.toThrow('data-husbandry (engine): platform HTTP 503')
  expect(wire.read).toHaveBeenCalledTimes(5)
})
