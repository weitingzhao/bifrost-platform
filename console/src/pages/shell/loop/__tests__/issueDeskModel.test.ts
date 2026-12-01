import { describe, expect, it } from 'vitest'
import type { OwnerIssue } from '@/api/ownerIssues'
import { issuesIn, openReason, tabCounts, tabOf } from '../issueDeskModel'

// Design log 2026-12-01: open, watched, solved and dropped issues looked the same in one long table.
// 2026-12-01 Console audit: the page judged stages itself and disagreed with the platform on 22 issues (19/60/13/18
// against by_stage 37/40/15/18); the stage is now the platform's, read as given.

const issue = (over: Partial<OwnerIssue>): OwnerIssue => ({
  issue: 'ISSUE-1', title: 't', kinds: [], action: 'law-new', detail: '', status: 'open', evidence: [], times: 1,
  first_at: '', last_at: '', version: 1, by: 'x', at: '', ...over,
})

describe('issue desk', () => {
  it('takes the stage the platform gave, and none it does not know', () => {
    expect(tabOf(issue({ stage: 'watching' }))).toBe('watching')
    expect(tabOf(issue({ stage: 'later' }))).toBeNull()
    expect(tabOf(issue({}))).toBeNull()
  })

  it('says why an open issue is open from its own fields', () => {
    expect(openReason(issue({ laws: ['LAW-6'], said_after_law: 7 }))).toBe('came-back')
    expect(openReason(issue({ laws: [] }))).toBe('no-law')
    expect(openReason(issue({ laws: ['LAW-8'] }))).toBe('not-carried-out')
  })

  it('counts by tab, unknown apart, and lists the open ones that came back most first', () => {
    const list = [
      issue({ issue: 'a', stage: 'open', laws: [], times: 9 }),
      issue({ issue: 'b', stage: 'open', laws: ['L'], said_after_law: 3 }),
      issue({ issue: 'c', stage: 'solved', laws: ['L'], said_after_law: 0 }),
      issue({ issue: 'd' }),
    ]
    expect(tabCounts(list)).toEqual({ open: 2, watching: 0, solved: 1, dropped: 0, unknown: 1 })
    expect(issuesIn('open', list).map(i => i.issue)).toEqual(['b', 'a'])
  })
})
