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
    expect(queueView([{ repo: 'bifrost-platform', waiting: [], on_main: [] }])).toMatchObject({ unread: [], waiting: [] })
  })
})

const reads = vi.hoisted(() => ({ queue: [] as QueueRepo[] }))
vi.mock('@/api/client', async original => ({
  ...await original<object>(),
  authedFetch: vi.fn(async () => { throw new Error('release readings: HTTP 502') }),
}))
vi.mock('../releaseReportReads', () => ({
  fetchRunning: vi.fn(async () => []),
  fetchQueue: vi.fn(async () => reads.queue),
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
    expect(within(card).getByText('Nothing waiting in the repositories read.')).toBeTruthy()
  })
  it('says nothing waiting only when every repository was read and none waits', async () => {
    reads.queue = [{ repo: 'bifrost-platform', waiting: [], on_main: [] }]
    const card = await waitingCard()
    expect(await within(card).findByText('Nothing waiting: every ready/ branch is on main.')).toBeTruthy()
    expect(within(card).queryByText(/^Not read:/)).toBeNull()
  })
})
