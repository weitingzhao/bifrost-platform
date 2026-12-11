import { describe, expect, it } from 'vitest'
import { approvalReadingsOf, approvalsBlock } from '../approvalsBlocks'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'
import type { ApprovalReadings, ApprovalReadingsGroup } from '@/api/readings'

// 2026-12-08, the approvals line (5-approvals): Work > CI > Approval history drawn as the registered block
// approvals-readings, so an agent reads the same rows as text (get_brief) and the brief draws its card. Same numbers as
// the CI page: the model is shared; not read is never 0.

const now = Date.parse('2026-12-08T18:00:00Z')
const group = (requester: string, lists: Partial<ApprovalReadingsGroup>): ApprovalReadingsGroup => ({
  requester, work_ids: [], requests: [], pending: [], rejected: [], expired: [], approved: [], executed: [], failed: [], unknown: [], waiting: [], drills: [], ...lists,
})
const reading: ApprovalReadings = {
  as_of: '2026-12-08T17:00:00Z', zone: 'America/Chicago', retained: 12, oldest: '2026-12-06T14:00:00Z',
  days: [
    { day: '2026-12-08', groups: [
      group('line-a', { thread: 'line a', work_ids: ['I3'], requests: [10, 11, 12, 13], approved: [10, 11, 12], approve_seconds_median: 95, executed: [10], failed: [11], expired: [12], pending: [13] }),
      group('line-b', { requests: [14], approved: [14], approve_seconds_median: 30, executed: [14] }),
    ] },
    { day: '2026-12-07', groups: [group('line-b', { requests: [5, 6], rejected: [6], approved: [5], approve_seconds_median: 20, executed: [5] })] },
  ],
}
const sources = (approvalReadings: BriefSources['approvalReadings']) => ({ evaluation: { ok: true, data: { readings: [] } }, approvalReadings }) as BriefSources
const spec = parseBriefHash('#brief?b=approvals-readings')
const text = (b: ReturnType<typeof approvalsBlock>) => b.rows.map(r => r.map(c => c.text).join(' | '))

describe('approvals-readings', () => {
  const b = approvalsBlock('approvals-readings', spec, sources({ ok: true, data: reading }), now)

  it('draws one row per day and requester, the CI page\'s columns, every count with its request numbers', () => {
    expect(b.columns).toEqual(['Day', 'Requester', 'Requests', 'Approved', 'Time to approve', 'Done', 'Bought nothing', 'Not approved', 'Open', 'Drills'])
    expect(text(b)).toEqual([
      '2026-12-08 | line a | 4 · #10 #11 #12 #13 | 3 · #10 #11 #12 | 1m 35s | 1 · #10 | 2 · #11 #12 | 0 | 1 · #13 | 0',
      '2026-12-08 | line-b | 1 · #14 | 1 · #14 | 30s | 1 · #14 | 0 | 0 | 0 | 0',
      '2026-12-07 | line-b | 2 · #5 #6 | 1 · #5 | 20s | 1 · #5 | 0 | 1 · #6 | 0 | 0',
    ])
    expect(b.rows[0]![1]).toMatchObject({ title: 'line-a', sub: 'I3' })
    expect(b.notes?.[0]).toMatch(/12 records are kept, the oldest from Dec 6/)
  })

  it('its card: the newest day\'s requests, what became of them, who wants a look', () => {
    const c = b.card!
    expect(c.main).toMatchObject({ value: '5', unit: 'requests', aside: '2026-12-08' })
    expect(c.say).toBe('4 approved, 2 done, 2 bought nothing, 1 open')
    expect(c.state).toBe('watch')
    expect(c.exceptions.map(e => [e.key, e.text, e.aside])).toEqual([['you', 'line a', '2 bought nothing'], ['waiting', 'line a', '1 open']])
    expect(c.chart).toMatchObject({ kind: 'days', parts: [{ label: '12-07', value: 2 }, { label: '12-08', value: 5 }] })
  })

  it('a failed read is not measured, never 0', () => {
    const f = approvalsBlock('approvals-readings', spec, sources({ ok: false, reason: 'approval readings: HTTP 502' }), now)
    expect(f.rows).toEqual([])
    expect(f.empty).toMatch(/^approval records not read: approval readings: HTTP 502\. How many requests were made/)
    expect(f.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, say: 'read failed: approval readings: HTTP 502', exceptions: [] })
    const unread = approvalsBlock('approvals-readings', spec, sources(undefined), now)
    expect(unread.card?.state).toBe('unmeasured')
    expect(unread.card?.main.value).not.toBe('0')
  })

  it('no record kept says so, with how many are kept', () => {
    const none = approvalsBlock('approvals-readings', spec, sources({ ok: true, data: { as_of: reading.as_of, zone: reading.zone, retained: 0, days: [] } }), now)
    expect(none.empty).toBe('No approval record is kept.')
    expect(none.card).toMatchObject({ state: 'clear', main: { value: '0', unit: 'records kept' }, say: 'No approval record is kept.' })
  })

  it('an answer the rows cannot use is a failed read', () => {
    expect(() => approvalReadingsOf({ as_of: 'x', zone: 'z', retained: 1, days: [{ day: 'd', groups: [{ requester: 'r', work_ids: [] }] }] })).toThrow('unexpected answer')
    expect(approvalReadingsOf(reading)).toBe(reading)
  })
})
