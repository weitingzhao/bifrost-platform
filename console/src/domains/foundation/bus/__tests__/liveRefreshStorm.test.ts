// 事故 2026-12-03: PROD platform-api was OOMKilled repeatedly; each approval.card.* event made every open Console tab
// read /approvals?status=all (828 KB) and the queries behind the engine, more than ten times a second in all.
// These hold the three limits: an event patches the card it names, never re-reads the history, and a burst of
// card events reads the lighter lists once per 15 s per tab. Control: owner.question.* keeps its 1 s settle.
import { QueryClient } from '@tanstack/react-query'
import type { QueryKey } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RefreshBatch, approvalIdOf, eventMayRefresh, staleFor, upsertApproval } from '../liveRefresh'
import type { ApprovalItem } from '@/api/approvals'

afterEach(() => { vi.useRealTimers() })
const card = (id: string, status = 'pending') => ({ id, status }) as unknown as ApprovalItem

describe('approval events cost one card, not the history', () => {
  it('reads the card id from the event ref', () => {
    expect(approvalIdOf('approval.card.decided', '/api/v1/approvals/42')).toBe('42')
    expect(approvalIdOf('approval.card.decided', '/api/v1/approvals')).toBeNull()
    expect(approvalIdOf('owner.question.asked', '/api/v1/approvals/42')).toBeNull()
  })

  it('never lets an event re-read the history list', () => {
    expect(eventMayRefresh(['approvals', 'all'])).toBe(false)
    expect(eventMayRefresh(['approvals', 'open'])).toBe(true)
    expect(eventMayRefresh(['questions', 'all'])).toBe(true)
  })

  it('patches a fresh card into the cached history and its item read', () => {
    const qc = new QueryClient()
    qc.setQueryData(['approvals', 'all'], [card('1'), card('2')])
    qc.setQueryData(['approvals', 'item', '2'], card('2'))
    upsertApproval(qc, card('2', 'approved'))
    upsertApproval(qc, card('3'))
    expect((qc.getQueryData(['approvals', 'all']) as ApprovalItem[]).map(x => `${x.id}:${x.status}`)).toEqual(['3:pending', '1:pending', '2:approved'])
    expect((qc.getQueryData(['approvals', 'item', '2']) as ApprovalItem).status).toBe('approved')
  })

  it('a burst of card events reads the lists once in 15 s and fetches each card once', () => {
    vi.useFakeTimers()
    const done: QueryKey[] = [], patched: string[] = []
    const b = new RefreshBatch(k => done.push(k), 1_000, id => patched.push(id))
    for (let i = 0; i < 30; i++) { b.add('approval.card.notified', `/api/v1/approvals/${i % 3}`); b.add('approval.card.decided', '/api/v1/approvals/7'); vi.advanceTimersByTime(400) }
    vi.advanceTimersByTime(15_000)
    expect([...new Set(patched)].sort()).toEqual(['0', '1', '2', '7'])
    expect(patched.length).toBeLessThanOrEqual(4 * 3) // 12 s of events: three 5 s windows, each card once per window
    expect(done.filter(k => k[0] === 'approvals')).toEqual([['approvals']])
    b.add('owner.question.asked') // control: other rows keep their second
    vi.advanceTimersByTime(1_000)
    expect(done.at(-1)).toEqual(['questions'])
  })

  it('a notified event makes nothing stale', () => {
    expect(staleFor('approval.card.notified')).toEqual([])
  })
})
