import { describe, expect, it } from 'vitest'
import { approvalsWaitsBlock, approvalsWaitsOf, APPROVALS_WAITS_SOURCE } from '../approvalsWaitsBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 5-approvals: approvals-waits made by scripts/ui-blocks/new_block.py --source --shape object (Brief spec 3b).
// ANSWER is what the platform's own handler writes (approvalreadings.WaitsRoute.ServeHTTP, run on the inputs of
// waits_test.go: two pending cards, one past its until, an open question with no end, a seat waiting in four parts past
// its until and one with waiting_on alone). Not captured from PROD: the route needs a viewer token this session has no
// way to hold; the shape is the handler's, byte for byte.
const ANSWER = {
  as_of: '2026-11-30T14:00:00Z',
  waits: [
    { source: 'seat', ref: 'roster:b', waiting_for: 'CI', waiter: 'roster:b', complete: false, overdue: false },
    { source: 'approval', ref: '#2', waiting_for: 'a decision on card action ib_mode', since: '2026-11-30T11:00:00Z', max_until: '2026-11-30T13:59:00Z', escalate_to: 'owner', complete: true, overdue: true },
    { source: 'approval', ref: '#1', waiting_for: 'a decision on card action ib_mode', waiter: 'seat-a', since: '2026-11-30T12:00:00Z', max_until: '2026-11-30T15:00:00Z', escalate_to: 'owner', complete: true, overdue: false },
    { source: 'seat', ref: 'roster:a', waiting_for: 'roster:b', waiter: 'roster:a', since: '2026-11-30T12:00:00Z', max_until: '2026-11-30T13:00:00Z', escalate_to: 'seat:chief_of_staff', complete: true, overdue: true },
    { source: 'question', ref: 'q#7', waiting_for: 'an answer to question: which', since: '2026-11-30T13:00:00Z', escalate_to: 'owner', complete: false, overdue: false },
  ],
  complete_ratio: 0.6,
  overdue_not_rung: 2,
}
/** The same handler with nothing waited on. */
const NONE = { as_of: '2026-11-30T14:00:00Z', waits: [], complete_ratio: null, overdue_not_rung: 0 }

const now = Date.parse('2026-11-30T14:00:30Z')
const spec = parseBriefHash('#brief?b=approvals-waits')
const key = `src:${APPROVALS_WAITS_SOURCE.name}` as const
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'who waits on whom: HTTP 502' } : { ok: true, data: approvalsWaitsOf(body) } }) as unknown as BriefSources

describe('approvals-waits', () => {
  it('lists every wait, past its until first, then the ones missing a part, each with who, on what, since, until, whom to call', () => {
    const b = approvalsWaitsBlock('approvals-waits', spec, sources(ANSWER), now)
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([
      ['#2', 'a decision on card action ib_mode', '3h ago', 'passed 1m ago', 'owner'],
      ['A', 'roster:b', '2h ago', 'passed 1h ago', 'seat:chief_of_staff'],
      ['B', 'CI', 'missing', 'missing', 'missing'],
      ['q#7', 'an answer to question: which', '1h ago', 'missing', 'owner'],
      ['seat-a', 'a decision on card action ib_mode', '2h ago', 'in 1h', 'owner'],
    ])
    expect(b.rows[0]![0]).toMatchObject({ sub: 'card #2' })
    expect(b.rows[0]![3]).toMatchObject({ tone: 'down', title: '2026-11-30T13:59:00Z' })
    expect(b.wholeInText).toBe(true)
  })

  // 2026-12-09 12:49 CT, the shell line's acceptance: the page printed thread:local_… for who waits (rows as PROD had them).
  it('names the seat a thread sits, and says when no seat has it', () => {
    const w = (over: object) => ({ source: 'seat', ref: 'thread:local_c00f7b95-4c6d-4324-a833-cc9b6f389b9a', waiter: 'thread:local_c00f7b95-4c6d-4324-a833-cc9b6f389b9a', waiting_for: 'x', since: '2026-11-30T10:00:00Z', max_until: '2026-11-30T11:00:00Z', escalate_to: 'thread:local_accccb4e-410c-4b5f-9f1b-b54c6915dc9a', complete: true, overdue: true, ...over })
    const b = approvalsWaitsBlock('approvals-waits', spec, sources({ ...NONE, waits: [w({ waiter_seat: '0-foundation', escalate_seat: 'company-coordinator' }), w({ escalate_to: 'roster:11-station' })] }), now)
    expect(b.rows.map(r => [r[0]!.text, r[4]!.text])).toEqual([['Foundation', 'Company Coordinator'], ['thread c00f7b95 (no seat)', 'Station']])
    expect(b.rows[0]![0]!.title).toContain('thread:local_c00f7b95')
  })

  it('the card counts the waits, says the route\'s past-until count and complete share, and names the ones that want someone', () => {
    const c = approvalsWaitsBlock('approvals-waits', spec, sources(ANSWER), now).card!
    expect(c).toMatchObject({
      state: 'watch', at: '2026-11-30T14:00:00Z',
      main: { value: '5', unit: 'waits', tone: 'you', aside: '2 past until' },
      say: '2 past their until with no bell rung; 60% say what, since, until and whom to call.',
    })
    expect(c.exceptions.map(e => [e.key, e.text, e.aside])).toEqual([
      ['you', '#2 → a decision on card action ib_mode', 'past until'],
      ['you', 'A → roster:b', 'past until'],
      ['idle', 'B → CI', 'missing parts'],
    ])
    expect(c.chart).toMatchObject({ kind: 'segments', parts: [{ key: 'you', value: 2 }, { key: 'idle', value: 2 }, { key: 'waiting', value: 1 }] })
  })

  it('nothing waited on is a clear 0 that folds, not unmeasured', () => {
    const b = approvalsWaitsBlock('approvals-waits', spec, sources(NONE), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toMatch(/^Nothing is waited on/)
    expect(b.card).toMatchObject({ state: 'clear', zero: true, main: { value: '0' } })
  })

  it('a failed read says why, with no rows', () => {
    const b = approvalsWaitsBlock('approvals-waits', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('who waits on whom not read: who waits on whom: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: who waits on whom: HTTP 502' })
  })

  it('refuses what is not the reading, and an answer that says it could not look', () => {
    expect(() => approvalsWaitsOf([ANSWER])).toThrow(/not one object/)
    expect(() => approvalsWaitsOf({ error: 'approval records unreadable: x' })).toThrow('approval records unreadable: x')
    expect(() => approvalsWaitsOf({ as_of: 'x', waits: [{ ref: '#1' }], complete_ratio: null, overdue_not_rung: 0 })).toThrow(/a wait without/)
    expect(() => approvalsWaitsOf({ waits: [] })).toThrow(/no as_of/)
  })
})
