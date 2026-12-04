import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

// STG 9bccad318 review (2026-12-04): the live frame's Issues desk signed an issue "v2 by <whole session id>" with no
// day; the dated signature had only gone into OwnerIssues.
vi.mock('@/lib/shell/useHashSection', () => ({ useHashParam: () => 'open' }))
vi.mock('@/pages/shell/owner/OwnerIssues', () => ({
  ISSUE_ACTIONS: [['law-new', 'new law']],
  useOwnerIssues: () => ({ loading: false, q: { isError: false, data: { issues: [{
    issue: 'ISSUE-7', title: 'A ticket', times: 3, first_at: '2026-11-20T10:00:00Z', last_at: '2026-12-01T10:00:00Z',
    action: 'law-new', stage: 'open', evidence: ['m1'], kinds: ['pain'], version: 2,
    by: 'thread:local_fe87c412-5d3d-4247-a3b4-be7cd3cf8561', at: '2026-12-03T18:00:00Z',
  }] } } }),
}))

describe('IssueDesk', () => {
  it('signs a ticket with a short author and the day it was last changed', async () => {
    const { IssueDesk } = await import('../IssueDesk')
    render(<IssueDesk />)
    expect(screen.getByText(/v2 by local_fe87c412 on 2026-12-03$/)).toBeTruthy()
    expect(screen.queryByText(/5d3d-4247/)).toBeNull()
  })
})
