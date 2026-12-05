import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchSeatBoard } from '@/api/seatStatus'

afterEach(() => wire.read.mockReset())

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown) => ({ version: 1, model: 'agents:seat-board', capturedAt: '2026-12-05T15:00:00Z', provenance: 'live', evidence: [], data })

// 2026-12-05 (ZONE-2, LANE-UIENGINE): City, Status → Lines, Work → Activity and LinesAtAGlance read the seat board
// (GET /api/v1/agentrt/seats) directly; engine 0.20.0 serves it as agents/seat-board, passed through unchanged.
it('reads the seat board through the engine where it serves agents/seat-board, the thresholds as the platform gives them', async () => {
  setEngineLiveSnapshot({ routes: [], listed: { agents: ['seat-board'] } })
  wire.read.mockResolvedValueOnce(json(envelope({ seats: [{ seat: 'thread:a', stale: false }], thresholds: { stale_after_minutes: 120, line_active_hours: 24 } })))
  const board = await fetchSeatBoard()
  const url = new URL(String(wire.read.mock.calls[0][0]), 'http://x')
  expect({ path: url.pathname, read: url.searchParams.get('read') }).toEqual({ path: '/engine/v1/agents', read: 'seat-board' })
  expect(board.thresholds).toEqual({ stale_after_minutes: 120, line_active_hours: 24 })
  expect(board.seats[0]).toMatchObject({ seat: 'thread:a' })
})
