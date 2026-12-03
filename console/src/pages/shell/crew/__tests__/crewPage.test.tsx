// LANE-UIDESIGN 2026-12-03: Crew is one page; choosing a person shows their desk and letters, Everyone shows the pairs.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LETTERS, WF } from './fixture'

vi.mock('@/api/workforce', () => ({ WORKFORCE_REFRESH_MS: 60_000, fetchWorkforce: vi.fn(async () => WF) }))
vi.mock('@/api/engineLive', () => ({ useEngineLive: () => ({ data: undefined, isLoading: false, state: 'off' }) }))
vi.mock('@/api/seatStatus', () => ({ fetchSeatStatuses: vi.fn(async () => [{ seat: '8-ui', goal: 'Crew page on STG', doing: 'Writing tests', percent: 60, next: 'Push', at: '2026-12-03T17:00:00Z' }]) }))
vi.mock('@/hooks/useAgentThreads', () => ({ useAgentThreads: () => ({ data: { threads: [] }, isError: false }) }))
vi.mock('@/domains/foundation/bus/liveRefresh', () => ({ useLiveInterval: (ms: number) => ms }))
vi.mock('@/domains/coordination/communication/letters', () => ({
  engineLettersOn: () => false, lettersQueryKey: () => ['letters'], lettersSince: () => '2026-11-26T00:00:00Z',
  fetchLetters: vi.fn(async () => ({ letters: LETTERS, read_at: '2026-12-03T17:00:00Z' })),
}))

import { CrewPage } from '../CrewPage'

const mount = () => render(<QueryClientProvider client={new QueryClient()}><CrewPage /></QueryClientProvider>)

describe('CrewPage', () => {
  beforeEach(() => window.history.replaceState(null, '', '/#crew'))
  it('opens on Everyone with the busiest pair', async () => {
    mount()
    expect((await screen.findAllByRole('button', { name: /Console/ })).length).toBeGreaterThan(0)
    expect(screen.getByText(/Busiest pairs/i)).toBeTruthy()
  })
  it('shows the chosen person\'s mission and letters, and keeps who in the hash', async () => {
    const { container } = mount()
    await screen.findAllByRole('button', { name: /Console/ })
    const row = [...container.querySelectorAll<HTMLButtonElement>('.crew-row')].find(b => b.textContent?.includes('Console'))!
    fireEvent.click(row)
    expect(await screen.findByText('Crew page on STG')).toBeTruthy()
    expect(screen.getByText('Debounce the refresh?')).toBeTruthy()
    expect(window.location.hash).toContain('who=8-ui')
  })
})
