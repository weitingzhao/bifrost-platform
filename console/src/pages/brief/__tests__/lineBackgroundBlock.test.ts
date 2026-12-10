import { describe, expect, it } from 'vitest'
import { LINE_BACKGROUND_SEATS, LINE_BACKGROUND_SOURCE, backgroundThreadsOf, lineBackgroundBlock } from '../lineBackgroundBlock'
import { aliveMapOf } from '../aliveBlocks'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 8-4-cadence/I16: what a line's sessions run in the background. The background shape is the one lineage
// wrote into GET /api/v1/agent/threads (m_01M9E8SP87R6Q9DJRCDBQG3PP2), not yet read from PROD.

const now = Date.parse('2026-12-09T21:00:00Z')
const at = (min: number) => new Date(now - min * 60_000).toISOString()
const map = { domains: [{ domain: 'ui', members: [
  { seat: '8-4-cadence', thread: 'thread:local_a', kind: 'owner', sessions: [{ vendor: 'claude', thread: 's-new' }, { vendor: 'claude', thread: 's-old' }] },
  { seat: 'local_side', thread_title: 'Side work', thread: 'thread:local_side', invited_by: 'thread:local_a', sessions: [{ vendor: 'claude', thread: 's-side' }] },
  { seat: '10-cockpit', thread: 'thread:local_c', kind: 'owner', sessions: [{ vendor: 'claude', thread: 's-c' }] },
] }] }
const row = (thread: string, background?: unknown) => ({ thread, vendor: 'claude', ...(background === undefined ? {} : { background }) })
const jobs = (tasks: unknown[], more?: number) => ({ tasks, ...(more ? { more } : {}), reported_at: at(5) })
const build = (threads: unknown[] | null, hash = '#brief?b=line-background&line=8-4-cadence') => lineBackgroundBlock('line-background', parseBriefHash(hash), {
  [`src:${LINE_BACKGROUND_SOURCE.name}`]: threads ? { ok: true, data: backgroundThreadsOf({ generated_at: at(0), threads, hosts: [] }) } : { ok: false, reason: 'background jobs: HTTP 502' },
  [`src:${LINE_BACKGROUND_SEATS.name}`]: { ok: true, data: aliveMapOf(map) },
} as unknown as BriefSources, now)
const texts = (b: ReturnType<typeof build>) => b.rows.map(r => r.map(c => c.text))

describe('line-background', () => {
  it("lists the line's own jobs and its side sessions', with how long each has run; another line's are left out", () => {
    const b = build([
      row('s-new', jobs([{ id: 'b1', description: 'doorbell', started_at: at(150) }, { id: 'b2', description: 'full test run', started_at: at(20) }])),
      row('s-side', jobs([{ id: 'b3', started_at: at(3) }], 2)),
      row('s-c', jobs([{ id: 'b4', description: 'not ours', started_at: at(3) }])),
    ])
    expect(texts(b)).toEqual([
      ['Side work', 'no description', '3m', '5m ago'], ['Side work', '+2 older', '–', '5m ago'],
      ['8-4-cadence', 'doorbell', '2h', '5m ago'], ['8-4-cadence', 'full test run', '20m', '5m ago'],
    ])
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '5', unit: 'jobs' }, say: 'in 2 sessions · longest 2h: doorbell', scope: '8-4-cadence' })
  })

  it("reads a seat's newest session only: the one before it was reopened no longer runs", () => {
    const b = build([row('s-new', jobs([])), row('s-old', jobs([{ id: 'b9', description: 'old' }]))])
    expect(b.rows).toEqual([])
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '0' }, say: 'nothing running in the background · 1 not reported' })
  })

  it('a line none of whose sessions reported is unmeasured, not 0', () => {
    const b = build([row('s-new', null), row('s-side')])
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, say: 'none of 2 sessions has reported yet' })
    expect(build([], '#brief?b=line-background&line=nope').card).toMatchObject({ state: 'unmeasured', say: 'no session of nope in the roster' })
  })

  it('without a line, every session', () => {
    const b = build([row('s-c', jobs([{ id: 'b4', description: 'theirs', started_at: at(3) }]))], '#brief?b=line-background')
    expect(texts(b)).toEqual([['10-cockpit', 'theirs', '3m', '5m ago']])
    expect(b.notes).toEqual(['2 of 3 sessions never reported: what they run is not known.'])
  })

  // 2026-12-10, the hourly widget check (m_01M9FB3Q7KQGQ0Q663GNVC9E5X): 52 jobs where there were 50.
  it('a session that sits several seats is one row per job, named by them all, and its jobs count once', () => {
    const seats = { domains: [{ domain: 'x', members: ['a-seat', 'b-seat'].map(seat => ({ seat, thread: 'thread:local_z', kind: 'owner', sessions: [{ vendor: 'claude', thread: 's-z' }] })) }] }
    const threads = [row('s-z', jobs([{ id: 'b1', description: 'doorbell', started_at: at(3) }]))]
    const b = lineBackgroundBlock('line-background', parseBriefHash('#brief?b=line-background'), {
      [`src:${LINE_BACKGROUND_SOURCE.name}`]: { ok: true, data: backgroundThreadsOf({ threads }) },
      [`src:${LINE_BACKGROUND_SEATS.name}`]: { ok: true, data: aliveMapOf(seats) },
    } as unknown as BriefSources, now)
    expect(texts(b)).toEqual([['a-seat, b-seat', 'doorbell', '3m', '5m ago']])
    expect(b.card).toMatchObject({ main: { value: '1', unit: 'job' }, say: 'in 1 session · longest 3m: doorbell' })
  })

  it('a failed read says why, and an answer it does not know is refused', () => {
    expect(build(null).card).toMatchObject({ state: 'unmeasured', say: 'read failed: background jobs: HTTP 502' })
    expect(() => backgroundThreadsOf({ nope: 1 })).toThrow(/no list in it/)
    expect(() => backgroundThreadsOf({ threads: [{ vendor: 'claude' }] })).toThrow(/names no session/)
    expect(() => backgroundThreadsOf({ threads: [row('x', { reported_at: at(1) })] })).toThrow(/without tasks/)
  })
})
