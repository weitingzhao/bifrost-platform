import { describe, expect, it } from 'vitest'
import { ledgerOf, ledgerText, type LedgerLine } from '@/api/ledgerLines'
import { statedBy } from '@/pages/shell/status/linesNowModel'

// 2026-12-02, hardcode ledger item 20 (a line's own report shown as fact): the audit line gave the lines' records a home
// and ids (GET /agentrt/ledger/lines: entries under <line>/G1, /S1, /I1, states computed from commits and audit
// conclusions). Work → Activity now shows that computed standing beside the line, and the line's own percent, doing,
// next and goal as a self-statement with its author and time.
const line = (id: string, thread: string, over: Partial<LedgerLine> = {}): LedgerLine => ({
  id, goal: 'the goal', counts: { ok: 2, warn: 1, unknown: 1 }, unmeasured: 1, items: 4, done: 3, last_evidence_at: null,
  last_write_at: '2026-12-02T15:00:00Z', liveness: { thread, lamp: 'ok', reason: '', last_status_at: null, last_commit_at: null, last_ledger_at: null }, ...over,
})

describe('the line ledger beside a line', () => {
  it('finds a line by the charter it declares, else by the ledger\'s session', () => {
    const lines = [line('10-cockpit', 'local_x'), line('2-lineage', 'local_y')]
    expect(ledgerOf(lines, '10-cockpit', 'local_other')?.id).toBe('10-cockpit')
    expect(ledgerOf(lines, undefined, 'local_y')?.id).toBe('2-lineage')
    expect(ledgerOf(lines, undefined, 'thread:local_y')).toBeUndefined()
    expect(ledgerOf(lines, 'no-such-seat', 'local_none')).toBeUndefined()
    expect(ledgerOf(undefined, '10-cockpit', 'local_x')).toBeUndefined()
  })

  it('says the computed standing: done, open, unmeasured', () => {
    expect(ledgerText(line('a', 't'))).toBe('3 done · 4 open (1 unmeasured)')
    expect(ledgerText(line('a', 't', { unmeasured: 0 }))).toBe('3 done · 4 open')
  })
})

describe('a status as a self-statement', () => {
  it('names its author (the declared charter, else the mailbox id) and its time on the operator\'s clock', () => {
    const s = statedBy({ seat: 'thread:local_a', charter: '10-cockpit', at: '2026-12-02T15:04:00Z' })
    expect(s.text).toBe('Self-statement · 10-cockpit · Dec 2, 9:04 AM CST')
    expect(s.title).toContain('Written by thread:local_a (declares charter 10-cockpit) at 2026-12-02T15:04:00Z')
    expect(statedBy({ seat: 'thread:local_b', at: 'x' }).text).toBe('Self-statement · thread:local_b · x')
  })
})
