import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { fetchCITimings } from '@/api/ciTimings'
import { fetchCompare, fetchPipelineRunLogs } from '@/api/delivery'
import { PlatformTimings } from '../PlatformTimings'
import { platformChain, timingRun } from './timingFixture'

vi.mock('@/api/ciTimings',()=>({fetchCITimings:vi.fn()}))
vi.mock('@/api/delivery',()=>({fetchCompare:vi.fn(),fetchPipelineRunLogs:vi.fn()}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
function renderPage(){render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><PlatformTimings chain={platformChain} /></QueryClientProvider>)}
// Origin: relay F brief, 2026-11-15 (ISSUE-29): seconds, scope, selected
// packages, reuse and missing history are seen on a phone, without triggering writes.
it('shows source scope and timing and reads logs only on request',async()=>{
  vi.mocked(fetchCITimings).mockResolvedValue({as_of:'2026-11-15T20:04:00Z',retained:1,limit:60,runs:[timingRun()]})
  vi.mocked(fetchCompare).mockResolvedValue({files:['api/a.go'],reachability:'ok'} as Awaited<ReturnType<typeof fetchCompare>>)
  vi.mocked(fetchPipelineRunLogs).mockResolvedValue({logs:'ok\tp/store\t47.1s'} as Awaited<ReturnType<typeof fetchPipelineRunLogs>>)
  renderPage()
  expect((await screen.findAllByText('internal/server internal/mcp'))[0]).toBeInTheDocument()
  expect(screen.getByText('Skipped by scope')).toBeInTheDocument()
  expect(screen.getByText('35s')).toBeInTheDocument()
  expect(fetchPipelineRunLogs).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'Read scope logs and slow tests'}))
  expect(await screen.findByText('p/store')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button',{name:'STG delivery'}))
  expect(vi.mocked(fetchCITimings).mock.calls.some(c=>c[0]==='bifrost-deliver-platform')).toBe(true)
})
// Origin: relay F retention boundary, 2026-11-15: a failed read cannot become
// "no history", while a successful empty read must explain the retention limit.
it('distinguishes unavailable data from an empty retained window',async()=>{
  vi.mocked(fetchCITimings).mockRejectedValue(new Error('HTTP 502'))
  renderPage()
  expect(await screen.findByRole('alert')).toHaveTextContent('Retained history is unknown')
  expect(screen.queryByText(/No run retained in this window/)).toBeNull()
})
it('explains a successful empty history without fabricating durations',async()=>{
  vi.mocked(fetchCITimings).mockResolvedValue({as_of:'2026-11-15T20:04:00Z',retained:0,limit:60,runs:[]})
  renderPage()
  expect(await screen.findByText(/No run retained in this window/)).toBeInTheDocument()
  expect(screen.queryByText('0s')).toBeNull()
})
// Origin: relay F sample read, 2026-11-15: merge/delivery records do not
// select test scope. Follow their resolved commit to its CI, never invent scope.
it('follows a delivery commit to its CI scope',async()=>{
  vi.mocked(fetchCITimings).mockImplementation(async pipeline=>({as_of:'2026-11-15T20:04:00Z',retained:1,limit:60,runs:[{...timingRun(),name:pipeline==='bifrost-ci-platform'?'ci-one':'delivery-one',pipeline}]}))
  vi.mocked(fetchCompare).mockResolvedValue({files:['api/a.go'],reachability:'ok'} as Awaited<ReturnType<typeof fetchCompare>>)
  renderPage()
  await screen.findByText('Selected run')
  fireEvent.click(screen.getByRole('button',{name:'STG delivery'}))
  expect(await screen.findByText(/This pipeline does not select test scope/)).toBeInTheDocument()
  expect(screen.queryByText('API scope actually tested')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'Inspect CI for this commit'}))
  expect(await screen.findByText('API scope actually tested')).toBeInTheDocument()
  expect(screen.getByText(/1 matching runs loaded/)).toBeInTheDocument()
})

// Origin: 事故 2026-11-15: the live step could not be identified; completed tasks
// previously filled the timeline while a run had no final duration.
it('surfaces all parallel active steps without inventing a progress percentage', async () => {
  const run = {...timingRun(), status:'Unknown', reason:'Running', completion_time:undefined, tasks:[
    {name:'api', task:'test-api', status:'running', results:[], steps:[{name:'test',status:'running'}]},
    {name:'console', task:'test-console', status:'pending', results:[], steps:[{name:'prepare',status:'waiting'}]},
  ]}
  vi.mocked(fetchCITimings).mockResolvedValue({as_of:'2026-11-15T20:04:00Z',retained:1,limit:60,runs:[run]})
  renderPage()
  const status = await screen.findByRole('status')
  expect(status).toHaveTextContent('2 active tasks')
  expect(status).toHaveTextContent('test: running')
  expect(status).toHaveTextContent('prepare: waiting')
  expect(status).toHaveTextContent('no completion percentage is inferred')
})

// (ISSUE-33) the upper attempt selector controls details and later stages.
it('follows the selected CI attempt and limits delivery stages to its commit', async () => {
  const chosen = {...timingRun(), name:'chosen-ci'}
  const other = {...timingRun(), name:'other-ci', revision:'f'.repeat(40)}
  vi.mocked(fetchCITimings).mockImplementation(async pipeline => ({as_of:'2026-11-15T20:04:00Z',retained:2,limit:60,runs: pipeline === 'bifrost-ci-platform' ? [other,chosen] : [{...other,name:'other-delivery',pipeline},{...chosen,name:'chosen-delivery',pipeline}]}))
  render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><PlatformTimings chain={platformChain} ciRun="chosen-ci" ciCommit={chosen.revision} onPickCI={vi.fn()} /></QueryClientProvider>)
  expect(await screen.findByText('Following selected CI run: chosen-ci')).toBeInTheDocument()
  expect(screen.queryByRole('combobox',{name:'Run'})).toBeNull()
  expect(screen.getByText('chosen-ci',{exact:true})).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button',{name:'STG delivery'}))
  expect(await screen.findByRole('option',{name:/chosen-delivery/})).toBeInTheDocument()
  expect(screen.queryByRole('option',{name:/other-delivery/})).toBeNull()
})
