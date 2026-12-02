import { describe, expect, it, vi } from 'vitest'

const answer = vi.hoisted(() => ({ value: null as unknown }))
vi.mock('@/api/engineGroupRead', () => ({ readThroughEngine: async () => answer.value }))
import { fetchProdJudgements } from '@/api/prodJudgements'

// 2026-12-02, platform 83a9ca5b: each PROD judgement carries the repo it judged at the top level, "" for records kept
// before; an older platform sends no field. Missing reads as "" (attributed to no repo); a non-string is refused.
describe('fetchProdJudgements', () => {
  it('keeps the repo, and reads a missing one as ""', async () => {
    answer.value = { mode: 'on', judgements: [
      { at: '2026-12-02T10:00:00Z', repo: 'bifrost-platform', result: 'wait', record: {} },
      { at: '2026-12-01T10:00:00Z', result: 'released', record: {} },
    ] }
    const got = await fetchProdJudgements()
    expect(got.judgements.map(j => j.repo)).toEqual(['bifrost-platform', ''])
  })

  it('refuses a judgement whose repo is not a string', async () => {
    answer.value = { mode: 'on', judgements: [{ at: '2026-12-02T10:00:00Z', repo: 7, result: 'wait', record: {} }] }
    await expect(fetchProdJudgements()).rejects.toThrow('incomplete answer')
  })
})
