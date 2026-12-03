import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// Duty re-rating of Lines 2026-12-03 (PROD 3fb417826): an old session that still declares a charter carried that
// charter's ledger as if it sat the seat; the ledger goes only to the session the roster seats. Control:
// LinesNowProgress.test.tsx, where the roster seats the reporting session and its ledger shows.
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
  fetchSeatRoster: async () => ({ seats: [{ seat: '10-cockpit', thread: 'thread:local_new', domain: 'cockpit' }] }) }))
vi.mock('@/pages/shell/owner/useAuditConclusions', () => ({ useAuditConclusions: () => ({ conclusions: [] }) }))
vi.mock('@/api/ledgerLines', async orig => ({ ...(await orig<typeof import('@/api/ledgerLines')>()),
  fetchLedgerLines: async () => ({ computed_at: '', lines: [{ id: '10-cockpit', goal: 'glance on a phone', counts: {}, unmeasured: 1, items: 5, done: 7, last_evidence_at: null, last_write_at: at,
    liveness: { thread: 'local_ui', lamp: 'ok', reason: '', last_status_at: null, last_commit_at: null, last_ledger_at: null } }] }),
  fetchLedgerLine: async (id: string) => ({ id, items: [{ id: `${id}/I1`, work: ['LANE-UIDESIGN'] }, { id: `${id}/I2`, work: ['TD-602'] }] }) }))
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

describe('LinesNow seated ledger', () => {
  it('does not hang a charter\'s ledger on a session the roster does not seat', async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><LinesNow /></QueryClientProvider>)
    const mark = await screen.findByText('Not seated · ledger with the seated session')
    const card = mark.closest('li')!
    expect(within(card).queryByText(/^Ledger /)).toBeNull()
    expect(within(card).getByText('lanes: no ledger names them')).toBeTruthy()
  })
})
