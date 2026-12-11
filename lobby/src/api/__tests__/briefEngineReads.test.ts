import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))
vi.mock('@/api/client', async original => ({ ...(await original<typeof import('@/api/client')>()), authedFetch: (_l: string, path: string, init?: RequestInit) => wire.read(path, init) }))

import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { pageRead } from '@/api/briefReads'
import { briefReadList } from '@/pages/brief/briefReadList'
import { parseBriefHash } from '@/pages/brief/briefSpec'
import { briefPlan } from '@/pages/brief/briefText'

// 2026-12-07, widget contract point 3: the page's reads are briefReadList's entries; these are line-plan's two.
const planRead = (line: string, key: 'lineage' | 'debt') => {
  const spec = parseBriefHash(`#brief?b=line-plan&line=${line}`)
  return briefReadList(spec, briefPlan(spec)).find(r => r.key === key)!
}
const fetchLineage = () => pageRead(planRead('10-cockpit', 'lineage'))
const fetchLineDebt = (line: string) => pageRead(planRead(line, 'debt'))

/*
 * 2026-12-05, 10-cockpit/I28 (ZONE-2): the plan block's lineage and debt reads were the last #brief reads that went to
 * /api/v1 by path alone. Each goes through the engine's agents lineage / ledger-debt.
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

// 2026-12-05, 10-cockpit/I92 (ZONE-2): with no engine these read the platform directly; now they fail as not served.
it('fails as not served, with no platform request, where no engine runs', async () => {
  setEngineLiveSnapshot(null)
  await expect(fetchLineage()).rejects.toThrow('lineage (engine): not served by the engine')
  await expect(fetchLineDebt('10-cockpit')).rejects.toThrow('ledger-debt (engine): not served by the engine')
  expect(wire.read).not.toHaveBeenCalled()
})
