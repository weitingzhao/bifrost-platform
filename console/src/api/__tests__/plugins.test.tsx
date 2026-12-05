import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parsePluginList, statusReach, usePlugins } from '@/api/plugins'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { ENGINE_FOR_TESTS, engineFromPlatform } from '@/test/engineAnswers'

// Ledger item 6 (2026-12-02): the gallery, the Owner view's plugin tile and their "N of 3" each kept a list of three
// plugins; they now list what GET /api/v1/plugins gives (tenant 852f984de) and read each one's status route.
describe('plugin list', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps entries with an id and a status route, naming them by id where no name is given', () => {
    expect(parsePluginList({ plugins: [{ id: 'a', name: 'A', repo: 'r', status_path: '/a' }, { id: 'b', status_path: '/b' }, { name: 'no id' }] }))
      .toEqual([{ id: 'a', name: 'A', repo: 'r', status_path: '/a', restart: [] }, { id: 'b', name: 'b', repo: '', status_path: '/b', restart: [] }])
    // 2026-12-02 (tenant dec07f4de): each plugin names what its restart rolls.
    expect(parsePluginList({ plugins: [{ id: 'ib', status_path: '/s', restart: [{ namespace: 'data', deployment: 'ib-gateway' }, { bad: 1 }] }] })[0]?.restart)
      .toEqual([{ namespace: 'data', deployment: 'ib-gateway' }])
    expect(parsePluginList({})).toEqual([])
  })

  it('reads reach the way the manage pages do', () => {
    expect(statusReach({ reachability: 'degraded' })).toBe('degraded')
    expect(statusReach({ reachable: true })).toBe('ok')
    expect(statusReach({ error: 'down' })).toBe('fail')
    expect(statusReach({ error: 'no addr', hint: 'configure' })).toBe('unknown')
    expect(statusReach(undefined)).toBe('unknown')
  })

  it('lists a fourth plugin the platform adds, and a status route that fails is unknown', async () => {
    setEngineLiveSnapshot(ENGINE_FOR_TESTS)
    vi.stubGlobal('fetch', engineFromPlatform(async (url: string) => {
      if (String(url).endsWith('/api/v1/plugins')) return new Response(JSON.stringify({ plugins: [
        { id: 'a', name: 'A', repo: 'r', status_path: '/api/v1/plugins/a/status' },
        { id: 'new', name: 'New', repo: 'r2', status_path: '/api/v1/plugins/new/status' }] }))
      if (String(url).includes('/a/status')) return new Response(JSON.stringify({ reachability: 'ok' }))
      throw new Error('network')
    }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => usePlugins(), { wrapper })
    await waitFor(() => expect(result.current.list?.every(p => !p.loading)).toBe(true), { timeout: 5000 })
    expect(result.current.list?.map(p => [p.id, p.reach])).toEqual([['a', 'ok'], ['new', 'unknown']])
  })
})
