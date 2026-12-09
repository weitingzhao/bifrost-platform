import { describe, expect, it } from 'vitest'
import { lawStandardsBlock, lawStandardsOf, LAW_STANDARDS_SOURCE } from '../lawStandardsBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 1-plan: law-standards made by scripts/ui-blocks/new_block.py --source --shape object (Brief spec 3b).
// ANSWER is PROD's GET /api/v1/agentrt/laws of 2026-12-09 00:41 CT (snapshot law-standards), each law cut to the fields
// the block reads plus law and state; framework, text, standards, steps, clauses and domains left out.

const now = Date.parse('2026-12-09T06:41:00Z')
const spec = parseBriefHash('#brief?b=law-standards')
const key = `src:${LAW_STANDARDS_SOURCE.name}` as const
const LAWS = [
  {"law": "86", "code": "LAW-1", "version": 15, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 11, "legacy": 0}},
  {"law": "87", "code": "LAW-2", "version": 7, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 7, "legacy": 0}},
  {"law": "88", "code": "LAW-3", "version": 3, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 4, "legacy": 0}},
  {"law": "89", "code": "CORE-1", "version": 5, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 10, "legacy": 0}},
  {"law": "90", "code": "LAW-5", "version": 11, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 13, "legacy": 0}},
  {"law": "91", "code": "LAW-6", "version": 12, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 17, "legacy": 0}},
  {"law": "92", "code": "LAW-7", "version": 7, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 12, "legacy": 0}},
  {"law": "93", "code": "LAW-8", "version": 8, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 9, "legacy": 0}},
  {"law": "94", "code": "LAW-9", "version": 11, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 8, "legacy": 0}},
  {"law": "95", "code": "LAW-10", "version": 5, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 10, "legacy": 0}},
  {"law": "96", "code": "LAW-11", "version": 8, "state": "现行", "counts": {"reached": 1, "missed": 0, "unmeasured": 9, "legacy": 0}},
  {"law": "97", "code": "LAW-12", "version": 7, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 7, "legacy": 0}},
  {"law": "98", "code": "LAW-13", "version": 4, "state": "现行", "counts": {"reached": 1, "missed": 0, "unmeasured": 1, "legacy": 0}},
  {"law": "99", "code": "DAO-1", "version": 1, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 1, "legacy": 0}},
  {"law": "100", "code": "DAO-2", "version": 1, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 1, "legacy": 0}},
  {"law": "101", "code": "LAW-14", "version": 4, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 9, "legacy": 0}},
  {"law": "102", "code": "ZONE-1", "version": 5, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 9, "legacy": 0}},
  {"law": "103", "code": "ZONE-2", "version": 3, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 2, "legacy": 0}},
  {"law": "104", "code": "LAW-15", "version": 4, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 4, "legacy": 0}},
  {"law": "105", "code": "LAW-16", "version": 3, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 6, "legacy": 0}},
  {"law": "106", "code": "LAW-17", "version": 11, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 18, "legacy": 0}},
  {"law": "107", "code": "ZONE-3", "version": 2, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 3, "legacy": 0}},
  {"law": "108", "code": "LAW-18", "version": 4, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 10, "legacy": 0}},
  {"law": "109", "code": "LAW-19", "version": 3, "state": "现行", "counts": {"reached": 0, "missed": 1, "unmeasured": 2, "legacy": 0}},
  {"law": "110", "code": "LAW-20", "version": 1, "state": "现行", "counts": {"reached": 0, "missed": 0, "unmeasured": 1, "legacy": 0}},
]
const ANSWER = { laws: LAWS, purge: { waiting: 0, overdue: 0 } }
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'law standards: HTTP 502' } : { ok: true, data: lawStandardsOf(body) } }) as unknown as BriefSources

describe('law-standards', () => {
  it('lists every law with its counts, and the card names the law that misses a standard', () => {
    const b = lawStandardsBlock('law-standards', spec, sources(ANSWER), now)
    expect(b.rows).toHaveLength(25)
    expect(b.rows[0].map(c => c.text)).toEqual(['LAW-1', 'v15', '0', '0', '11'])
    expect(b.wholeInText).toBe(true)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '1', unit: 'law missing a standard', tone: 'you' }, say: '22 of 25 laws have no standard measured yet' })
    expect(b.card!.exceptions.map(e => [e.key, e.text])).toEqual([['you', 'LAW-19 misses 1'], ['idle', '22 laws not measured']])
    expect(b.card!.exceptions[1].title).toContain('LAW-1, LAW-2')
  })

  it('is clear when every law has a conclusion and none is missed', () => {
    const all = { laws: [{ code: 'LAW-1', version: 1, counts: { reached: 2, missed: 0, unmeasured: 1 } }] }
    const b = lawStandardsBlock('law-standards', spec, sources(all), now)
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '0', tone: 'done' }, exceptions: [] })
  })

  it('a failed read says why, with no rows', () => {
    const b = lawStandardsBlock('law-standards', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('law standards not read: law standards: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: law standards: HTTP 502' })
  })

  it('refuses what is not the register, and an answer that says it could not look', () => {
    expect(() => lawStandardsOf([ANSWER])).toThrow(/not one object/)
    expect(() => lawStandardsOf({ error: 'register not read' })).toThrow('register not read')
    expect(() => lawStandardsOf({ framework: {} })).toThrow(/no laws list/)
    expect(() => lawStandardsOf({ laws: [{ code: 'LAW-1', version: 1 }] })).toThrow(/law 0 has no code, version or counts/)
  })
})
