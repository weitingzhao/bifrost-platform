import { expect, it } from 'vitest'
import { auditThreadOf, conclusionOn, parseConclusion, standing } from '@/api/auditConclusions'

// 2026-12-01 Console audit item 16: the audit's verdicts were picked out of free text with a regex; they are now
// records (audit.conclusion/v1), and a seat's self-report says whether a conclusion points at it.
const body = (over: Record<string, unknown> = {}) => ({ schema: 'audit.conclusion/v1', at: '2026-12-01T20:00:00Z', subject: { kind: 'seat_report', id: '1-plan' }, verdict: '部分', readings: [{ name: 'x', value: 1, provenance: '系统存档' }], attribution: { cause: 'Agent', to: 'plan' }, evidence: [], not_checked: ['y'], supersedes: null, ...over })

it('reads only audit.conclusion/v1 records', () => {
  expect(parseConclusion('a', body())?.subject).toEqual({ kind: 'seat_report', id: '1-plan' })
  expect(parseConclusion('a', body({ schema: 'other/v1' }))).toBeNull()
  expect(parseConclusion('a', 'text')).toBeNull()
})

it('keeps per subject the newest conclusion nothing replaces', () => {
  const old = parseConclusion('sha256:old', body({ at: '2026-12-01T10:00:00Z', verdict: '没达到' }))!
  const fresh = parseConclusion('sha256:new', body({ at: '2026-12-01T09:00:00Z', verdict: '达到', supersedes: 'sha256:old' }))!
  const other = parseConclusion('sha256:law', body({ subject: { kind: 'law', id: 'LAW-20' } }))!
  const s = standing([old, fresh, other])
  expect(s.map(c => c.artifact).sort()).toEqual(['sha256:law', 'sha256:new'])
  expect(conclusionOn(s, 'seat_report', '1-plan')?.verdict).toBe('达到')
  expect(conclusionOn(s, 'seat_report', '6-compute')).toBeUndefined()
})

it('finds the audit seat in the roster, not in the code', () => {
  expect(auditThreadOf([{ thread: 'local_a', domain: 'plan', kind: 'owner' }, { thread: 'local_b', domain: 'audit', kind: 'owner' }])).toBe('thread:local_b')
  expect(auditThreadOf([{ thread: 'local_b', domain: 'audit', kind: 'temporary' }])).toBeNull()
  expect(auditThreadOf(undefined)).toBeNull()
})
