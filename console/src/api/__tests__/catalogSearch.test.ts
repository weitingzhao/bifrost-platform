import { afterEach, expect, it, vi } from 'vitest'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchMapSearch } from '@/api/catalogSearch'
import { ENGINE_FOR_TESTS } from '@/test/engineAnswers'

// 2026-12-05, 10-cockpit/I93: the global search asks the map through the engine (catalog?read=search, ZONE-2), the
// query trimmed to the 200 characters the engine takes; the platform is never read in its place.
afterEach(() => { vi.unstubAllGlobals(); setEngineLiveSnapshot(undefined) })

it('reads catalog?read=search through the engine with q and limit', async () => {
  setEngineLiveSnapshot(ENGINE_FOR_TESTS)
  const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({
    version: 1, model: 'catalog', capturedAt: '2026-12-05T22:00:00Z', provenance: 'platform', identity: null,
    evidence: [{ outcome: 'read', source: '/api/v1/catalog/search' }],
    data: { version: 1, q: 'plan', hits: [{ kind: 'domain', id: 'plan' }], total: 3, limit: 50, note: 'two kept late' },
  }), { status: 200, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  const r = await fetchMapSearch('  plan  ')
  const url = String(fetchMock.mock.calls[0][0])
  expect(url).toContain('/engine/v1/catalog')
  expect(url).toContain('read=search')
  expect(url).toContain('q=plan')
  expect(url).toContain('limit=50')
  expect(r).toEqual({ q: 'plan', hits: [{ kind: 'domain', id: 'plan' }], total: 3, limit: 50, note: 'two kept late' })
})
