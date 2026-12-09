import { describe, expect, it } from 'vitest'
import type { BriefSources } from '../briefCells'
import { parseBriefHash } from '../briefSpec'
import { cardText } from '../cards/cardTypes'
import { issuesOf, lawBlock } from '../lawBlocks'

// sdk-visibility plan 2026-12-07 §2.2: whether an issue has somewhere to go could not be seen. Fields as GET
// /api/v1/agentrt/owner-issues?brief=1 serves them.
const issue = (n: number, o: Record<string, unknown>) => ({ issue: `ISSUE-${n}`, title: `t${n}`, stage: 'open', action: 'rule', status: 'open', to: 'station', times: n, first_at: '2026-12-01T00:00:00Z', last_at: '2026-12-05T18:00:00Z', ...o })
const answer = { issues: [issue(1, {}), issue(2, { to: undefined }), issue(3, { action: 'conflict', to: 'plan' }), issue(4, { stage: 'solved' })], by_stage: { open: 3, solved: 1 }, came_back_after_law: 2 }
const block = (ownerIssues: BriefSources['ownerIssues']) => lawBlock('law-issues', parseBriefHash('#brief?b=law-issues'), { evaluation: { ok: false, reason: 'not asked' }, ownerIssues }, Date.parse('2026-12-07T00:00:00Z'))

describe('law-issues', () => {
  it('leads with the open issues that have no destination', () => {
    const b = block({ ok: true, data: issuesOf(answer) })
    expect([b.card!.main.value, b.card!.state]).toEqual(['1', 'watch'])
    expect(b.card!.say).toBe('3 open · 2 routed · 1 wait on the Owner (conflict) · 2 came back after their law')
    expect(b.card!.table!.rows.filter(r => r.group).map(r => r.group!.text)).toEqual(['no destination · 1', 'plan · 1', 'station · 1'])
    // A solved issue is counted in the bar, not listed.
    expect(b.rows).toHaveLength(3)
  })
  it('says in the text face what no read serves', () => {
    expect(cardText(block({ ok: true, data: issuesOf(answer) }).card!)).toContain('not measured: whether the line named has it on its board')
  })
  it('says why when the issues are not read, never 0', () => {
    const c = block({ ok: false, reason: 'HTTP 503' }).card!
    expect([c.main.value, c.state, c.say]).toEqual(['–', 'unmeasured', 'issues not read: HTTP 503'])
  })
  it('refuses an answer with no issues', () => {
    expect(() => issuesOf({ error: 'x' })).toThrow()
  })
})

// Conclusion format v1 (SDK · Widget, 0db5e0692): law-conclusion carries the same number, the Interface line first
// under it, and each exception leads to its row in law-issues.
describe('law-conclusion', () => {
  const caps = { ok: true as const, data: { lines: [{ seat: '1-plan', counts: { routes: 10, tools: 2, actions: 0, events: 0, storage: 0, flagged: 6, tiers: {} }, probes: { unused_routes: [], mcp: [] } }] } }
  const conclusion = (ownerIssues: BriefSources['ownerIssues']) => lawBlock('law-conclusion', parseBriefHash('#brief?b=law-conclusion'), { evaluation: { ok: false, reason: 'not asked' }, ownerIssues, capabilities: caps as never }, Date.parse('2026-12-07T00:00:00Z')).card!
  it('draws the Interface line first and links each exception to its row', () => {
    const c = conclusion({ ok: true, data: issuesOf(answer) })
    expect(c.main.value).toBe('1')
    // The whole object, so the card's line opens the line's own column (ADDING-A-BLOCK, conclusion format v1).
    expect(c.side![0]).toEqual({ text: expect.stringMatching(/^Interface: 10 routes · 2 MCP tools · 0 actions · /), href: '#brief?b=line-capabilities&line=1-plan' })
    expect(c.exceptions.map(e => e.href)).toEqual(['#brief?b=law-issues&row=ISSUE-2'])
    expect(c.table).toBeUndefined()
  })
  it('keeps the Interface line when the issues are not read', () => {
    const c = conclusion({ ok: false, reason: 'HTTP 503' })
    expect([c.state, c.side![0]]).toEqual(['unmeasured', { text: expect.stringMatching(/^Interface: /), href: '#brief?b=line-capabilities&line=1-plan' }])
  })
})
