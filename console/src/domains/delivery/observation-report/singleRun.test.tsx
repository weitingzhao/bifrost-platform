import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { engineReportOptions, engineRunReportOptions } from './engineRun'
import { RunReportPreview } from '../../../../fixtures/observation-access/RunReport'
const wire=vi.hoisted(()=>({read:vi.fn()}))
vi.mock('@/lib/platformAuth',()=>({getPlatformOperatorToken:()=> 'test-viewer'}))
vi.mock('@/api/serverContact',()=>({serverFetch:(...args:unknown[])=>wire.read(...args)}))
afterEach(()=>{cleanup();wire.read.mockReset()})
const at='2026-11-23T06:00:10Z'
const evidence=[{source:'/api/v1/delivery/pipelines/bifrost-ci-platform/timings?limit=60&run=run-one',receivedAt:at,evaluatedAt:'2026-11-23T06:00:00Z',outcome:'read'}]
const taskKey=JSON.stringify(['task-run','bifrost-ci-platform','run-one','task-one'])
// The engine's run report (bifrost-engine src/report.ts runReport), as /engine/v1/report?kind=run answers it.
const runReport={version:1,id:'["run-report","bifrost-ci-platform","run-one"]',capturedAt:at,scope:'Current Platform host / bifrost-ci-platform / run-one',evidence,
  panels:[{id:'run',label:'Run record',blocks:[{kind:'facts',rows:[{label:'Run',value:'run-one'},{label:'Status',value:'VendorWaiting'}]},
    {kind:'table',head:[{label:'Task run'},{label:'Status'}],rows:[{key:taskKey,open:taskKey,cells:['task-one','unknown']}],empty:'No task records retained.'}]}],
  objects:{[taskKey]:{label:'task-one',evidence,blocks:[{kind:'table',head:[{label:'Step'},{label:'Status'}],rows:[{key:'0',cells:['check','terminated']}],empty:'No step timestamps retained.'}]}}}
// The engine's log report (bifrost-engine runLogReport), as /engine/v1/report?kind=logs answers it.
const logReport={version:1,id:'["run-logs","host-cluster","cicd","run-one"]',capturedAt:'2026-11-23T06:01:05Z',scope:'host-cluster / cicd / run-one / log tail',objects:{},
  evidence:[{source:'/api/v1/delivery/runs/run-one/logs?ns=cicd',receivedAt:'2026-11-23T06:01:05Z',evaluatedAt:'2026-11-23T06:01:00Z',outcome:'read'}],
  panels:[{id:'logs',label:'Run log evidence',blocks:[{kind:'facts',rows:[{label:'Run',value:'run-one'},{label:'Last log at',value:'Not recorded'}]},{kind:'note',text:'(unavailable: source denied)'}]}]}
const envelope=(data:unknown)=>({version:1,model:'report',capturedAt:at,provenance:'live',evidence:[],data})
const runKey=engineRunReportOptions('bifrost-ci-platform','run-one').queryKey

// 2026-11-23 real workflow audit, moved 2026-12-02 when the Console's own timings projection was removed (PROD
// observation): the single-run reader reads the engine's run record, and the log tail only on request.
it('consumer reads nothing until submit, selects a task and loads only requested logs',async()=>{
  wire.read.mockImplementation(async(url:string)=>Response.json(envelope(url.includes('kind=logs')?logReport:runReport)))
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
  render(<QueryClientProvider client={client}><RunReportPreview/></QueryClientProvider>)
  expect(wire.read).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Run name'),{target:{value:'run-one'}})
  fireEvent.click(screen.getByRole('button',{name:'Read selected run'}))
  await screen.findByText('VendorWaiting')
  expect(wire.read.mock.calls.map(call=>String(call[0]))).toEqual(['/engine/v1/report?kind=run&pipeline=bifrost-ci-platform&run=run-one'])
  expect(new Headers(wire.read.mock.calls[0][1].headers).get('Authorization')).toBe('Bearer test-viewer')
  fireEvent.click(screen.getByRole('button',{name:'task-one'}))
  expect(screen.getByRole('region',{name:'Selected report object'})).toBeTruthy()
  expect(screen.getByText('terminated')).toBeTruthy()
  expect(engineReportOptions({kind:'logs',run:'run-one'},false).enabled).toBe(false)
  fireEvent.click(screen.getByRole('button',{name:"Read this run's log tail"}))
  await screen.findByText('(unavailable: source denied)')
  expect(wire.read).toHaveBeenCalledTimes(2)
  wire.read.mockRejectedValue(new Error('source offline'))
  await client.refetchQueries({queryKey:runKey})
  await waitFor(()=>expect(screen.getByRole('alert').textContent).toContain('Showing the previous report'))
  expect(screen.getByRole('alert').textContent).toContain('UI engine not reached: source offline')
  cleanup();client.clear()
})
