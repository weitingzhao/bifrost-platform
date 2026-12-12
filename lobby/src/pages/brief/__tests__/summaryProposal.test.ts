import { describe, expect, it } from 'vitest'
import { PROPOSAL_FORMAT, proposalOf } from '../summaryProposal'

// 2026-12-08, BRIEF-SPEC 5l: an agent proposes how a summary is arranged for its subject; the page previews it and keeps
// nothing until the user keeps it. Same body as mcp/platform summaryProposal.ts writes.
const body = (over: Record<string, unknown> = {}) => JSON.stringify({
  format: PROPOSAL_FORMAT, page: 'health-sdk', theme: 'the gap to the design', why: 'gaps first',
  blocks: ['plugin-conclusion', 'group-1', 'not-a-widget'],
  groups: { 'group-1': { title: 'Is every layer wired', size: 'XL', blocks: ['plugin-layer-sources', 'plugin-layer-reads'] }, 'group-2': { size: 'XL', blocks: ['gone'] } },
  reasons: { 'plugin-conclusion': 'the one line' }, ...over,
})

describe('summary proposal', () => {
  it('reads the page it is for, leaving out and naming what this Console does not draw', () => {
    const p = proposalOf(body(), 'health-sdk')
    expect('def' in p && p.def).toEqual({ blocks: ['plugin-conclusion', 'group-1'], groups: { 'group-1': { title: 'Is every layer wired', size: 'XL', blocks: ['plugin-layer-sources', 'plugin-layer-reads'] } } })
    expect('def' in p && [...p.dropped].sort()).toEqual(['gone', 'not-a-widget'])
    expect('def' in p && p.reasons).toEqual({ 'plugin-conclusion': 'the one line' })
  })

  it('says why it is not drawn: another summary, another body, nothing drawable', () => {
    expect(proposalOf(body(), 'debt-sdk')).toEqual({ why: 'the proposal is for health-sdk, not this one' })
    expect(proposalOf('{"kind":"brief"}', 'health-sdk')).toEqual({ why: 'not a summary proposal' })
    expect(proposalOf('not json', 'health-sdk')).toEqual({ why: 'the proposal is not JSON' })
    expect((proposalOf(body({ blocks: ['gone'], groups: {} }), 'health-sdk') as { why: string }).why).toMatch(/no widget this Console draws \(gone\)/)
  })
})
