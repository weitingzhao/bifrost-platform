import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchActionRecords } from '@/api/actionRecords'
import { fetchApprovalList } from '@/api/approvals'
import { fetchBranches } from '@/api/lineage'
import { fetchUnitsRuns } from '@/api/units'

afterEach(() => wire.read.mockReset())

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown) => ({ version: 1, model: 'agents', capturedAt: '2026-12-02T00:00:00Z', provenance: 'live', evidence: [], data })
const AGENTS = { routes: [], listed: { agents: ['approvals', 'records', 'units-runs', 'lineage-branches'] } }
const asked = (i: number) => {
  const url = new URL(String(wire.read.mock.calls[i][0]), 'http://x')
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) }
}

// 2026-12-02: Console views read through the UI engine where it serves the read; the platform directly only where none runs.
it('reads the agents group through the engine with only the params it allows, parsing the answer as before', async () => {
  setEngineLiveSnapshot(AGENTS)

  wire.read.mockResolvedValueOnce(json(envelope({ approvals: [] })))
  expect(await fetchApprovalList('open')).toEqual([])
  expect(asked(0)).toEqual({ path: '/engine/v1/agents', query: { read: 'approvals', status: 'open' } })

  wire.read.mockResolvedValueOnce(json(envelope({ records: [], returned: 0 })))
  expect(await fetchActionRecords({ since: '2026-12-01T00:00:00.000Z' })).toEqual({ records: [], returned: 0, more: false })
  expect(asked(1).query).toEqual({ read: 'records', since: '2026-12-01T00:00:00.000Z', limit: '500' })

  wire.read.mockResolvedValueOnce(json(envelope({ runs: [] })))
  expect(await fetchUnitsRuns('bifrost-platform', undefined, 100)).toEqual({ runs: [] })
  expect(asked(2).query).toEqual({ read: 'units-runs', repo: 'bifrost-platform', limit: '100' })

  const branches = { generated_at: 'x', reachability: 'ok', branches: [], errors: [] }
  wire.read.mockResolvedValueOnce(json(envelope(branches)))
  expect(await fetchBranches()).toEqual(branches)
  expect(asked(3).query).toEqual({ read: 'lineage-branches' })
})

// 2026-12-02: the engine's lineage-branches takes refresh=true (engine 3f33b45), so a refreshed list goes through it too;
// where the engine does not list the read, the platform is asked with refresh=true as before.
it('reads a refreshed branch list through the engine where it serves lineage-branches, else from the platform', async () => {
  setEngineLiveSnapshot(AGENTS)
  const branches = { generated_at: 'x', reachability: 'ok', branches: [], errors: [] }
  wire.read.mockResolvedValueOnce(json(envelope(branches)))
  expect(await fetchBranches(true)).toEqual(branches)
  expect(asked(0)).toEqual({ path: '/engine/v1/agents', query: { read: 'lineage-branches', refresh: 'true' } })
  setEngineLiveSnapshot(null)
  wire.read.mockResolvedValueOnce(json(branches))
  expect(await fetchBranches(true)).toEqual(branches)
  expect(asked(1)).toEqual({ path: '/api/v1/lineage/branches', query: { refresh: 'true' } })
})

it('fails with the engine reason when the engine serves the read but has no answer', async () => {
  setEngineLiveSnapshot(AGENTS)
  wire.read.mockResolvedValueOnce(json({ ...envelope(null), evidence: [{ source: '/api/v1/units/runs', outcome: 'error', receivedAt: 'x', detail: 'HTTP 502' }] }))
  await expect(fetchUnitsRuns('bifrost-platform')).rejects.toThrow('units-runs (engine): HTTP 502')
})
