import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// Audit 2026-12-03 (sha256:b84ba637…, PROD 70aad7bd): while GET /agentrt/ledger/lines had not answered (47 s on the
// first open after a release), the Work line said "lanes: no ledger names them", a conclusion drawn from no read. It
// now says the ledger is still being read; a failed read names its error.
const at = new Date(Date.now() - 20 * 60_000).toISOString()
vi.mock('@/api/seatStatus', async orig => ({ ...(await orig<typeof import('@/api/seatStatus')>()),
  fetchSeatBoard: async () => ({ seats: [{ seat: 'thread:local_ui', message_id: 'm', at, goal: 'g', doing: 'pages', percent: 60, percent_basis: '6 of 10 pages', next: 'n', charter: '10-cockpit', age_minutes: 20, stale: false }],
    thresholds: { stale_after_minutes: 120, line_active_hours: 24 } }) }))
vi.mock('@/api/agentThreads', async orig => ({ ...(await orig<typeof import('@/api/agentThreads')>()), fetchAgentThreads: async () => ({ threads: [], hosts: [] }) }))
vi.mock('@/api/approvals', async orig => ({ ...(await orig<typeof import('@/api/approvals')>()), fetchApprovalList: async () => [] }))
vi.mock('@/api/lineage', async orig => ({ ...(await orig<typeof import('@/api/lineage')>()), fetchLineage: async () => ({ days: 2, threads: [] }) }))
vi.mock('@/api/lineReadings', async orig => ({ ...(await orig<typeof import('@/api/lineReadings')>()), fetchLineReadings: async () => new Map() }))
vi.mock('@/api/engineLive', async orig => ({ ...(await orig<typeof import('@/api/engineLive')>()), useEngineLive: () => ({ data: null, isLoading: false }) }))
vi.mock('@/domains/coordination/communication/seatRoster', async orig => ({ ...(await orig<typeof import('@/domains/coordination/communication/seatRoster')>()),
  fetchSeatRoster: async () => ({ seats: [{ seat: '10-cockpit', thread: 'thread:local_ui', domain: 'cockpit' }] }) }))
vi.mock('@/pages/shell/owner/useAuditConclusions', () => ({ useAuditConclusions: () => ({ conclusions: [] }) }))
vi.mock('@/api/ledgerLines', async orig => ({ ...(await orig<typeof import('@/api/ledgerLines')>()),
  fetchLedgerLines: () => new Promise(() => {}), fetchLedgerLine: () => new Promise(() => {}) }))
vi.mock('@/api/progressReadings', async orig => {
  const real = await orig<typeof import('@/api/progressReadings')>()
  return { ...real, fetchProgressReadings: async () => real.progressReadingsOf([
    { name: 'law_landing_by_domain', labels: { domain: 'cockpit' }, value: 0.5 },
    { name: 'lane_last_commit_age_days', labels: { lane: 'LANE-UIDESIGN' }, value: 0.5, note: '' },
    { name: 'lane_last_commit_age_days', labels: { lane: 'TD-602' }, value: 9, note: 'stopped: no landed commit for more than 7 days' },
  ]) }
})

import { LinesNow } from '../LinesNow'

afterEach(cleanup)

describe('LinesNow lanes before the ledger answers', () => {
  it('says the ledger is still being read instead of that no ledger names the lanes', async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><LinesNow /></QueryClientProvider>)
    const progress = await screen.findByText('law landing (cockpit) 50%')
    const row = progress.closest('[data-line-progress]') as HTMLElement
    expect(within(row).getByText('lanes: reading the ledger…')).toBeTruthy()
    expect(row.textContent).not.toContain('no ledger names them')
  })
})
