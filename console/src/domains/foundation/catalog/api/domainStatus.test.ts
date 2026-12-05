// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { ENGINE_FOR_TESTS } from '@/test/engineAnswers'
import { fetchCatalogIndex, fetchPackageUsers, fetchPool } from './domainStatus'

const wire = vi.hoisted(() => ({ read: vi.fn(), token: 'catalog-test-viewer' }))
vi.mock('@/lib/platformAuth', () => ({ getPlatformOperatorToken: () => wire.token }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...args: unknown[]) => wire.read(...args) }))
beforeEach(() => setEngineLiveSnapshot(ENGINE_FOR_TESTS))
afterEach(() => { wire.read.mockReset(); wire.token = 'catalog-test-viewer' })
const envelope = (data: unknown, evidence: unknown[] = [{ source: '/api/v1/catalog', outcome: 'read', receivedAt: 'x', status: 200 }]) =>
  Response.json({ version: 1, model: 'catalog', capturedAt: '2026-12-05T00:00:00Z', provenance: 'live', evidence, data })
// 2026-12-05, 10-cockpit/I92 (ZONE-2): the catalog reads go through the engine's catalog group (the domain page through
// /engine/v1/district, domainHoldings.ts); the engine passes the platform's answer through.
const cases = [
  { name: 'index', read: () => fetchCatalogIndex(), query: { read: 'index' }, body: { classes: [], unseen: 0 } },
  { name: 'pool', read: () => fetchPool('a/b &c'), query: { read: 'unperceived', repo: 'a/b &c' }, body: { repo: 'a/b &c', measured: false, entries: [] } },
  { name: 'users', read: () => fetchPackageUsers(), query: { read: 'users' }, body: { measured: false, packages: [] } },
]
// 2026-11-22 Console PROD Owns/index failed: these Viewer routes omitted the existing login bearer.
it.each(cases)('$name forwards the current host login and preserves old arguments and raw fields', async ({read,query,body}) => {
  wire.read.mockImplementation(async () => envelope(body))
  expect(await read()).toEqual(body)
  const url = new URL(String(wire.read.mock.calls[0][0]), 'http://x')
  expect(url.pathname).toBe('/engine/v1/catalog')
  expect(Object.fromEntries(url.searchParams)).toEqual(query)
  expect(new Headers(wire.read.mock.calls[0][1].headers).get('Authorization')).toBe('Bearer catalog-test-viewer')
  expect(wire.read.mock.calls[0][1].method).toBeUndefined()
  wire.token = 'next-test-viewer'
  await read()
  expect(new Headers(wire.read.mock.calls[1][1].headers).get('Authorization')).toBe('Bearer next-test-viewer')
})
it.each(cases)('$name keeps an unauthenticated failure visible with the engine reason', async ({read,query}) => {
  wire.token = ''
  wire.read.mockImplementation(async () => envelope(null, [{ source: '/api/v1/catalog', outcome: 'error', receivedAt: 'x', status: 401, detail: 'sign in to read (HTTP 401)' }]))
  await expect(read()).rejects.toThrow(`${query.read} (engine): sign in to read (HTTP 401)`)
  expect(new Headers(wire.read.mock.calls[0][1].headers).has('Authorization')).toBe(false)
  wire.read.mockRejectedValue(new DOMException('Request aborted', 'AbortError'))
  await expect(read()).rejects.toThrow(/UI engine not reached: .*Request aborted/)
})
it('retains validated collection errors instead of manufacturing empty data', async () => {
  wire.read.mockImplementation(async () => envelope({}))
  for (const read of [fetchCatalogIndex, () => fetchPool('platform'), fetchPackageUsers]) {
    await expect(read()).rejects.toThrow('incomplete answer')
  }
})
