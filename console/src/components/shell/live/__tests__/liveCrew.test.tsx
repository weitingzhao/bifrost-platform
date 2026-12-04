// LANE-UIDESIGN 2026-12-03 (design line's STG review of f746529a2): on Crew the frame's sidebar listed people as flat
// rows, losing departments, who brought whom in, search, asks waiting and Everyone, and showed the read time as each
// person's time. The sidebar now holds the Crew page's own org list.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LETTERS, WF } from '@/pages/shell/crew/__tests__/fixture'

vi.mock('@/api/approvals', async orig => ({ ...(await orig<typeof import('@/api/approvals')>()), fetchApprovalList: vi.fn(async () => []), fetchApprovalSummaries: vi.fn(async () => []) }))
vi.mock('@/api/questions', async orig => ({ ...(await orig<typeof import('@/api/questions')>()), fetchQuestionList: vi.fn(async () => []) }))
vi.mock('@/api/telemetry', async orig => ({ ...(await orig<typeof import('@/api/telemetry')>()), fetchTelemetryAlerts: vi.fn(async () => ({ generated_at: '2026-12-03T17:00:00Z', alerts: [] })) }))
vi.mock('@/api/seatStatus', () => ({ fetchSeatStatuses: vi.fn(async () => []) }))
vi.mock('@/api/workforce', () => ({ WORKFORCE_REFRESH_MS: 60_000, fetchWorkforce: vi.fn(async () => WF) }))
vi.mock('@/api/engineLive', () => ({ useEngineLive: () => ({ data: undefined, isLoading: false, state: 'off' }) }))
vi.mock('@/hooks/useAgentThreads', () => ({ useAgentThreads: () => ({ data: { threads: [] }, isError: false }) }))
vi.mock('@/hooks/usePlatformAuth', () => ({ usePlatformAuth: () => ({ caps: { authenticated: true, principal: 'viewer-a', role: 'viewer', can_operate: false, can_admin: false } }) }))
vi.mock('@/domains/foundation/bus/liveRefresh', () => ({ useLiveInterval: (ms: number) => ms }))
vi.mock('@/domains/coordination/communication/letters', () => ({
  engineLettersOn: () => false, lettersQueryKey: () => ['letters'], lettersSince: () => '2026-11-26T00:00:00Z',
  fetchLetters: vi.fn(async () => ({ letters: LETTERS, read_at: '2026-12-03T17:00:00Z' })),
  lettersQuery: () => ({ queryKey: ['letters'], queryFn: async () => ({ letters: LETTERS, read_at: '2026-12-03T17:00:00Z' }) }),
}))

import { LiveFrame } from '../LiveFrame'

const mount = () => render(
  <QueryClientProvider client={new QueryClient()}>
    <LiveFrame status={{ line: 'All up', tone: 'ok', env: 'stg', onRefresh: () => undefined }}><p>Page body</p></LiveFrame>
  </QueryClientProvider>,
)

describe('LiveFrame on Crew', () => {
  beforeEach(() => { localStorage.clear(); window.history.replaceState(null, '', '/#crew?section=people') })
  it('lists the org by department with search, Everyone and asks waiting, and choosing someone sets the address', async () => {
    mount()
    const nav = await screen.findByRole('navigation', { name: 'Crew' })
    expect(within(nav).getByRole('searchbox', { name: 'Search people and work' })).toBeTruthy()
    expect(within(nav).getByRole('button', { name: /Everyone/ })).toBeTruthy()
    expect(within(nav).getByText('Ops')).toBeTruthy()
    const consoleRow = within(nav).getAllByRole('button').find(b => b.textContent?.includes('Console'))!
    expect(consoleRow.getAttribute('aria-description')).toBe('1 asks waiting for this person')
    fireEvent.click(consoleRow)
    expect(window.location.hash).toBe('#crew?section=people&who=8-ui')
  })
  // LANE-UIDESIGN anchor design 2026-12-03: Crew's anchor is the department; the generic stack (Needs you, Pages,
  // Done) is gone from Crew's sidebar, its views sit in the page head, and the chosen person's web is on the right.
  it('keeps no generic sections, puts the views in the page head and opens the chosen person\'s web on the right', async () => {
    window.history.replaceState(null, '', '/#crew?section=people&who=8-ui')
    mount()
    const nav = await screen.findByRole('navigation', { name: 'Crew' })
    expect(within(nav).queryByText('Needs you')).toBeNull()
    expect(within(nav).queryByText('Done')).toBeNull()
    expect(screen.getByRole('group', { name: 'Crew views' })).toBeTruthy()
    expect(await screen.findByLabelText(/^Around /)).toBeTruthy()
    fireEvent.change(within(nav).getByRole('searchbox', { name: 'Search people and work' }), { target: { value: 'zzz' } })
    expect(within(nav).getByText('Nobody matches.')).toBeTruthy()
  })
  // Design line's STG review of 4a8044349: a bare #crew lit no view, and after closing the right rail the same
  // person could not be opened again.
  // Design line's STG re-check of ff7dcd416: the sidebar hinted ⌘K but nothing listened for it.
  it('opens the search on ⌘K', async () => {
    mount()
    await screen.findByRole('navigation', { name: 'Crew' })
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    expect(window.location.hash).toBe('#loop-search')
  })
  it('lights People on a bare #crew', async () => {
    window.history.replaceState(null, '', '/#crew')
    mount()
    const seg = await screen.findByRole('group', { name: 'Crew views' })
    const people = within(seg).getByRole('button', { name: 'People' })
    expect(people.getAttribute('aria-pressed') ?? people.getAttribute('aria-checked')).toBe('true')
  })
  it('opens the same person again after the right rail was closed', async () => {
    window.history.replaceState(null, '', '/#crew?section=people&who=8-ui')
    mount()
    const nav = await screen.findByRole('navigation', { name: 'Crew' })
    const rail = await screen.findByLabelText(/^Around /)
    fireEvent.click(within(rail).getByRole('button', { name: 'Close' }))
    expect(screen.queryByLabelText(/^Around /)).toBeNull()
    fireEvent.click(within(nav).getAllByRole('button').find(b => b.textContent?.includes('Console'))!)
    expect(await screen.findByLabelText(/^Around /)).toBeTruthy()
  })
})
