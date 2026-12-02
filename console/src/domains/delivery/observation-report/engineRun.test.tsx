import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ENGINE_LIVE_RETRY } from '@/api/engineLive'
import { fetchEngineReport } from './engineRun'
import { RunSourceReport } from '@/pages/shell/ci/RunSourceReport'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/lib/platformAuth', () => ({ getPlatformOperatorToken: () => 'test-viewer' }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...args: unknown[]) => wire.read(...args) }))
const delays = ENGINE_LIVE_RETRY.delaysMs
beforeEach(() => { ENGINE_LIVE_RETRY.delaysMs = [0, 0, 0] })
afterEach(() => { cleanup(); wire.read.mockReset(); localStorage.clear(); ENGINE_LIVE_RETRY.delaysMs = delays })

// The engine's report of one run, as /engine/v1/report?kind=run answers it (bifrost-engine src/report.ts runReport).
const report = { version: 1, id: '["run-report","bifrost-ci-platform","run-one"]', capturedAt: '2026-11-24T04:00:05Z', scope: 'Current Platform host / bifrost-ci-platform / run-one',
  evidence: [{ source: '/api/v1/delivery/pipelines/bifrost-ci-platform/timings?limit=60&run=run-one', receivedAt: '2026-11-24T04:00:05Z', outcome: 'read' }],
  panels: [{ id: 'run', label: 'Run record', blocks: [{ kind: 'facts', rows: [{ label: 'Run', value: 'run-one' }, { label: 'Input revision', value: 'input-sha' }] }] }], objects: {} }
const envelope = (data: unknown, evidence: unknown[] = report.evidence) => ({ version: 1, model: 'report', capturedAt: '2026-11-24T04:00:05Z', provenance: 'live', evidence, data })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const LIVE = { live: true, reads: { routes: ['/engine/v1/report'], listed: {} } }
const urls = () => wire.read.mock.calls.map(call => String(call[0]))
const show = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><RunSourceReport pipeline="bifrost-ci-platform" run="run-one" /></QueryClientProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Read run source report' }))
}

// 2026-11-24 engine step 6, then 2026-12-02 PROD observation (engine-prod-observation.md): the run report is the
// engine's only; the Console's own timings projection and its compare / localStorage override are gone.
it('reads the run report from the engine with the viewer token, never the platform timings', async () => {
  wire.read.mockImplementation(async (url: string) => json(url === '/engine/v1/live' ? LIVE : envelope(report)))
  show()
  await screen.findByText('input-sha')
  expect(urls().filter(url => url !== '/engine/v1/live')).toEqual(['/engine/v1/report?kind=run&pipeline=bifrost-ci-platform&run=run-one'])
  expect(new Headers(wire.read.mock.calls.find(call => String(call[0]).startsWith('/engine/v1/report'))?.[1].headers).get('Authorization')).toBe('Bearer test-viewer')
  expect(screen.getByText(/Independent exact-run read from the UI engine/)).toBeTruthy()
})

// Same observation, risk 3: a viewer's old localStorage source no longer switches this view to the platform.
it('ignores an old localStorage source override', async () => {
  localStorage.setItem('bifrost.ledger.report-source', 'platform')
  wire.read.mockImplementation(async (url: string) => json(url === '/engine/v1/live' ? LIVE : envelope(report)))
  show()
  await screen.findByText('input-sha')
  expect(urls().some(url => url.includes('/timings'))).toBe(false)
})

// Same observation, risk 1: where no engine runs (nginx page) the report is not available, said so, and nothing is read.
it('says the report is not available where there is no engine', async () => {
  wire.read.mockResolvedValue(new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }))
  show()
  expect((await screen.findByRole('status')).textContent).toContain('Run source report not available here')
  expect(urls()).toEqual(['/engine/v1/live'])
})

// Same observation, risk 1: an engine that does not answer live is down, said with its reason; no platform read.
it('says the UI engine was not reached when live fails, and reads no platform data', async () => {
  wire.read.mockResolvedValue(json({ error: 'bad gateway' }, 502))
  show()
  const row = await screen.findByRole('alert')
  expect(row.textContent).toContain('Run source report not read')
  expect(row.textContent).toContain('UI engine not reached: HTTP 502 (4 tries)')
  expect(urls()).toEqual(Array(4).fill('/engine/v1/live'))
})

// 2026-11-24 engine step 0/6: an engine that could not read says so with its own evidence, never an empty report.
it('turns an engine answer with no report into an error naming its evidence', async () => {
  wire.read.mockResolvedValue(json(envelope(null, [{ source: '/api/v1/delivery/pipelines/p/timings', outcome: 'error', receivedAt: 'x', detail: 'viewer token required' }])))
  await expect(fetchEngineReport({ kind: 'run', pipeline: 'p', run: 'r' })).rejects.toThrow('/api/v1/delivery/pipelines/p/timings: error (viewer token required)')
  wire.read.mockResolvedValue(json({ runs: [] }))
  await expect(fetchEngineReport({ kind: 'run', pipeline: 'p', run: 'r' })).rejects.toThrow('UI engine not reached: the answer is not an engine v1 envelope')
})
