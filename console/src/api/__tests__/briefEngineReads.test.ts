import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))
vi.mock('@/api/client', async original => ({ ...(await original<typeof import('@/api/client')>()), authedFetch: (_l: string, path: string, init?: RequestInit) => wire.read(path, init) }))

import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchLineDebt, fetchLineage } from '@/api/briefReads'

/*
 * 2026-12-05, 10-cockpit/I28 (ZONE-2): the plan block's lineage and debt reads were the last #brief reads that went to
 * /api/v1 by path alone. Each goes through the engine where its live answer lists agents lineage / ledger-debt, and
 * reads the platform route directly where it does not.
 */

afterEach(() => wire.read.mockReset())

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown) => ({ version: 1, model: 'x', capturedAt: '2026-12-05T00:00:00Z', provenance: 'live', evidence: [], data })
const asked = (i: number) => {
  const url = new URL(String(wire.read.mock.calls[i][0]), 'http://x')
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) }
}
const LINEAGE = { threads: [{ session: 'local_a' }] }
const DEBT = { line: '10-cockpit', measured: true, count: 1, entries: [{ id: 'TD-1', title: 'one' }] }

it('reads the plan block lineage and debt through the engine where it lists them', async () => {
  setEngineLiveSnapshot({ routes: [], listed: { agents: ['lineage', 'ledger-debt'] } })
  wire.read.mockResolvedValueOnce(json(envelope(LINEAGE)))
  expect(await fetchLineage()).toEqual(LINEAGE)
  expect(asked(0)).toEqual({ path: '/engine/v1/agents', query: { read: 'lineage', days: '2' } })
  wire.read.mockResolvedValueOnce(json(envelope(DEBT)))
  expect((await fetchLineDebt('10-cockpit')).count).toBe(1)
  expect(asked(1)).toEqual({ path: '/engine/v1/agents', query: { read: 'ledger-debt', line: '10-cockpit' } })
})

it('reads the platform routes directly where no engine runs', async () => {
  setEngineLiveSnapshot(null)
  wire.read.mockResolvedValueOnce(json(LINEAGE))
  await fetchLineage()
  expect(asked(0)).toEqual({ path: '/api/v1/lineage', query: { days: '2' } })
  wire.read.mockResolvedValueOnce(json(DEBT))
  await fetchLineDebt('10-cockpit')
  expect(asked(1)).toEqual({ path: '/api/v1/agentrt/ledger/debt', query: { line: '10-cockpit' } })
})
