import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readQuality } from '@bifrost/ui/city/observation'
import { domainStatusObservationOptions, engineDomainsOn, engineDomainStatusOptions, LIGHTS_ONLY, useDomainStatusObservation } from './domainStatus'
import { engineLiveQuery } from '@/api/engineLive'
import { STG_ENGINE } from '@/test/engineLive'

const wire = vi.hoisted(() => ({ read: vi.fn(), env: 'prod' as string | undefined }))
vi.mock('@/api/core', () => ({ fetchSelfHealth: async () => ({ viewer_env: wire.env }) }))
vi.mock('@/lib/platformAuth', () => ({ getPlatformOperatorToken: () => 'test-viewer' }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...args: unknown[]) => wire.read(...args) }))
afterEach(() => { cleanup(); wire.read.mockReset(); wire.env = 'prod' })
// fresh_within_seconds: the route's own refresh window (catalog e215766fb); the deadline is at plus it.
const raw = { version: 1, at: '2026-11-23T03:00:00Z', fresh_within_seconds: 60, commit: 'source-commit', note: 'partial scan', domains: [{id:'foundation',overall:'unknown',alive:{value:'good',why:'source'}}], inventory: [{repo:'platform',measured:false}], references: null }
function Consumer({id}: {id:string}) {
  const q = useDomainStatusObservation()
  return <output data-testid={id}>{JSON.stringify({data:q.data, evidence:q.evidence, quality:q.evidence ? readQuality([q.evidence], '2026-11-23T03:02:00Z') : 'pending'})}</output>
}
// (ISSUE-74) shared raw catalog response, domain-only reads and distinguish old data from failure.
it('shares the raw response, preserves backend fields, and exposes stale/error/recovered evidence', async () => {
  wire.read.mockResolvedValue({ok:true,json:async()=>raw})
  const client = new QueryClient()
  // The engine's live answer is in first (PROD: no engine), so the one direct read below is the only one.
  client.setQueryData(engineLiveQuery.queryKey, null)
  const view = render(<QueryClientProvider client={client}><Consumer id="console"/><Consumer id="signals"/></QueryClientProvider>)
  await waitFor(() => expect(screen.getByTestId('console').textContent).toContain('source-commit'))
  expect(wire.read).toHaveBeenCalledTimes(1)
  expect(wire.read.mock.calls[0][0]).toBe('/api/v1/catalog/status')
  expect(wire.read.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
  expect(new Headers(wire.read.mock.calls[0][1].headers).get('Authorization')).toBe('Bearer test-viewer')
  expect(screen.getByTestId('console').textContent).toBe(screen.getByTestId('signals').textContent)
  expect(JSON.parse(screen.getByTestId('console').textContent!).data).toEqual(raw)
  expect(screen.getByTestId('console').textContent).toContain('Stale')
  wire.read.mockRejectedValue(new Error('offline'))
  await act(async () => { await client.invalidateQueries({queryKey:['status','domain-status']}) })
  await waitFor(() => expect(screen.getByTestId('console').textContent).toContain('Read failed'))
  expect(JSON.parse(screen.getByTestId('console').textContent!).data).toEqual(raw)
  wire.read.mockResolvedValue({ok:true,json:async()=>({...raw,at:undefined})})
  await act(async () => { await client.invalidateQueries({queryKey:['status','domain-status']}) })
  await waitFor(() => expect(screen.getByTestId('console').textContent).toContain('Unknown measurement time'))
  view.unmount(); client.clear()
})
it('rejects malformed answers and does not publish cancelled domain reads', async () => {
  const client = new QueryClient()
  wire.read.mockResolvedValue({ok:true,json:async()=>({version:1})})
  await expect(client.fetchQuery(domainStatusObservationOptions())).rejects.toThrow('incomplete answer')
  let finish!: (value: unknown) => void
  wire.read.mockImplementation(() => new Promise(resolve => { finish=resolve }))
  const pending = client.fetchQuery(domainStatusObservationOptions()).catch(e=>e)
  await client.cancelQueries({queryKey:['status','domain-status']})
  expect(wire.read.mock.calls[1][1].signal.aborted).toBe(true)
  finish({ok:true,json:async()=>raw})
  await pending
  expect(client.getQueryData(['status','domain-status'])).toBeUndefined()
  client.clear()
})

// 2026-11-24 UI / Engine: switch 1b+1d is one row. On STG the shared reader takes the four lights from
// /engine/v1/domains with the engine's evidence; the UI engine not reached is said so, never a quiet direct read.
describe('through the engine (STG)', () => {
  const envelope = (epoch = 'e1') => ({ version: 1, model: 'domains', capturedAt: '2026-11-24T07:00:00Z', provenance: 'live', identity: { epoch, role: 'viewer' },
    evidence: [{ source: '/api/v1/catalog/status', outcome: 'read', receivedAt: '2026-11-24T07:00:00Z', evaluatedAt: raw.at }], data: raw })
  const stg = async (client: QueryClient) => client.setQueryData(engineLiveQuery.queryKey, STG_ENGINE)

  // 2026-12-01 Console audit item 12: the engine's live answer decides, not a table of environments.
  it('switches only where the engine serves /engine/v1/domains', () => {
    expect(engineDomainsOn(STG_ENGINE)).toBe(true)
    for (const live of [null, undefined, { routes: [], listed: {} }]) expect(engineDomainsOn(live)).toBe(false)
  })

  it('reads the engine as the viewer, hands the platform answer on unchanged, and its evidence', async () => {
    wire.read.mockResolvedValue(new Response(JSON.stringify(envelope()), { status: 200 }))
    const client = new QueryClient()
    await stg(client)
    render(<QueryClientProvider client={client}><Consumer id="console"/></QueryClientProvider>)
    await waitFor(() => expect(screen.getByTestId('console').textContent).toContain('source-commit'))
    expect(wire.read.mock.calls.map(c => c[0])).toEqual(['/engine/v1/domains'])
    expect(new Headers(wire.read.mock.calls[0][1].headers).get('Authorization')).toBe('Bearer test-viewer')
    const out = JSON.parse(screen.getByTestId('console').textContent!)
    expect(out.data).toEqual(raw)
    expect(out.evidence).toMatchObject({ source: '/api/v1/catalog/status', outcome: 'read', receivedAt: '2026-11-24T07:00:00Z', evaluatedAt: raw.at })
    client.clear()
  })

  it('says UI engine not reached and does not read the platform instead', async () => {
    wire.read.mockRejectedValue(new TypeError('Failed to fetch'))
    const client = new QueryClient()
    await stg(client)
    render(<QueryClientProvider client={client}><Consumer id="console"/></QueryClientProvider>)
    // 2026-12-02 PROD engine observation: the shared words for an engine that does not answer are now "UI engine not reached" (were "engine unreachable").
    await waitFor(() => expect(screen.getByTestId('console').textContent).toContain('UI engine not reached: Failed to fetch'))
    expect(wire.read.mock.calls.map(c => c[0])).toEqual(['/engine/v1/domains'])
    expect(JSON.parse(screen.getByTestId('console').textContent!).evidence).toMatchObject({ source: '/engine/v1/domains', outcome: 'error' })
    client.clear()
  })

  it('says why when the engine read the platform and failed', async () => {
    wire.read.mockResolvedValue(new Response(JSON.stringify({ ...envelope(), evidence: [{ source: '/api/v1/catalog/status', outcome: 'error', receivedAt: '2026-11-24T07:00:00Z', detail: 'HTTP 401' }], data: null }), { status: 200 }))
    const client = new QueryClient()
    await expect(client.fetchQuery(engineDomainStatusOptions())).rejects.toThrow('domain status (engine): HTTP 401')
    client.clear()
  })
})

// 2026-12-02: a view that reads only the four lights (the verdict strip) asks for parts=domains (~6.5 KB of the ~240 KB
// status), directly and through the engine; Console Status and the City keep the whole read, on their own keys.
describe('the lights alone', () => {
  function Lights() {
    const q = useDomainStatusObservation(LIGHTS_ONLY)
    return <output data-testid="lights">{JSON.stringify(q.data ?? null)}</output>
  }
  it('reads /catalog/status?parts=domains where no engine runs', async () => {
    wire.read.mockResolvedValue({ ok: true, json: async () => raw })
    const client = new QueryClient()
    client.setQueryData(engineLiveQuery.queryKey, null)
    render(<QueryClientProvider client={client}><Lights /></QueryClientProvider>)
    await waitFor(() => expect(screen.getByTestId('lights').textContent).toContain('foundation'))
    expect(wire.read.mock.calls.map(c => c[0])).toEqual(['/api/v1/catalog/status?parts=domains'])
    expect(domainStatusObservationOptions(LIGHTS_ONLY).queryKey).not.toEqual(domainStatusObservationOptions().queryKey)
    client.clear()
  })
  it('reads /engine/v1/domains?parts=domains where the engine serves the domains', async () => {
    const envelope = { version: 1, model: 'domains', capturedAt: '2026-12-02T00:00:00Z', provenance: 'live', identity: { epoch: 'e1', role: 'viewer' },
      evidence: [{ source: '/api/v1/catalog/status', outcome: 'read', receivedAt: '2026-12-02T00:00:00Z' }], data: raw }
    wire.read.mockResolvedValue(new Response(JSON.stringify(envelope), { status: 200 }))
    const client = new QueryClient()
    client.setQueryData(engineLiveQuery.queryKey, STG_ENGINE)
    render(<QueryClientProvider client={client}><Lights /></QueryClientProvider>)
    await waitFor(() => expect(screen.getByTestId('lights').textContent).toContain('foundation'))
    expect(wire.read.mock.calls.map(c => c[0])).toEqual(['/engine/v1/domains?parts=domains'])
    expect(engineDomainStatusOptions(LIGHTS_ONLY).queryKey).not.toEqual(engineDomainStatusOptions().queryKey)
    client.clear()
  })
})

// STG Crew 2026-12-03: domainLampsQuery cached the bare response under this same key, so the lights reader read
// `evidence` off it and the page stopped (TypeError reading 'expiresAt'). The two readers must never share a cache entry.
it('the lights-only status and the domain lamps read keep separate cache entries through the engine', async () => {
  const { domainLampsQuery } = await import('@/domains/foundation/catalog/api/domainHoldings')
  const lamps = domainLampsQuery(STG_ENGINE).queryKey
  const lights = engineDomainStatusOptions(LIGHTS_ONLY).queryKey
  expect(lamps[0]).toBe('engine')
  expect(lamps).not.toEqual(lights)
})
