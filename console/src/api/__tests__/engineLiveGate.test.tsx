import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

const wire = vi.hoisted(() => ({ read: vi.fn(), latest: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a), recordServerContact: () => {} }))
vi.mock('@/api/agentRuntimeEvents', () => ({ fetchLatestEvents: wire.latest, fetchEventsAfter: vi.fn() }))
vi.mock('@/domains/foundation/bus/useBusStream', () => ({ useBusStream: () => ({ connection: 'connected', events: [], receipts: [] }) }))
vi.mock('@/domains/foundation/bus/busNextgen', () => ({ fetchBusContract: async () => ({}) }))
vi.mock('@/domains/foundation/bus/communication', () => ({ busFacts: () => [] }))
vi.mock('@/api/seatStatus', () => ({ fetchSeatStatuses: async () => [] }))
vi.mock('@/api/lineage', () => ({ fetchLineage: async () => ({ threads: [] }) }))
vi.mock('@/api/agentThreads', () => ({ fetchAgentThreads: async () => ({ threads: [] }) }))

import { ENGINE_LIVE_RETRY } from '@/api/engineLive'
import { useCommunicationObservation } from '@/domains/coordination/communication/useCommunication'
import { HardwareEvidence } from '@/pages/shell/infrastructure/HardwareEvidence'

const delays = ENGINE_LIVE_RETRY.delaysMs
beforeEach(() => { ENGINE_LIVE_RETRY.delaysMs = [0, 0, 0]; wire.latest.mockResolvedValue({ events: [], next: '' }) })
afterEach(() => { cleanup(); wire.read.mockReset(); wire.latest.mockReset(); ENGINE_LIVE_RETRY.delaysMs = delays })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const urls = () => wire.read.mock.calls.map(c => String(c[0]))
/** /engine/v1/live answers only when `answer` is called; every other read answers an empty JSON body. */
function holdLive() {
  let answer!: (r: Response) => void
  wire.read.mockImplementation((url: string) => url === '/engine/v1/live' ? new Promise<Response>(r => { answer = r }) : Promise.resolve(json({})))
  return (r: Response) => answer(r)
}
const wrapper = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

// 2026-12-02 PROD engine observation (risk 2): on a cold load the hardware read went to the platform before the
// engine's live answer came, 19 platform reads each load. It now waits for that answer.
// 2026-12-02: the hardware read has no platform copy any more (923ce46b6), so there is no platform read to hold
// back while live is unanswered; the down case below still covers it.
// Same observation (risk 2): the communication ledger reads (events, threads, statuses, lineage) wait the same way.
it('communication reads no ledger while live is unanswered, then the engine where it serves the read', async () => {
  const answer = holdLive()
  renderHook(() => useCommunicationObservation(), { wrapper: wrapper() })
  await waitFor(() => expect(urls()).toEqual(['/engine/v1/live']))
  expect(wire.latest).not.toHaveBeenCalled()
  answer(json({ live: true, reads: { routes: ['/engine/v1/communication'], listed: {} } }))
  await waitFor(() => expect(urls()).toContain('/engine/v1/communication'))
  expect(wire.latest).not.toHaveBeenCalled()
})

// Same observation (risks 1 and 4): a down engine is said with its reason, and no hardware is shown in its place.
it('hardware says the UI engine was not reached when live gets no answer, and reads no platform data', async () => {
  wire.read.mockResolvedValue(json({ error: 'bad gateway' }, 502))
  render(<HardwareEvidence />, { wrapper: wrapper() })
  fireEvent.click(screen.getByRole('button', { name: 'Show hardware evidence' }))
  const row = await screen.findByRole('alert')
  expect(row.textContent).toContain('Hardware not read')
  expect(row.textContent).toContain('UI engine not reached: HTTP 502 (4 tries)')
  expect(urls().some(u => u.startsWith('/api/'))).toBe(false)
})
