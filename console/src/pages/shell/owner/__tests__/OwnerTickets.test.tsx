// 2026-12-02, Ledger line (administration brief 2026-11-24): Plan → Tickets says what reached the Owner today by
// channel, each daily card listed, from the approval records and the cards; it reads the engine where the engine says
// it serves both reads (STG) and the platform directly elsewhere, and a failed read says why instead of drawing 0.
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({ viewer_env: 'prod', fail: false }))
const direct = vi.hoisted(() => [] as string[])
const engine = vi.hoisted(() => [] as string[])
const READINGS = vi.hoisted(() => ({
  as_of: '2026-11-24T15:00:00Z', zone: 'America/Chicago', six_classes: { H5: 'signed rules and the trust root' },
  days: [{ day: '2026-11-24', to_owner: { law: [729], six: [745], daily: [741, 742], six_by_class: { H5: [745] } } }],
  open: [{ number: 742, action: 'owner_run_command', holder: 'owner', since: '2026-11-24T14:50:00Z' }],
}))
const CARDS = vi.hoisted(() => ({ approvals: [
  { number: 741, action: 'apply_manifest', status: 'executed', track: 'daily', requester_thread: '6 Compute', created_at: '2026-11-24T03:50:00Z' },
  { number: 742, action: 'owner_run_command', status: 'pending', track: 'daily', requester_thread: '3 CI', created_at: '2026-11-24T14:50:00Z' },
] }))
vi.mock('@/api/engineLive', async importOriginal => ({ ...(await importOriginal<typeof import('@/api/engineLive')>()), useEngineLive: () => engineLiveFor(env.viewer_env) }))
vi.mock('@/api/approvals', () => ({
  viewerRead: async (_label: string, path: string) => {
    direct.push(path)
    if (env.fail) throw new Error('Approval readings: HTTP 403 viewer token required')
    return new Response(JSON.stringify(path.startsWith('/api/v1/readings/') ? READINGS : CARDS))
  },
}))
vi.mock('@/api/engine', async importOriginal => ({
  ...(await importOriginal<typeof import('@/api/engine')>()),
  readEngine: async (path: string, opts: { query?: Record<string, string> }) => {
    engine.push(path + '?' + new URLSearchParams(opts.query).toString())
    return { reached: true, model: 'agents', capturedAt: 'x', identity: null, evidence: [], data: opts.query?.read === 'approval-readings' ? READINGS : CARDS }
  },
}))
import { OwnerTickets } from '../OwnerTickets'
import { engineLiveFor } from '@/test/engineLive'

afterEach(() => { cleanup(); direct.length = 0; engine.length = 0; env.fail = false })
const show = () => render(<QueryClientProvider client={new QueryClient()}><OwnerTickets /></QueryClientProvider>)

it('lists each daily card that reached the Owner, read from the platform on PROD', async () => {
  env.viewer_env = 'prod'
  show()
  expect(await screen.findByText('Daily cards · 2')).toBeTruthy()
  await waitFor(() => expect(screen.getByText('6 Compute')).toBeTruthy())
  expect(screen.getByText('classes not declared yet')).toBeTruthy()
  expect(direct).toEqual(expect.arrayContaining(['/api/v1/readings/approvals', '/api/v1/approvals?status=all']))
  expect(engine).toEqual([])
})

it('says why a read failed instead of drawing zero', async () => {
  env.viewer_env = 'prod'; env.fail = true
  show()
  expect(await screen.findByText(/The approval records could not be read: Approval readings: HTTP 403/)).toBeTruthy()
  expect(screen.queryByText('Daily cards · 0')).toBeNull()
})

it('reads both through the engine on STG (control)', async () => {
  env.viewer_env = 'stg'
  show()
  expect(await screen.findByText('Daily cards · 2')).toBeTruthy()
  expect(engine).toEqual(expect.arrayContaining(['/engine/v1/agents?read=approval-readings', '/engine/v1/agents?read=approvals&status=all']))
  expect(direct).toEqual([])
})
