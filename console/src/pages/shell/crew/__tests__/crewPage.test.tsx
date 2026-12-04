// LANE-UIDESIGN 2026-12-03: Crew is one page; choosing a person shows their desk and letters, Everyone shows the pairs.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LETTERS, WF } from './fixture'
import { fetchLetters } from '@/domains/coordination/communication/letters'
import { fetchWorkforce } from '@/api/workforce'
import { splitWorkforceNotes } from '../CrewPage'

vi.mock('@/api/workforce', () => ({ WORKFORCE_REFRESH_MS: 60_000, fetchWorkforce: vi.fn(async () => WF) }))
vi.mock('@/api/engineLive', () => ({ useEngineLive: () => ({ data: undefined, isLoading: false, state: 'off' }) }))
vi.mock('@/api/seatStatus', () => ({ fetchSeatStatuses: vi.fn(async () => [{ seat: '8-ui', goal: 'Crew page on STG', doing: 'Writing tests', percent: 60, next: 'Push', at: '2026-12-03T17:00:00Z' }]) }))
vi.mock('@/hooks/useAgentThreads', () => ({ useAgentThreads: () => ({ data: { threads: [] }, isError: false }) }))
vi.mock('@/domains/foundation/bus/liveRefresh', () => ({ useLiveInterval: (ms: number) => ms }))
vi.mock('@/domains/coordination/communication/letters', () => {
  const fetchLetters = vi.fn(async () => ({ letters: LETTERS, read_at: '2026-12-03T17:00:00Z' }))
  return {
    engineLettersOn: () => false, lettersQueryKey: () => ['letters'], lettersSince: () => '2026-11-26T00:00:00Z',
    fetchLetters,
    lettersQuery: () => ({ queryKey: ['letters'], queryFn: () => fetchLetters(), retry: false }),
  }
})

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
  // LANE-UIDESIGN Crew review 2026-12-03: the seat card was a rail of the frame that opened over the page; it is part
  // of the person's own page now, so it shows in a part beside, in another tab and on a phone alike.
  it('carries the seat card in the person\'s page', async () => {
    window.history.replaceState(null, '', '/#crew?section=people&who=8-ui')
    mount()
    expect(await screen.findByRole('region', { name: /^Around / })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Seat card' })).toBeTruthy()
  })
  // 2026-12-04: per-session token usage reached GET /api/v1/agent/threads; a person with no live session says so.
  it('has a Tokens used card that says why it is empty', async () => {
    window.history.replaceState(null, '', '/#crew?section=people&who=8-ui')
    mount()
    const card = await screen.findByRole('region', { name: 'Tokens used' })
    expect(card.textContent).toContain('No live session')
  })
  // STG design review 2026-12-03: letters answered HTTP 422 and Everyone still said no letters between people; a read
  // that failed says not read, never none.
  it('says letters not read, not none, when the letters read fails', async () => {
    vi.mocked(fetchLetters).mockRejectedValueOnce(new Error('letters (engine): HTTP 422'))
    mount()
    expect(await screen.findByText(/Letters could not be read: letters \(engine\): HTTP 422/)).toBeTruthy()
    expect(screen.queryByText('No letters between people in 7 days.')).toBeNull()
    expect(screen.getAllByText('Letters not read.').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/letters not read/).length).toBeGreaterThan(0)
  })
  // STG walk 2026-12-03: the workforce read's two notes ran together as one sentence; each note is its own line.
  it('puts each read note on its own line', async () => {
    vi.mocked(fetchWorkforce).mockResolvedValueOnce({ ...WF, notes: ['First note.', 'Second note.'] } as typeof WF)
    mount()
    expect(await screen.findByText('First note.')).toBeTruthy()
    expect(screen.getByText('Second note.')).toBeTruthy()
  })
  // Design review of STG 671b373e (2026-12-03): a failed ledger read sat folded at the foot as "not measured".
  it('leads with a read note that says something was not read', async () => {
    const miss = 'the ledgers were not read within 5s: doing is null'
    vi.mocked(fetchWorkforce).mockResolvedValueOnce({ ...WF, notes: [miss, 'Tokens are not measured yet.'] } as typeof WF)
    mount()
    const top = (await screen.findByText(miss)).closest('.crew-note')!
    expect(top.parentElement!.classList.contains('crew-main')).toBe(true)
    expect(top.textContent).toContain(miss)
    expect(top.textContent).not.toContain('Tokens are not measured yet.')
  })
  // 2026-12-04, design review on STG after a deploy: the platform's first rebuild after a start says the ledgers were
  // not read within its wait (doing null until the next rebuild); the page led with it as a read failure.
  it('says a ledger not read within the rebuild\'s wait as not read yet, apart from the read errors', async () => {
    const late = 'the ledgers were not read within 5s: doing is null until the next rebuild'
    vi.mocked(fetchWorkforce).mockResolvedValueOnce({ ...WF, notes: [late] } as typeof WF)
    mount()
    const line = await screen.findByText('The ledgers: not read yet, doing fills in on the next rebuild.')
    expect(line.closest('.crew-note')!.getAttribute('data-pending')).toBe('on')
    expect(line.closest('[role="status"]')).toBeNull()
    expect(screen.queryByText(late)).toBeNull()
  })
})

// LANE-UIDESIGN 2026-12-03: in the live frame the page kept its own seat list beside the frame's sidebar, a second sidebar; the frame's list is the only one.
describe('CrewPage in the live frame', () => {
  beforeEach(() => { window.localStorage.setItem('bifrost.console.frame', 'live'); window.history.replaceState(null, '', '/?frame=live#crew?section=people') })
  afterEach(() => { window.localStorage.removeItem('bifrost.console.frame'); window.history.replaceState(null, '', '/#crew') })
  it('has no list of its own and follows the address the sidebar sets', async () => {
    const { container } = mount()
    expect(await screen.findByText(/Busiest pairs/i)).toBeTruthy()
    expect(container.querySelector('.crew-side')).toBeNull()
    window.location.hash = 'crew?section=people&who=8-ui'
    fireEvent(window, new HashChangeEvent('hashchange'))
    expect(await screen.findByText('Crew page on STG')).toBeTruthy()
  })
})

// STG 2026-12-03: just after a deploy every person read Not known and the page said nothing failed; the workforce
// read names the sources it could not read, and the page says so.
describe('awakeUnread', () => {
  it('names how many people the failed sources left not known, and which sources', async () => {
    const { awakeUnread } = await import('../CrewPage')
    const p = (seat: string, value: string, failed?: string[]) => ({ seat, awake: { value, at: '', sources_failed: failed } }) as never
    expect(awakeUnread([p('a', 'awake'), p('b', 'unknown')])).toBeNull()
    expect(awakeUnread([p('a', 'unknown', ['beats']), p('b', 'unknown', ['reads', 'beats']), p('c', 'asleep')]))
      .toBe('Whether 2 people are awake could not be read: beats, reads failed.')
  })
})

// 2026-12-04, design review on STG after a deploy: a cold rebuild's late note is not a failure; a failed read still is.
describe('splitWorkforceNotes', () => {
  it('keeps late, failed and not-measured notes apart', () => {
    expect(splitWorkforceNotes([
      'the edges were not read within 5s: edges is null until the next rebuild',
      'the ledgers were not read: doing is null: timeout',
      'Tokens are not measured yet.',
    ])).toEqual({
      pending: ['The edges: not read yet, edges fills in on the next rebuild.'],
      failed: ['the ledgers were not read: doing is null: timeout'],
      read: ['Tokens are not measured yet.'],
    })
  })
})

