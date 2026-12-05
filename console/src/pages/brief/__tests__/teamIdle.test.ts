import { describe, expect, it } from 'vitest'
import { idleView } from '../teamIdle'

// LANE-FACE3-NOW, task m_01M93MS1SF, 2026-12-05: the round-3 draft's "who is idle and why" takes each side's reason as
// the coordination read gives it (letter m_01M93QVG41: team-idle reasons on PROD 12:34 CT; waiting_ci and
// waiting_window in main, not released). The first stall alarm (12-05) read a side waiting on ci-full as stalled: the
// page keeps the CI and window waits apart from quiet, and says them not measured until the read serves them.
const read = (sides: object[]) => ({ ok: true as const, data: { teams: [{ opener: 'thread:local_chief', sides }], sides_read: true } })

describe('idleView', () => {
  it('names the read\'s reasons, those wanting someone to act first', () => {
    const v = idleView(read([
      { thread: 'thread:a', reason: 'working', quiet_minutes: 2 },
      { thread: 'thread:b', reason: 'quiet_on_task', quiet_minutes: 712, open_tasks: 1 },
      { thread: 'thread:c', reason: 'waiting_line', waits_on: 'thread:local_x' },
      { thread: 'thread:d', reason: 'unread_task', open_tasks: 1 },
      { thread: 'thread:e', reason: 'waiting_owner' },
    ]), 'thread:local_chief')
    expect(v.rows.map(r => [r.thread, r.kind])).toEqual([['d', 'unread_task'], ['b', 'quiet_on_task'], ['e', 'waiting_owner_card'], ['c', 'waiting_line'], ['a', 'working']])
    expect(v.rows[3].waitsOn).toBe('local_x')
    expect(v.counts.working).toBe(1)
    expect(v.counts.queue_empty).toBe(0)
  })
  // 2026-12-05: the platform serves waiting_ci and waiting_window since its 12-05 PROD release, so an absent one is 0, not unmeasured.
  it('counts waiting on CI and on the window like every other reason', () => {
    expect(idleView(read([{ thread: 'a', reason: 'working' }]), null).counts.waiting_ci).toBe(0)
    const v = idleView(read([{ thread: 'a', reason: 'waiting_ci' }]), null)
    expect(v.counts.waiting_ci).toBe(1)
    expect(v.rows[0].label).toBe('Waiting on CI')
  })
  // Its control: a read that failed draws no rows and says why, not "everyone free".
  it('a failed read says why and draws nothing', () => {
    expect(idleView({ ok: false, reason: 'HTTP 502' }, null)).toMatchObject({ rows: [], reason: 'team not read: HTTP 502' })
  })
})
