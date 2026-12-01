import { describe, expect, it } from 'vitest'
import type { ApprovalItem } from '@/api/approvals'
import { approvalSegment, approvalTags, groupWaiting, waitingRows } from '../loopWaitingModel'

// Design log 2026-12-01: the Owner approves in one place but must tell the kinds apart without opening each card;
// before this every row on the waiting list looked the same.

const approval = (over: Partial<ApprovalItem>): ApprovalItem => ({
  id: 'a1', action: 'delete_pod', tier: 'C', params: {}, params_hash: 'h', status: 'pending', reason: '', requester: 'x',
  created_at: '2026-12-01T00:00:00Z', expires_at: '2026-12-02T00:00:00Z', ...over,
})

const DOMAINS = new Map([['start_pipeline_run', 'delivery'], ['delete_pipeline_run', 'delivery'], ['gitops_sync_app', 'delivery'], ['owner_run_command', 'foundation']])

describe('loop waiting', () => {
  it('puts a change of law under Laws, a release under Build and release, anything else under Platform', () => {
    expect(approvalSegment(approval({ track: 'law', action: 'law_amend' }))).toBe('laws')
    // 2026-12-01 Console audit item 14: a release is an action the delivery domain owns in the actions catalogue,
    // not a name on a list here (two such lists had already drifted apart).
    expect(approvalSegment(approval({ action: 'start_pipeline_run' }), DOMAINS)).toBe('work')
    expect(approvalSegment(approval({ action: 'delete_pipeline_run' }), DOMAINS)).toBe('work')
    expect(approvalSegment(approval({ action: 'owner_run_command' }), DOMAINS)).toBe('platform')
    expect(approvalSegment(approval({ action: 'start_pipeline_run' }), null)).toBe('platform')
  })

  it('tags a row with its owner class, level, environment and drill; what to press is its action, not a tag', () => {
    const tags = approvalTags(approval({ owner_class: 'H4', tier: 'D', env: 'prod', drill: true })).map(t => t.text)
    expect(tags).toEqual(['Trade PROD', 'Level D', 'PROD', 'Drill'])
  })

  it('groups in the loop order and keeps every group, empty ones too, so each kind has a known place (design log 2026-12-01)', () => {
    const rows = waitingRows({
      decide: [approval({ id: 'r', action: 'gitops_sync_app' }), approval({ id: 'l', track: 'law', action: 'law_amend' })],
      terminal: [], check: [], openQuestions: [], runtimeItems: [{ id: 's', title: 'Sign off step', href: '#x', instruction: '', kind: 'signoff' }],
      silent: [], hands: [{ id: 'tws', title: 'Log in to TWS', detail: '', tone: 'warn' as never }], domains: DOMAINS,
    })
    expect(groupWaiting(rows).map(g => [g.segment, g.rows.length])).toEqual([['laws', 1], ['plan', 1], ['work', 1], ['platform', 0], ['hands', 1]])
  })
})
