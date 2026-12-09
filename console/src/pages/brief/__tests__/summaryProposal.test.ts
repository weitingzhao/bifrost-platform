import { describe, expect, it } from 'vitest'
import { applyLayout, briefHash, parseBriefHash } from '../briefSpec'
import { PROPOSAL_FORMAT, proposalOf } from '../summaryProposal'

// 2026-12-08, BRIEF-SPEC 5l: an agent proposes how a summary is arranged for its subject; the page previews it and keeps
// nothing until the user keeps it. Same body as mcp/platform summaryProposal.ts writes.
const HEX = 'a'.repeat(64)
const body = (over: Record<string, unknown> = {}) => JSON.stringify({
  format: PROPOSAL_FORMAT, page: 'sdk', theme: 'the gap to the design', why: 'gaps first',
  blocks: ['sdk-conclusion', 'group-1', 'not-a-widget'],
  groups: { 'group-1': { title: 'Is every layer wired', size: 'XL', blocks: ['sdk-layer-sources', 'sdk-layer-reads'] }, 'group-2': { size: 'XL', blocks: ['gone'] } },
  reasons: { 'sdk-conclusion': 'the one line' }, ...over,
})

describe('summary proposal', () => {
  it('keeps proposal= on the address and through a kept list', () => {
    const spec = parseBriefHash(`#brief?preset=sdk&proposal=${HEX}`)
    expect(spec.proposal).toBe(HEX)
    expect(briefHash(spec)).toBe(`#brief?preset=sdk&proposal=${HEX}`)
    expect(parseBriefHash('#brief?preset=sdk&proposal=xyz').ignored).toBe(1)
    expect(applyLayout(spec, { sdk: { blocks: ['widget-inventory'] } }).proposal).toBe(HEX)
  })

  it('reads the page it is for, leaving out and naming what this Console does not draw', () => {
    const p = proposalOf(body(), 'sdk')
    expect('def' in p && p.def).toEqual({ blocks: ['sdk-conclusion', 'group-1'], groups: { 'group-1': { title: 'Is every layer wired', size: 'XL', blocks: ['sdk-layer-sources', 'sdk-layer-reads'] } } })
    expect('def' in p && [...p.dropped].sort()).toEqual(['gone', 'not-a-widget'])
    expect('def' in p && p.reasons).toEqual({ 'sdk-conclusion': 'the one line' })
  })

  it('draws the proposal as the summary until it is kept', () => {
    const p = proposalOf(body(), 'sdk')
    if (!('def' in p)) throw new Error(p.why)
    const drawn = applyLayout(parseBriefHash(`#brief?preset=sdk&proposal=${HEX}`), { sdk: p.def })
    expect(drawn.arrangement?.order).toEqual(['sdk-conclusion', 'group-1'])
    expect(drawn.arrangement?.groups['group-1']?.title).toBe('Is every layer wired')
  })

  it('says why it is not drawn: another summary, another body, nothing drawable', () => {
    expect(proposalOf(body(), 'plan')).toEqual({ why: 'the proposal is for sdk, not this one' })
    expect(proposalOf('{"kind":"brief"}', 'sdk')).toEqual({ why: 'not a summary proposal' })
    expect(proposalOf('not json', 'sdk')).toEqual({ why: 'the proposal is not JSON' })
    expect((proposalOf(body({ blocks: ['gone'], groups: {} }), 'sdk') as { why: string }).why).toMatch(/no widget this Console draws \(gone\)/)
  })
})
