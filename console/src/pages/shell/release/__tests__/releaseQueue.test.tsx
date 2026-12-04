import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { queueHeadline, queueView } from '../releaseReportModel'
import type { QueueRepo } from '../releaseReportReads'

// STG 3009b7ab9 review (2026-12-04): on a cold read the ready queue answered 200 with each repository carrying only a
// reason and an empty list, and "Waiting to land" said "Nothing waiting: every ready/ branch is on main."
const coldRead: QueueRepo[] = [
  { repo: 'bifrost-platform', waiting: [], on_main: [], reason: 'the branches were not read: context deadline exceeded' },
  { repo: 'bifrost-trade-infra', waiting: [], on_main: [], reason: 'main was not read: context deadline exceeded' },
]
const mixed: QueueRepo[] = [
  { repo: 'bifrost-platform', on_main: [], waiting: [
    { branch: 'ready/a', head: 'a1', state: 'ci_green', pushed_at: '2026-12-04T09:00:00Z' },
    { branch: 'ready/b', head: 'b1', state: 'ci_green', pushed_at: '2026-12-04T09:10:00Z', reason: 'whether main has the change was not read: timeout' },
    { branch: 'ready/c', head: 'c1', state: 'no_run', reason: 'whether main has the change was not read: timeout; the finished runs were not read: x' },
  ] },
]

describe('ready queue view', () => {
  it('names each repository not read, and counts not known apart from not on main', () => {
    expect(queueView(coldRead).unread.map(u => u.repo)).toEqual(['bifrost-platform', 'bifrost-trade-infra'])
    const v = queueView(mixed)
    expect(v.waiting.map(w => w.x.branch)).toEqual(['ready/b', 'ready/a', 'ready/c'])
    expect([v.notOnMain, v.mainUnread]).toEqual([1, 2])
    expect(queueHeadline(v)).toBe('1 not on main · 2 not known whether on main: ci_green 2 · no_run 1')
    // Control: every repository read and empty is nothing waiting.
    expect(queueView([{ repo: 'bifrost-platform', waiting: [], on_main: [] }])).toMatchObject({ unread: [], waiting: [], stopped: [] })
  })
  // STG 4b846d3a5 (2026-12-04): 46 of 55 "waiting" were refused long ago; the queue now lists them apart as stopped,
  // and the card still shows them, folded, not dropped. Control: a branch in waiting stays waiting.
  it('lists stopped branches apart from waiting', () => {
    const v = queueView([{ repo: 'bifrost-platform', on_main: [],
      waiting: [{ branch: 'ready/w', head: 'w1', state: 'ci_running' }],
      stopped: [{ branch: 'ready/old', head: 'o1', state: 'refused', pushed_at: '2026-11-30T09:00:00Z' }, { branch: 'ready/red', head: 'r1', state: 'ci_red', pushed_at: '2026-12-01T09:00:00Z' }] }])
    expect(v.waiting.map(w => w.x.branch)).toEqual(['ready/w'])
    expect(v.stopped.map(w => w.x.branch)).toEqual(['ready/red', 'ready/old'])
  })
})

const reads = vi.hoisted(() => ({ queue: [] as QueueRepo[], fail: false }))
vi.mock('@/api/client', async original => ({
  ...await original<object>(),
  authedFetch: vi.fn(async () => { throw new Error('release readings: HTTP 502') }),
}))
vi.mock('../releaseReportReads', () => ({
  fetchRunning: vi.fn(async () => []),
  fetchQueue: vi.fn(async () => { if (reads.fail) throw new Error('ready queue: HTTP 503'); return reads.queue }),
  fetchUnreleased: vi.fn(async () => ({})),
}))

async function waitingCard() {
  const { ReleaseReport } = await import('../ReleaseReport')
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReleaseReport /></QueryClientProvider>)
  return screen.findByRole('region', { name: 'Waiting to land' })
}

describe('Waiting to land', () => {
  it('says which repositories were not read instead of nothing waiting', async () => {
    reads.queue = coldRead
    const card = await waitingCard()
    expect(await within(card).findByText('Not read: platform — the branches were not read: context deadline exceeded')).toBeTruthy()
    expect(within(card).getByText('Not read: trade-infra — main was not read: context deadline exceeded')).toBeTruthy()
    expect(within(card).queryByText(/every ready\/ branch is on main/)).toBeNull()
    // STG 4b846d3a5 review (2026-12-04): with every repository unread there are no "repositories read" to speak of.
    expect(within(card).queryByText(/Nothing waiting/)).toBeNull()
  })
  it('says nothing waits in the repositories read when only some were read', async () => {
    reads.queue = [coldRead[0], { repo: 'bifrost-trade-infra', waiting: [], on_main: [] }]
    const card = await waitingCard()
    expect(await within(card).findByText('Nothing waiting in the repositories read.')).toBeTruthy()
  })
  // STG 4b846d3a5 review (2026-12-04): a failed queue read said only "Not read."; it carries why.
  it('says why when the whole queue read fails', async () => {
    reads.fail = true
    try {
      const card = await waitingCard()
      // The queue read retries once before it fails.
      expect(await within(card).findByText('Not read: ready queue: HTTP 503', undefined, { timeout: 4000 })).toBeTruthy()
    } finally { reads.fail = false }
  })
  it('says nothing waiting only when every repository was read and none waits', async () => {
    reads.queue = [{ repo: 'bifrost-platform', waiting: [], on_main: [] }]
    const card = await waitingCard()
    expect(await within(card).findByText('Nothing waiting: every ready/ branch is on main.')).toBeTruthy()
    expect(within(card).queryByText(/^Not read:/)).toBeNull()
  })
  // STG 4b846d3a5: stopped branches are not on main, so "every ready/ branch is on main" would be false; they show folded.
  it('shows stopped branches folded and does not call them on main', async () => {
    reads.queue = [{ repo: 'bifrost-platform', waiting: [], on_main: [], stopped: [{ branch: 'ready/old', head: 'o1', state: 'refused' }] }]
    const card = await waitingCard()
    expect(await within(card).findByText('Nothing waiting to land.')).toBeTruthy()
    expect(within(card).getByText('1 stopped: refused, CI red or idle; only a new push moves them')).toBeTruthy()
    // STG 29042cf37 review (2026-12-04): the fold's row was 16px high at 1440; it is at least 40.
    expect(within(card).getByText('1 stopped: refused, CI red or idle; only a new push moves them').className).toContain('min-h-10')
    expect(within(card).queryByText(/every ready\/ branch is on main/)).toBeNull()
  })
})
