import { describe, expect, it } from 'vitest'
import type { AuditRecord } from '@/api/auditTypes'
import { actuationOrigin, filterAuditRecords } from '@/lib/audit/actuationCatalog'

// Ledger item 16 (2026-12-02): the page used to guess human / agent / system from a name list, then fell back to
// the role; the platform now records the origin on each write (actuation 0db7b8af1). Older records stay unknown.
const rec = (over: Partial<AuditRecord>): AuditRecord => ({ action: 'gitops.sync', target: 't', role: 'admin', ...over } as AuditRecord)

describe('actuation origin', () => {
  it('reads the recorded origin and calls a record without one unknown', () => {
    expect(actuationOrigin(rec({ origin: 'agent' }))).toBe('agent')
    expect(actuationOrigin(rec({}))).toBe('unknown')
  })
  it('filters by origin, not by role', () => {
    const rows = [rec({ origin: 'human', role: 'viewer' }), rec({ origin: 'agent', role: 'admin' }), rec({ role: 'admin' })]
    expect(filterAuditRecords(rows, 'all', 'agent')).toHaveLength(1)
    expect(filterAuditRecords(rows, 'all', 'unknown')).toHaveLength(1)
  })
})
