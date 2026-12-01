import { describe, expect, it } from 'vitest'
import type { OwnerIssue } from '@/api/ownerIssues'
import { issueStage, issuesIn, tabCounts } from '../issueDeskModel'

// Design log 2026-12-01: open, watched, solved and dropped issues looked the same in one long table.

const NOW = Date.parse('2026-12-01T00:00:00Z')
const issue = (over: Partial<OwnerIssue>): OwnerIssue => ({
  issue: 'ISSUE-1', title: 't', kinds: [], action: 'law-new', detail: '', status: 'open', evidence: [], times: 1,
  first_at: '', last_at: '', version: 1, by: 'x', at: '', ...over,
})

describe('issue desk', () => {
  it('tells the stages apart from the fields an issue carries', () => {
    expect(issueStage(issue({ action: 'drop' }), NOW)).toBe('dropped')
    expect(issueStage(issue({ laws: [] }), NOW)).toBe('no-law')
    expect(issueStage(issue({ laws: ['LAW-6'], said_after_law: 7, law_in_force_at: '2026-11-01T00:00:00Z' }), NOW)).toBe('came-back')
    expect(issueStage(issue({ laws: ['LAW-6'], said_after_law: 0, law_in_force_at: '2026-11-28T00:00:00Z' }), NOW)).toBe('watching')
    expect(issueStage(issue({ laws: ['LAW-6'], said_after_law: 0, law_in_force_at: '2026-11-01T00:00:00Z' }), NOW)).toBe('solved')
  })

  it('counts by tab and lists the open ones that came back most first', () => {
    const list = [
      issue({ issue: 'a', laws: [] , times: 9 }),
      issue({ issue: 'b', laws: ['L'], said_after_law: 3, law_in_force_at: '2026-11-01T00:00:00Z' }),
      issue({ issue: 'c', laws: ['L'], said_after_law: 0, law_in_force_at: '2026-11-01T00:00:00Z' }),
    ]
    expect(tabCounts(list, NOW)).toEqual({ open: 2, watching: 0, solved: 1, dropped: 0 })
    expect(issuesIn('open', list, NOW).map(i => i.issue)).toEqual(['b', 'a'])
  })
})
