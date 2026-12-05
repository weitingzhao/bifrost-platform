import { describe, expect, it } from 'vitest'
import type { AliveMap } from '../aliveBlocks'
import type { HandedTask } from '../handedOut'
import type { LedgerEntry } from '../lineBlocks'
import { type Lineage, type LiveRead, activityOf, peerOf, recentOf } from '../liveActivity'

const now = Date.parse('2026-12-05T10:00:00Z')
const minAgo = (m: number) => new Date(now - m * 60_000).toISOString()

const item: LedgerEntry = { id: '10-cockpit/I22', title: 'Live plan page', work: ['LANE-FACE2-LIVE'], status: 'pending' } as LedgerEntry
const lineage = (at: string, session = 'local_doer'): Lineage => ({
  threads: [{ session, repos: [{ repo: 'bifrost-platform', commits: [{ repo: 'bifrost-platform', sha: 'abc123def', subject: 'draw the activity row', at, session, work: ['LANE-FACE2-LIVE'], landed: true, reached: [{ env: 'stg', at: minAgo(2), run: 'bifrost-deliver-platform-77' }] }] }] }],
})
const map = (awake: string): AliveMap => ({ domains: [{ domain: 'ui', members: [{ seat: 'ui-design', kind: 'side', thread: 'thread:local_doer', display_name: 'ui-design', awake: { value: awake, last_beat: minAgo(1) } }] }] })
const task = (over: Partial<HandedTask> = {}): HandedTask => ({
  task_id: 'm_1', from: 'thread:local_chief', to: 'thread:local_doer', summary: 'Live plan page', spec: { task: 'do it', context: ['work: LANE-FACE2-LIVE'] },
  at: minAgo(120), state: 'queued', need_by: null, overdue: false, ...over,
})
const live = (l: Lineage, awake = 'awake'): LiveRead => ({ lineage: { ok: true, data: l }, workforce: { ok: true, data: map(awake) } })

// LANE-FACE2-LIVE (1), 2026-12-05: a row moves when the session on it commits; the plan page showed no sign of who
// was on an item or when it last moved.
describe('activity of an in-progress item', () => {
  it('moves within ten minutes of a commit naming its Work key, and names the session', () => {
    const a = activityOf(item, live(lineage(minAgo(3))), [], now)
    expect(a).toMatchObject({ state: 'moving', who: 'ui-design', ago: '3m' })
    expect(a.what).toContain('draw the activity row')
  })

  it('reads a still-unread task letter as being worked on when the session commits under the same key', () => {
    expect(activityOf(item, live(lineage(minAgo(5))), [task()], now).state).toBe('moving')
  })

  it('is not moving after the window: the doer\'s own state instead', () => {
    expect(activityOf(item, live(lineage(minAgo(90)), 'asleep'), [], now)).toMatchObject({ state: 'asleep', ago: '1h' })
  })

  // Work nobody picked up must be visibly not moving, never drawn as quiet-but-fine.
  it('says not measured, and what is missing, when nothing ties anyone to the item', () => {
    const a = activityOf(item, live({ threads: [] }), [], now)
    expect(a.state).toBe('none')
    expect(a.what).toMatch(/no commit .* and no task letter names LANE-FACE2-LIVE/)
    expect(activityOf({ ...item, work: [] }, live({ threads: [] }), [], now).what).toMatch(/no Work key/)
    expect(activityOf(item, { lineage: { ok: false, reason: 'HTTP 502' } }, [], now).what).toContain('HTTP 502')
  })

  it('names the receiver of an unread letter and says it is unread', () => {
    const a = activityOf(item, live({ threads: [] }), [task()], now)
    expect(a).toMatchObject({ state: 'none', who: 'ui-design' })
    expect(a.what).toContain('task letter unread, sent 2h ago')
  })

  it('gives the other side of a handed-out letter its own state', () => {
    expect(peerOf('thread:local_doer', live({ threads: [] }), now)).toBe('ui-design awake · last sign 1m ago')
    expect(peerOf('thread:local_other', live({ threads: [] }), now)).toMatch(/not measured/)
  })
})

// LANE-FACE2-LIVE (2), 2026-12-05: the page had no record of the last day on a line.
describe('Recent', () => {
  it('lists commits, STG, task moves and ledger writes of the last 24 hours, newest first', () => {
    const t = task({ read_at: minAgo(60), delivered_at: minAgo(30), verdict: 'accepted', verdict_at: minAgo(20) })
    const { rows, reason } = recentOf([{ ...item, changed_at: minAgo(10) } as LedgerEntry], live(lineage(minAgo(4))), [t], '10-cockpit', now)
    expect(reason).toBeNull()
    expect(rows.map(r => r.kind)).toEqual(['stg', 'main', 'ledger', 'verdict', 'delivered', 'read', 'sent'])
    expect(rows[0]).toMatchObject({ who: 'bifrost-deliver-platform', item: 'Live plan page', ago: '2m' })
    expect(rows[1].text).toBe('commit on main: draw the activity row (platform)')
  })

  it('leaves out what is older than a day and says why commits are missing', () => {
    const { rows, reason } = recentOf([item], { lineage: { ok: false, reason: 'HTTP 502' } }, [task({ at: minAgo(25 * 60) })], '10-cockpit', now)
    expect(rows).toEqual([])
    expect(reason).toBe('commits not read (HTTP 502)')
  })
})
