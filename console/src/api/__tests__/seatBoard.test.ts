import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchSeatBoard, linesOf } from '@/api/seatStatus'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { ENGINE_FOR_TESTS, engineFromPlatform } from '@/test/engineAnswers'

// Ledger item 13 (2026-12-02): Status → Lines judged stale statuses and active lines by 120 min / 24 h kept in the
// page; GET /seats now gives each row's age and stale flag and the thresholds block (agentrt 5a04501ef).
describe('seat board', () => {
  afterEach(() => vi.unstubAllGlobals())
  // 2026-12-05, 10-cockpit/I92 (ZONE-2): read only through the engine (agents · seat-board), the platform answer as its data.
  it('reads the rows with their stale flag and the thresholds block', async () => {
    setEngineLiveSnapshot(ENGINE_FOR_TESTS)
    vi.stubGlobal('fetch', engineFromPlatform(vi.fn(async () => new Response(JSON.stringify({
      seats: [{ seat: 'thread:a', at: '2026-12-02T00:00:00Z', age_minutes: 300, stale: true }],
      thresholds: { stale_after_minutes: 120, line_active_hours: 24 },
    })))))
    const board = await fetchSeatBoard()
    expect(board.thresholds).toEqual({ stale_after_minutes: 120, line_active_hours: 24 })
    expect(board.seats[0]).toMatchObject({ stale: true, age_minutes: 300 })
  })
  it('counts a quiet line as active within the hours the platform gives', () => {
    const now = new Date('2026-12-02T12:00:00Z')
    const threads = [{ thread: 's', session: 's', at: '2026-12-01T22:00:00Z', status: 'idle', quiet_seconds: 1, title: 'S' }] as never[]
    expect(linesOf([], threads, [], [], now, 24)).toHaveLength(1)
    expect(linesOf([], threads, [], [], now, 6)).toHaveLength(0)
  })
})
