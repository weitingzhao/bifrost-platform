import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { LineageThread } from '@/api/lineage'
import type { SeatBoard } from '@/api/seatStatus'
import { LinesAtAGlance } from '../LinesAtAGlance'

// 2026-12-02, seat freshness: Commit lineage called a line "moving" by the Console's own 24 h while Work → Activity read
// the platform's line_active_hours (GET /agentrt/seats thresholds). The glance now reads the same board: the platform's
// cut when it is there, and "not judged" (each line's last commit only) when it is not.
afterEach(cleanup)

const NOW = new Date('2026-12-02T12:00:00Z')
const thread = (session: string, last_at: string): LineageThread =>
  ({ session, title: session, transcripts: [], first_at: last_at, last_at, commit_count: 0, landed: 0, reached: {}, repos: [] }) as unknown as LineageThread
const threads = [thread('fresh', '2026-12-02T10:00:00Z'), thread('six-hours', '2026-12-02T06:00:00Z')]

function mount(board: SeatBoard | Error) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (board instanceof Error) client.setQueryDefaults(['seat-board'], { queryFn: () => Promise.reject(board) })
  else client.setQueryData(['seat-board'], board)
  return render(<QueryClientProvider client={client}><LinesAtAGlance threads={threads} days={2} now={NOW} selected={null} onSelect={() => {}} /></QueryClientProvider>)
}

describe('LinesAtAGlance', () => {
  it('judges moving by the platform\'s line_active_hours', () => {
    mount({ seats: [], thresholds: { stale_after_minutes: 120, line_active_hours: 4 } })
    expect(screen.getByText('1 moving today')).toBeTruthy()
    expect(screen.getByText(/committed in the last 4 h counts as moving/)).toBeTruthy()
    const moving = [...document.querySelectorAll('[data-line]')].map(b => [b.getAttribute('data-line'), b.getAttribute('data-moving')])
    expect(moving).toEqual([['fresh', 'true'], ['six-hours', 'false']])
  })

  // Positive control for the case above: the same lines with the platform's thresholds missing are not judged at all.
  it('says moving is not judged when the platform gives no thresholds', () => {
    mount({ seats: [], thresholds: null })
    expect(screen.queryByText(/moving today/)).toBeNull()
    expect(screen.getByText(/moving not judged: the platform's active cut was not read/)).toBeTruthy()
    expect([...document.querySelectorAll('[data-line]')].map(b => b.getAttribute('data-moving'))).toEqual(['unknown', 'unknown'])
    expect(screen.getByText('last commit 2 h ago')).toBeTruthy()
  })

  it('says the same when the board cannot be read', async () => {
    mount(new Error('Seat status: HTTP 503'))
    expect(await screen.findByText(/moving not judged: the platform's active cut was not read/)).toBeTruthy()
  })
})
