// @vitest-environment jsdom
// LANE-UIDESIGN 2026-12-03: the inbox read the whole approval history every minute (828 KB each); it now asks for the
// summary view, and an engine that does not list view yet (it answers 400) falls back to the whole list.
import { afterEach, describe, expect, it, vi } from 'vitest'

const engine = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/engineGroupRead', () => ({ readThroughEngine: (...a: unknown[]) => engine.read(...a) }))

import { fetchApprovalSummaries } from '@/api/approvals'

afterEach(() => engine.read.mockReset())

describe('fetchApprovalSummaries', () => {
  it('asks the engine for every status in the summary view, the newest 500', async () => {
    engine.read.mockResolvedValue({ approvals: [{ id: 'a1', status: 'pending' }] })
    const list = await fetchApprovalSummaries()
    expect(list.map(x => x.id)).toEqual(['a1'])
    expect(engine.read.mock.calls[0].slice(0, 3)).toEqual(['agents', 'approvals', { status: 'all', view: 'summary', limit: '500' }])
  })
  it('reads the whole list when the summary read is refused', async () => {
    engine.read.mockImplementation(async (_g: string, _r: string, p: Record<string, string>) => {
      if (p.view) throw new Error('approvals (engine): HTTP 400')
      return { approvals: [{ id: 'a2', status: 'approved' }] }
    })
    const list = await fetchApprovalSummaries()
    expect(list.map(x => x.id)).toEqual(['a2'])
    expect(engine.read.mock.calls[1][2]).toEqual({ status: 'all' })
  })
})
