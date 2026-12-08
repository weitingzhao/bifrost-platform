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
