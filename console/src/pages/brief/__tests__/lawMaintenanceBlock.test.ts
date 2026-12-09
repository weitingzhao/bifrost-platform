import { describe, expect, it } from 'vitest'
import { lawMaintenanceBlock, lawMaintenanceOf, LAW_MAINTENANCE_SOURCE } from '../lawMaintenanceBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 1-plan: law-maintenance made by scripts/ui-blocks/new_block.py --source --shape object (Brief spec 3b).
// ANSWER is PROD's GET /api/v1/agentrt/laws/maintenance of 2026-12-09 00:41 CT (snapshot law-standards), each version's by cut short.

const now = Date.parse('2026-12-09T06:41:00Z')
const spec = parseBriefHash('#brief?b=law-maintenance')
const key = `src:${LAW_MAINTENANCE_SOURCE.name}` as const
const ANSWER = {
  "since": "2026-12-01T04:50:28.442393Z",
  "versions": [
    {
      "code": "LAW-6",
      "version": 10,
      "at": "2026-12-01T21:12:53.524996Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-01T21:15:51.750122Z"
    },
    {
      "code": "LAW-11",
      "version": 6,
      "at": "2026-12-01T21:12:54.20109Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-01T21:15:51.779513Z"
    },
    {
      "code": "LAW-5",
      "version": 8,
      "at": "2026-12-01T21:12:54.840971Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-01T21:15:51.802052Z"
    },
    {
      "code": "LAW-11",
      "version": 7,
      "at": "2026-12-01T21:15:10.871147Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-01T21:16:10.391976Z"
    },
    {
      "code": "LAW-5",
      "version": 9,
      "at": "2026-12-01T21:15:11.661215Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-01T21:16:10.415563Z"
    },
    {
      "code": "LAW-6",
      "version": 11,
      "at": "2026-12-01T21:16:43.988952Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-01T21:17:23.691624Z"
    },
    {
      "code": "LAW-17",
      "version": 6,
      "at": "2026-12-01T23:27:56.429219Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-01T23:28:43.698339Z"
    },
    {
      "code": "LAW-1",
      "version": 14,
      "at": "2026-12-03T05:32:45.282912Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-03T06:17:25.031778Z"
    },
    {
      "code": "LAW-1",
      "version": 15,
      "at": "2026-12-03T06:16:49.726751Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-03T06:17:25.441274Z"
    },
    {
      "code": "LAW-9",
      "version": 11,
      "at": "2026-12-03T18:01:12.613094Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-04T06:32:08.571542Z"
    },
    {
      "code": "LAW-17",
      "version": 10,
      "at": "2026-12-03T18:01:13.367003Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-04T06:32:08.589043Z"
    },
    {
      "code": "LAW-6",
      "version": 12,
      "at": "2026-12-05T03:05:11.603954Z",
      "by": "thread:local_6ab1ad67",
      "must_check": true,
      "reasons": [
        "measure"
      ],
      "verdict": "ok",
      "verdict_at": "2026-12-05T03:05:57.862618Z"
    }
  ],
  "per_week": {
    "2026-W49": 12
  },
  "reverts": 0,
  "overdue_open": 0,
  "checked_late": 0,
  "changed_not_reverted": 0,
  "sampling": false,
  "day30": {
    "from": "2026-12-01T04:50:28.442393Z",
    "interpretations": "unmeasured: the memory store's clause field is not in force yet",
    "over": false,
    "to": "2026-12-31T04:50:28.442393Z",
    "versions": 12
  }
}
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'law upkeep: HTTP 502' } : { ok: true, data: lawMaintenanceOf(body) } }) as unknown as BriefSources

describe('law-maintenance', () => {
  it('lists every text version newest first, and the card is clear with nothing overdue, late or open', () => {
    const b = lawMaintenanceBlock('law-maintenance', spec, sources(ANSWER), now)
    expect(b.rows).toHaveLength(12)
    expect(b.rows[0].map(c => c.text)).toEqual(['LAW-6', 'v12', 'Dec 4, 21:05', 'measure', 'ok'])
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '0', unit: 'checks overdue', tone: 'done' }, say: '12 text versions since Nov 30: 0 checked late, 0 reverted', exceptions: [] })
  })

  it('watches a version due a check with no verdict, and the route\'s overdue count', () => {
    const open = { ...ANSWER, overdue_open: 1, versions: [...ANSWER.versions, { code: 'LAW-13', version: 5, at: '2026-12-09T05:00:00Z', must_check: true, reasons: ['standards'], verdict: '' }] }
    const b = lawMaintenanceBlock('law-maintenance', spec, sources(open), now)
    expect(b.rows[0].map(c => c.text)).toEqual(['LAW-13', 'v5', 'Dec 8, 23:00', 'standards', 'not checked'])
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '1', unit: 'check overdue', tone: 'you' } })
    expect(b.card!.exceptions.map(e => e.text)).toEqual(['LAW-13 v5 not checked'])
  })

  it('a failed read says why, with no rows', () => {
    const b = lawMaintenanceBlock('law-maintenance', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('law upkeep not read: law upkeep: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: law upkeep: HTTP 502' })
  })

  it('refuses what is not the upkeep answer, and an answer that says it could not look', () => {
    expect(() => lawMaintenanceOf([ANSWER])).toThrow(/not one object/)
    expect(() => lawMaintenanceOf({ error: 'register not read' })).toThrow('register not read')
    expect(() => lawMaintenanceOf({ since: '2026-12-01T00:00:00Z', versions: [] })).toThrow(/no since, versions or counts/)
    expect(() => lawMaintenanceOf({ ...ANSWER, versions: [{ code: 'LAW-1' }] })).toThrow(/version 0 has no code/)
  })
})
