import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { fetchCITimings } from '@/api/ciTimings'
import { engineLiveQuery, type EngineLive } from '@/api/engineLive'
import { engineRunReportOptions } from '@/domains/delivery/observation-report/engineRun'
import { RunTimingDetail } from '../RunTimingDetail'
import { platformChain, timingRun } from './timingFixture'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/ciTimings', () => ({ fetchCITimings: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a), recordServerContact: () => {} }))
afterEach(() => { cleanup(); vi.resetAllMocks() })
const run = { ...timingRun(), name: 'exact-run', pipeline: 'bifrost-ci-platform', revision: 'input-revision', status: 'VendorWaiting',
  results: [{ name: 'platform-commit', value: 'output-commit' }],
  tasks: [{ name: 'exact-task', task: 'check', status: 'unknown', results: [], steps: [{ name: 'check', status: 'terminated', exit_code: 0 }] }] }
const evidence = [{ source: '/api/v1/delivery/pipelines/bifrost-ci-platform/timings?limit=60&run=exact-run', receivedAt: '2026-11-23T06:00:05Z', evaluatedAt: '2026-11-23T06:00:00Z', outcome: 'read' }]
const taskKey = JSON.stringify(['task-run', 'bifrost-ci-platform', 'exact-run', 'exact-task'])
// The engine's run report (bifrost-engine src/report.ts runReport), as /engine/v1/report?kind=run answers it.
const report = { version: 1, id: '["run-report"]', capturedAt: '2026-11-23T06:00:05Z', scope: 'Current Platform host / bifrost-ci-platform / exact-run', evidence,
  panels: [{ id: 'run', label: 'Run record', blocks: [{ kind: 'facts', rows: [{ label: 'Input revision', value: 'input-revision' }, { label: 'Status', value: 'VendorWaiting' }] },
    { kind: 'table', head: [{ label: 'Task run' }], rows: [{ key: taskKey, open: taskKey, cells: ['exact-task'] }], empty: 'No task records retained.' }] }],
  objects: { [taskKey]: { label: 'exact-task', evidence, blocks: [{ kind: 'facts', rows: [{ label: 'Exit code', value: '0' }] }] } } }
const envelope = { version: 1, model: 'report', capturedAt: '2026-11-23T06:00:05Z', provenance: 'live', evidence: [], data: report }
const engineCalls = () => wire.read.mock.calls.map(c => String(c[0])).filter(u => u.startsWith('/engine/v1/report'))
const SERVES_REPORT: EngineLive = { routes: ['/engine/v1/report'], listed: {} }
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // 2026-12-02 PROD engine observation: the run source report is the engine's only; here the engine serves it.
  client.setQueryData(engineLiveQuery.queryKey, SERVES_REPORT)
  const view = (name = 'exact-run') => <QueryClientProvider client={client}><RunTimingDetail chain={platformChain} run={{ ...run, name }} showJourney={false} /></QueryClientProvider>
  return { client, view, ...render(view()) }
}

// 2026-11-23 Console audit: exact source reading is optional and cannot replace timing/log functionality.
it('reads only the selected run on demand and preserves the original timing and log controls', async () => {
  wire.read.mockResolvedValue(Response.json(envelope))
  setup()
  expect(engineCalls()).toEqual([])
  expect(screen.getByRole('button', { name: 'Read scope logs and slow tests' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'check steps' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Read run source report' }))
  const report = within(await screen.findByRole('region', { name: 'Observation report' }))
  await waitFor(() => expect(report.getByText('input-revision')).toBeInTheDocument())
  // 2026-12-02 PROD engine observation: the record is the engine's; the platform timings are not read for it.
  expect(engineCalls()).toEqual(['/engine/v1/report?kind=run&pipeline=bifrost-ci-platform&run=exact-run'])
  expect(fetchCITimings).not.toHaveBeenCalled()
  expect(report.getByText('VendorWaiting')).toBeInTheDocument()
  fireEvent.click(report.getByRole('button', { name: 'exact-task' }))
  const detail = within(report.getByRole('region', { name: 'Selected report object' }))
  expect(detail.getByText('0')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Read scope logs and slow tests' })).toBeInTheDocument()
})

// Failed refresh must expose retained-source time; a new run must not inherit the old selection/read opt-in.
it('retains source evidence on refresh failure and resets the report when the selected run changes', async () => {
  wire.read.mockResolvedValue(Response.json(envelope))
  const { client, rerender, view } = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Read run source report' }))
  await screen.findByRole('button', { name: 'exact-task' })
  wire.read.mockRejectedValue(new Error('source offline'))
  await client.refetchQueries({ queryKey: engineRunReportOptions('bifrost-ci-platform', 'exact-run').queryKey })
  // 2026-12-02 PROD engine observation: a failed engine refresh says "UI engine not reached" over the retained report.
  expect(await screen.findByRole('alert')).toHaveTextContent('Showing the previous report')
  expect(screen.getByRole('alert')).toHaveTextContent('UI engine not reached: source offline')
  expect(screen.getByRole('region', { name: 'Report source evidence' })).toHaveTextContent('2026-11-23T06:00:00Z')
  rerender(view('another-run'))
  expect(screen.queryByRole('region', { name: 'Observation report' })).not.toBeInTheDocument()
  expect(engineCalls()).toHaveLength(2)
})
