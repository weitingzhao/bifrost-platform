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

// Task m_01M941NTAY (10-cockpit/I26), 2026-12-05: the metrics line had eighteen letters unread for two hours and the
// design seat sat about 50 minutes in a foreground wait with mail unread; neither showed on the page. The team read's
// unheard threads (comm desk 52710d60) are listed under Who is idle, busy ones said apart; a read without the field
// says mail waiting is not measured, not none.
describe('mail waiting unread', () => {
  const withMail = (extra: object) => ({ ok: true as const, data: { teams: [], sides_read: true, ...extra } })
  it('lists each unheard thread with its count and wait, longest first, busy said apart', () => {
    const v = idleView(withMail({ unheard_after_minutes: 30, mail_read: true, unheard: [
      { thread: 'thread:local_m', unread: 18, oldest_at: '2026-12-05T18:55:00Z', waiting_minutes: 120 },
      { thread: 'thread:local_d', unread: 3, oldest_at: '2026-12-05T20:09:00Z', waiting_minutes: 48, busy: true },
    ] }), 'thread:local_chief')
    expect(v.reason).toMatch(/no side session heard/)
    expect(v.mail?.rows.map(m => [m.thread, m.unread, m.waitingMinutes, m.busy])).toEqual([['local_m', 18, 120, false], ['local_d', 3, 48, true]])
    expect(v.mail?.rows[1].label).toBe('in a foreground wait: letters unread')
  })
  it('says none when the list is empty, and not measured when the read has no such field', () => {
    expect(idleView(withMail({ unheard: [], unheard_after_minutes: 30 }), null).mail?.reason).toBe('no thread has a letter waiting unread over 30 min')
    expect(idleView(withMail({}), null).mail?.reason).toMatch(/^mail waiting not measured/)
    expect(idleView(withMail({ unheard: [], mail_read: false }), null).mail?.reason).toMatch(/^mail waiting not read/)
  })
})

// Task m_01M94381TB (10-cockpit/I29), 2026-12-05: on PROD part=idle every row read local_…, so nobody could tell which
// line it was; and local_ff908947 read "quiet 942 min" above and "in a foreground wait" below. A row leads with the
// map's name (the id stays in the title), and a side that has mail waiting says it on its own row, once.
describe('who is idle, by name', () => {
  const data = { teams: [{ opener: 'thread:local_chief', sides: [{ thread: 'thread:local_ff908947-49a5', reason: 'working', quiet_minutes: 942, waits_on: 'thread:local_x' }] }], sides_read: true,
    unheard_after_minutes: 30, unheard: [
      { thread: 'thread:local_ff908947-49a5', unread: 3, oldest_at: '2026-12-05T01:00:00Z', waiting_minutes: 1213, busy: true },
      { thread: 'thread:local_9cfcf96d-24e6', unread: 5, oldest_at: '2026-12-05T05:00:00Z', waiting_minutes: 973, busy: true },
    ] }
  it('names each thread from the map, and says a side\'s mail on its row only', async () => {
    const { threadLead } = await import('../teamIdle')
    const v = idleView({ ok: true, data }, 'thread:local_chief', { 'local_ff908947-49a5': 'ui-console', local_x: '5-approvals' })
    expect(v.rows[0]).toMatchObject({ name: 'ui-console', waitsOn: '5-approvals', mail: { unread: 3, waitingMinutes: 1213 } })
    expect(v.mail?.rows.map(m => m.thread)).toEqual(['local_9cfcf96d-24e6'])
    expect(threadLead(v.mail!.rows[0].thread, v.mail!.rows[0].name)).toBe('unnamed 9cfcf96d') // 12-06 task m_01M94KZVMG: as the who column says a session with no name
  })
})

// 2026-12-05 (round3-candidates 15, PROD part=idle 17:05 CT): one session drew two rows in Who is idle when the
// team read heard it twice; a session is one row, its newest beat kept.
describe('who is idle: one row a session', () => {
  it('keeps a thread heard twice once, with its newest beat', () => {
    const v = idleView({ ok: true, data: { teams: [
      { opener: 'thread:local_a', sides: [{ thread: 'thread:local_b', last_beat: '2026-12-05T20:00:00Z', reason: 'queue_empty' }, { thread: 'thread:local_b', last_beat: '2026-12-05T21:00:00Z', reason: 'working' }] },
    ] } }, 'local_a')
    expect(v.rows.map(r => [r.thread, r.kind])).toEqual([['local_b', 'working']])
    expect(v.counts.working).toBe(1)
    expect(v.counts.queue_empty).toBe(0)
  })
})
