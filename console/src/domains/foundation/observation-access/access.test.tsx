import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { readQuality, objectsIn, pathKey } from '@bifrost/ui/city/observation'
import { hardwareObservationOptions } from './index'
import { ENGINE_HARDWARE_PATH } from './engineHardware'

const transport = vi.hoisted(() => ({ failed: false, calls: [] as string[], gate: undefined as Promise<void> | undefined }))
// The engine's hardware envelope for one node (bifrost-engine src/hardware.ts): topology, alerts and every query read;
// failed: the engine could not reach the platform, so every capture carries its reason.
vi.mock('@/api/client', async () => {
  const { HARDWARE_QUERIES: Q } = await import('@/domains/owner/city/gen2/content/hardware')
  const qp = (q: string) => '/api/v1/telemetry/promql?q=' + encodeURIComponent(q)
  return { authedFetch: async (_prefix: string, path: string, init: RequestInit) => {
    expect(init.method ?? 'GET').toBe('GET')
    transport.calls.push(path)
    await transport.gate
    const at = new Date().toISOString()
    if (transport.failed) return { json: async () => ({ version: 1, data: null, evidence: [{ source: '/api/v1/topology?env=prod', outcome: 'error', receivedAt: at, detail: 'HTTP 503' }] }) }
    const keys = Object.keys(Q) as (keyof typeof Q)[]
    const points = (k: string) => [{ labels: { instance: '10.0.0.1:9100', mountpoint: '/' }, value: k === 'up' ? 1 : 0, timestamp: Date.now() / 1000 }]
    return { json: async () => ({ version: 1,
      evidence: [{ source: '/api/v1/topology?env=prod', outcome: 'read', receivedAt: at, evaluatedAt: at }, { source: '/api/v1/telemetry/alerts', outcome: 'read', receivedAt: at, evaluatedAt: at },
        ...keys.map(k => ({ source: qp(Q[k]), outcome: 'read', receivedAt: at }))],
      data: { topology: [{ id: 'node-a', host: '10.0.0.1' }], alerts: [], queries: Q, prom: Object.fromEntries(keys.map(k => [k, points(k)])) } }) }
  } }
})
afterEach(() => { cleanup(); transport.calls = []; transport.failed = false; transport.gate = undefined })
function Consumer({ name }: { name: string }) {
  const read = useQuery(hardwareObservationOptions())
  return <output data-testid={name}>{read.data ? JSON.stringify(read.data) : 'loading'}</output>
}
// 2026-11-22 shared-access request: independent views must share capture, not duplicate reads or change timestamps;
// since 决定 2026-12-02 the one capture is the engine's hardware read (no direct copy).
it('shares one engine capture across views and reuses it when another view mounts', async () => {
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}})
  const view = render(<QueryClientProvider client={client}><Consumer name="console"/><Consumer name="signals"/></QueryClientProvider>)
  await waitFor(() => expect(screen.getByTestId('console').textContent).not.toBe('loading'))
  expect(screen.getByTestId('console').textContent).toBe(screen.getByTestId('signals').textContent)
  expect(transport.calls).toEqual([ENGINE_HARDWARE_PATH])
  const captured = screen.getByTestId('console').textContent
  view.rerender(<QueryClientProvider client={client}><Consumer name="console"/><Consumer name="extra"/></QueryClientProvider>)
  expect(screen.getByTestId('extra').textContent).toBe(captured)
  expect(transport.calls).toEqual([ENGINE_HARDWARE_PATH])
  view.unmount(); client.clear()
})
// Same request: ordinary read errors are evidence, recovery refreshes it; a retained snapshot stays unchanged.
it('preserves failed evidence, recovers via the shared query, and retains source identity and zero', async () => {
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}})
  transport.failed = true
  const failed = await client.fetchQuery(hardwareObservationOptions())
  const pin = JSON.stringify(failed)
  expect(readQuality(failed.evidence[''], failed.capturedAt)).toBe('Read failed')
  transport.failed = false
  await client.invalidateQueries({queryKey:['runtime-observation','hardware']})
  const recovered = await client.fetchQuery(hardwareObservationOptions())
  expect(readQuality(recovered.evidence[''],recovered.capturedAt)).toBe('Within refresh window')
  expect(JSON.stringify(failed)).toBe(pin)
  expect(objectsIn(recovered.content.tree).some(r => pathKey(r.path)==='utilities/node-a')).toBe(true)
  expect(objectsIn(recovered.content.tree).some(r=>r.place.meter?.used===0)).toBe(true)
  expect(readQuality(recovered.evidence[''],new Date(Date.parse(recovered.capturedAt)+61000).toISOString())).toBe('Stale')
  expect(readQuality([{...recovered.evidence[''][0],evaluatedAt:undefined}],recovered.capturedAt)).toBe('Unknown measurement time')
  client.clear()
})
// 2026-11-22 capture audit: adapters catch read failures, so cancellation must not publish a partial snapshot.
it('does not publish a cancelled capture', async () => {
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}})
  let release!: () => void
  transport.gate = new Promise<void>(resolve => { release = resolve })
  const pending = client.fetchQuery(hardwareObservationOptions()).catch(error => error)
  await waitFor(() => expect(transport.calls.length).toBeGreaterThan(0))
  await client.cancelQueries({queryKey:['runtime-observation','hardware']})
  release()
  expect(await pending).toBeInstanceOf(Error)
  expect(client.getQueryData(['runtime-observation','hardware'])).toBeUndefined()
  client.clear()
})
