import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { engineLiveQuery } from '@/api/engineLive'
import { STG_ENGINE } from '@/test/engineLive'
import { useNamespaceGroups } from '../useNamespaceGroups'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/lib/platformAuth', () => ({ getPlatformOperatorToken: () => 'test-viewer' }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...args: unknown[]) => wire.read(...args) }))
afterEach(() => { cleanup(); wire.read.mockReset() })

const status = { version: 1, domains: [{ id: 'payload', overall: 'good' }, { id: 'delivery', overall: 'good' }] }
const page = (id: string) => ({ id, packages: [], groups: [], paths: [], workloads: id === 'payload' ? [{ path: 'bifrost-stg' }] : [{ path: 'cicd' }] })
const envelope = (model: string, data: unknown) => ({ version: 1, model, capturedAt: '2026-12-02T00:00:00Z', identity: null, evidence: [{ source: 'x', outcome: 'read', receivedAt: '2026-12-02T00:00:00Z' }], data })
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 })
const pathOf = (u: string) => decodeURIComponent(u)

function Groups({ enabled }: { enabled?: boolean }) {
  const g = useNamespaceGroups({ enabled })
  return <output data-testid="g">{JSON.stringify([...g])}</output>
}
const mount = (client: QueryClient, enabled?: boolean) => render(<QueryClientProvider client={client}><Groups enabled={enabled} /></QueryClientProvider>)

// Origin (2026-12-02, measured on STG): opening City read /api/v1/catalog/status once and /api/v1/catalog/domain?id= 14
// times straight from the platform, on top of the engine reads City already makes, because the shell mounts the
// namespace groups on every page and they bypassed the engine. They now read the lights only (parts=domains) and each
// domain's holdings under City's own keys, through the engine where it serves them.
describe('useNamespaceGroups', () => {
  it('reads through the engine where it serves domains and district: lights only, then each district', async () => {
    wire.read.mockImplementation(async (url: string) => {
      const u = pathOf(url)
      if (u.startsWith('/engine/v1/domains')) return json(envelope('domains', status))
      const id = /id=([a-z]+)/.exec(u)?.[1] ?? ''
      return json(envelope('district', { holdings: page(id) }))
    })
    const client = new QueryClient()
    client.setQueryData(engineLiveQuery.queryKey, { ...STG_ENGINE, routes: [...STG_ENGINE.routes, '/engine/v1/district'] })
    mount(client)
    await waitFor(() => expect(screen.getByTestId('g').textContent).toBe(JSON.stringify([['payload', ['bifrost-stg']], ['delivery', ['cicd']]])))
    const calls = wire.read.mock.calls.map(c => pathOf(c[0] as string))
    expect(calls[0]).toMatch(/^\/engine\/v1\/domains\?parts=domains$/)
    expect(calls.slice(1).sort()).toEqual(['/engine/v1/district?id=delivery', '/engine/v1/district?id=payload'])
    expect(calls.some(c => c.startsWith('/api/'))).toBe(false)
    client.clear()
  })

  // Where no engine runs (PROD today) the platform answers directly, still the lights-only status.
  it('reads the platform directly where there is no engine', async () => {
    wire.read.mockImplementation(async (url: string) => {
      const u = pathOf(url)
      if (u.startsWith('/api/v1/catalog/status')) return json(status)
      return json(page(/id=([a-z]+)/.exec(u)?.[1] ?? ''))
    })
    const client = new QueryClient()
    client.setQueryData(engineLiveQuery.queryKey, null)
    mount(client)
    await waitFor(() => expect(screen.getByTestId('g').textContent).toContain('bifrost-stg'))
    const calls = wire.read.mock.calls.map(c => pathOf(c[0] as string))
    expect(calls[0]).toBe('/api/v1/catalog/status?parts=domains')
    expect(calls.slice(1).sort()).toEqual(['/api/v1/catalog/domain?id=delivery', '/api/v1/catalog/domain?id=payload'])
    client.clear()
  })

  // The shell asks for the groups only while an alert fires: disabled, nothing is read.
  it('reads nothing while disabled', async () => {
    const client = new QueryClient()
    client.setQueryData(engineLiveQuery.queryKey, null)
    mount(client, false)
    await new Promise(r => setTimeout(r, 20))
    expect(wire.read).not.toHaveBeenCalled()
    expect(screen.getByTestId('g').textContent).toBe('[]')
    client.clear()
  })
})
