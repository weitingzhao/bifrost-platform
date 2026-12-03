import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// 2026-12-02, the audit line rated Lines partial (PROD 006b3466): a line's progress was its own percent. On Lines the
// percent now stands only inside the signed self-statement, as text; the row's progress is the system's — the ledger's
// computed counts, the domain's law landing and the lane's days since its last landed commit, "stalled" where the
// platform calls the lane stopped.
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

describe('LinesNow progress', () => {
  it('draws progress from system readings and keeps the percent inside the signed statement', async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><LinesNow /></QueryClientProvider>)
    const card = (await screen.findByText('Ledger 7 done · 5 open (1 unmeasured)')).closest('li')!
    const progress = await within(card).findByText('law landing (cockpit) 50%')
    const row = progress.closest('[data-line-progress]')!
    expect(within(row as HTMLElement).getByText('stalled')).toBeTruthy()
    // The stopped lane is counted beside the moving one and listed in full a tap away (duty re-rating 2026-12-03).
    expect(within(row as HTMLElement).getByText('1 stalled · oldest 9.0 d')).toBeTruthy()
    expect((row.querySelector('[data-line-lanes] [data-lane="TD-602"]') as HTMLElement).textContent).toContain('last commit 9.0 d ago')
    expect((row.querySelector('[data-lane="LANE-UIDESIGN"]') as HTMLElement).textContent).not.toContain('stalled')
    // The percent appears once, as text, inside the signed self-statement; no bar, no progress element.
    const statement = card.querySelector('[data-self-statement]') as HTMLElement
    expect(within(statement).getByText('Says 60% · 6 of 10 pages')).toBeTruthy()
    expect(within(statement).getByText(/^Self-statement · 10-cockpit · /)).toBeTruthy()
    expect(card.textContent!.match(/60%/g)).toHaveLength(1)
    expect(card.querySelector('progress, [role="progressbar"]')).toBeNull()
  })
})
