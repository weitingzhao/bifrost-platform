import { describe, expect, it } from 'vitest'
import type { AliveMap } from '../aliveBlocks'
import type { HandedTask } from '../handedOut'
import type { LedgerEntry } from '../lineBlocks'
import { type Lineage, type LiveRead, activityOf, flowOf, peerOf, recentOf } from '../liveActivity'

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

// LANE-FACE2-LIVE (1), 2026-12-05: In progress read the same for an item someone works on, one waiting on a release
// and one nobody touched; the plan page said in progress while the line had stopped.
describe('flow of an in-progress item', () => {
  const quiet = live({ threads: [] })
  const flow = (e: LedgerEntry, l: LiveRead, tasks: HandedTask[] = [], release: { text: string; waitedSeconds: number | null } | null = null) =>
    flowOf(e, activityOf(e, l, tasks, now), release, tasks, 'thread:local_chief', l, now)

  it('is doing when a sign of the item is under half an hour old', () => {
    expect(flow(item, live(lineage(minAgo(20)))).kind).toBe('doing')
  })

  it('waits on a release, another line\'s delivery, an acceptance or what the ledger names, saying what and how long', () => {
    expect(flow(item, live(lineage(minAgo(300))), [], { text: 'on STG, not on PROD · 1 commit · waiting 2d', waitedSeconds: 2 * 86400 })).toMatchObject({ kind: 'waiting', what: 'waits on release: on STG, not on PROD · 1 commit · waiting 2d', ago: null })
    expect(flow(item, quiet, [task()])).toMatchObject({ kind: 'waiting', what: 'waits on ui-design to deliver (unread)', ago: '2h' })
    expect(flow(item, quiet, [task({ state: 'delivered', delivered_at: minAgo(45) })]).what).toBe('waits on acceptance: ui-design delivered, unnamed chief has not judged')
    expect(flow({ ...item, status: 'boundary', wait: { what: 'roster:0-2-catalog to serve the map', since: minAgo(180) } } as LedgerEntry, quiet)).toMatchObject({ kind: 'waiting', what: 'waits on roster:0-2-catalog to serve the map', ago: '3h' })
  })

  it('is not moving otherwise, saying for how long, or that no record ties a session to it', () => {
    expect(flow(item, live(lineage(minAgo(300))))).toMatchObject({ kind: 'idle', what: 'last sign: ui-design', ago: '5h' })
    const none = flow(item, quiet)
    expect(none.kind).toBe('idle')
    expect(none.title).toMatch(/missing match, not proof/)
  })

  it('does not wait on a letter the line itself received', () => {
    expect(flow(item, quiet, [task({ from: 'thread:local_x', to: 'thread:local_chief' })]).kind).toBe('idle')
  })
})

// LANE-FACE2-LIVE, 2026-12-05: one release wrote a "reached PROD" row per commit, six rows for one run.
describe('Recent groups a release run', () => {
  it('says one run once, its commits behind it', () => {
    const two: Lineage = { threads: [{ session: 'local_doer', repos: [{ repo: 'bifrost-platform', commits: [
      { repo: 'bifrost-platform', sha: 'a1', subject: 'first', at: minAgo(30), session: 'local_doer', work: ['LANE-FACE2-LIVE'], landed: true, reached: [{ env: 'prod', at: minAgo(5), run: 'bifrost-deliver-platform-prod-9' }] },
      { repo: 'bifrost-platform', sha: 'b2', subject: 'second', at: minAgo(20), session: 'local_doer', work: ['LANE-FACE2-LIVE'], landed: true, reached: [{ env: 'prod', at: minAgo(5), run: 'bifrost-deliver-platform-prod-9' }] },
    ] }] }] }
    const prod = recentOf([item], live(two), [], '10-cockpit', now).rows.filter(r => r.kind === 'prod')
    expect(prod).toHaveLength(1)
    expect(prod[0]).toMatchObject({ who: 'bifrost-deliver-platform-prod', item: 'Live plan page', more: ['first', 'second'] })
    expect(prod[0].text).toBe('2 commits reached PROD: first and 1 more')
  })
})

// LANE-FACE2-LIVE (3), 2026-12-05: what a delivery said it did not verify never reached the page.
describe('a delivery\'s unverified part', () => {
  it('rides on the Recent delivery row, in the deliverer\'s words', () => {
    const t = task({ delivered_at: minAgo(30), state: 'delivered', unverified: 'not checked on Safari' })
    const row = recentOf([item], live({ threads: [] }), [t], '10-cockpit', now).rows.find(r => r.kind === 'delivered')
    expect(row).toMatchObject({ who: 'ui-design', unverified: 'not checked on Safari' })
  })
})

// 10-cockpit/I16, 2026-12-05: Debt said not measured though the register's read was on PROD.
describe('the line\'s debt', () => {
  it('counts the register\'s entries worst first, and says why when the file was not read, never 0', async () => {
    const { debtView, lineDebtOf } = await import('../lineDebt')
    const v = debtView({ ok: true, data: lineDebtOf({ measured: true, count: 2, domains: ['ui'], entries: [{ id: 'TD-234', priority: 'P3', title: 'a' }, { id: 'TD-336', priority: 'P1', title: 'b' }], source: { repo: 'bifrost-trade-infra', path: 'agent-config/TECH_DEBT.md', commit: '2d3625a3fbce0f' } }) })
    expect(v.count).toBe(2)
    expect(v.entries.map(e => e.id)).toEqual(['TD-336', 'TD-234'])
    expect(v.source).toBe('agent-config/TECH_DEBT.md at bifrost-trade-infra@2d3625a3f, domain ui')
    expect(debtView({ ok: true, data: lineDebtOf({ measured: false, why: 'file not read' }) })).toMatchObject({ count: null, reason: 'not measured: file not read' })
    expect(() => lineDebtOf({ entries: [] })).toThrow()
  })
})

// Task m_01M9422BKB (10-cockpit/I16, S9), 2026-12-05: the audit judged S9 part met: Debt had a count but no age. The
// read now serves oldest_id and oldest_days (ledger eb3bcf4a); the page says them as given, and while the map's walk
// is unfinished (ages_measured false) or no entry is dated, it says which, never works an age out itself.
describe('the oldest debt', () => {
  const base = { measured: true, count: 1, entries: [{ id: 'TD-602', title: 'x' }] }
  it('says the read\'s oldest id and days, or why there are none', async () => {
    const { debtView, lineDebtOf } = await import('../lineDebt')
    const of = (extra: object) => debtView({ ok: true, data: lineDebtOf({ ...base, ...extra }) }).oldest
    expect(of({ oldest_id: 'TD-602', oldest_days: 94, source: { ages_measured: true } })).toBe('oldest: TD-602, 94 days')
    expect(of({ oldest_id: '', oldest_days: null, source: { ages_measured: false } })).toMatch(/not finished walking/)
    expect(of({ oldest_id: '', oldest_days: null, source: { ages_measured: true } })).toBe('oldest: not measured — no entry of the line is dated')
    expect(of({})).toBe('oldest: not measured — the debt read serves no age')
    expect(debtView({ ok: true, data: lineDebtOf({ measured: true, count: 0, entries: [] }) }).oldest).toBeNull()
  })
})

// 2026-12-05, task m_01M947C1CQ round 3 (returned c): the items' who column showed a bare session id (01a24438-4bb5-);
// a session is named by the map, through its manifest's thread when the map lists that one, else "unnamed" and 8 chars.
describe('naming a session', () => {
  it('names a harness session by the thread its manifest reports, and an unknown one unnamed with a short id', async () => {
    const { peopleOf, unnamed } = await import('../liveActivity')
    const map = { domains: [{ members: [{ kind: 'side', seat: 'thread:local_abc', thread: 'thread:local_abc', display_name: 'ui-design' }] }] }
    const people = peopleOf(map as never, [{ session: '01a24438-4bb5-4c1f', harness: 'codex', thread: 'local_abc' }])
    expect(people.get('01a24438-4bb5-4c1f')?.name).toBe('ui-design')
    expect(unnamed('01a24438-4bb5-4c1f')).toBe('unnamed 01a24438')
    expect(unnamed('thread:local_9f8e7d6c5b')).toBe('unnamed 9f8e7d6c')
  })
})
