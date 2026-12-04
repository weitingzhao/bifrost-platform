import { describe, expect, it, vi } from 'vitest'

const answer = vi.hoisted(() => ({ body: {} as object }))
vi.mock('@/api/engineGroupRead', () => ({ readThroughEngine: vi.fn(async () => answer.body) }))

// STG 29042cf37 review (2026-12-04): the queue answered 200 with only landing_repos_reason and no repos, and the read
// returned an empty list, so "Waiting to land" was blank. It fails with the reason instead.
describe('fetchQueue', () => {
  it('fails with the reason when the landing repositories were not read', async () => {
    const { fetchQueue } = await import('../releaseReportReads')
    answer.body = { landing_repos_reason: 'the repositories that land were not read: timeout' }
    await expect(fetchQueue(new AbortController().signal)).rejects.toThrow('the repositories that land were not read: timeout')
    // Control: repos read, empty or not, is an answer.
    answer.body = { repos: [] }
    await expect(fetchQueue(new AbortController().signal)).resolves.toEqual([])
    answer.body = { repos: [{ repo: 'bifrost-platform', waiting: [], on_main: [] }] }
    await expect(fetchQueue(new AbortController().signal)).resolves.toHaveLength(1)
  })
})
