import { describe, expect, it } from 'vitest'
import { ageText, pgBackupsBlock, pgBackupsOf, PG_BACKUPS_SOURCE } from '../pgBackupsBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 0-foundation-decouple: pg-backups made by scripts/ui-blocks/new_block.py --source (Brief spec 3b), filled
// in by hand. The answers below are shaped like GET /api/v1/cluster/postgres/backup-status on PROD that day (OK is
// copied from get_postgres_backup_status); the failing ones follow api/internal/cluster/postgres_backup.go's branches.

const now = Date.parse('2026-12-09T06:14:10Z')
const spec = parseBriefHash('#brief?b=pg-backups')
const key = `src:${PG_BACKUPS_SOURCE.name}` as const
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'postgres backups: HTTP 502' } : { ok: true, data: pgBackupsOf(body) } }) as unknown as BriefSources

const OK = {
  fresh: true, signal: 'ok', last_completed_at: '2026-12-09T04:45:17Z', last_backup_name: 'bifrost-postgres-daily-20261209030000',
  last_backup_phase: 'completed', max_age_hours: 48, age_hours: 1.4816226961225, backup_count: 31, wal_archiving_ok: true,
  wal_archiving_detail: 'ContinuousArchivingSuccess · Continuous archiving is working', generated_at: '2026-12-09T06:14:10.841706041Z',
}

describe('pg-backups', () => {
  it('a fresh backup: its age on the card, clear, and the whole answer in the table', () => {
    const b = pgBackupsBlock('pg-backups', spec, sources(OK), now)
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '1.5', unit: 'h old' }, exceptions: [] })
    expect(b.card?.say).toBe('ran: newest 1.5 h old, limit 48 h; 31 Backup CRs')
    const rows = Object.fromEntries(b.rows.map(r => [r[0]!.text, r[1]!.text]))
    expect(rows).toMatchObject({ Fresh: 'yes (ok)', 'Newest backup age': '1.5 h', 'Newest backup': OK.last_backup_name, 'Backup CRs': '31', Stuck: 'none' })
  })

  it('a stale backup is watch, with the age past the limit as its exception', () => {
    const b = pgBackupsBlock('pg-backups', spec, sources({ ...OK, fresh: false, signal: 'fail', age_hours: 60 }), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '2.5', unit: 'd old' }, size: 'm' })
    expect(b.card?.exceptions.map(e => e.text)).toEqual(['newest 2.5 d old'])
  })

  it('no completed backup is an answer (watch), not unmeasured', () => {
    const { last_completed_at: _a, last_backup_name: _n, last_backup_phase: _p, age_hours: _h, ...none } = OK
    const b = pgBackupsBlock('pg-backups', spec, sources({ ...none, fresh: false, signal: 'fail', backup_count: 0 }), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: 'none' } })
    expect(b.card?.exceptions.map(e => e.text)).toEqual(['no completed backup'])
  })

  it('stuck Backups and WAL archiving down are degraded, each an exception', () => {
    const b = pgBackupsBlock('pg-backups', spec, sources({ ...OK, fresh: false, signal: 'degraded', stuck_backups: ['b-1'], wal_archiving_ok: false, wal_archiving_detail: 'ContinuousArchivingFailing' }), now)
    expect(b.card).toMatchObject({ state: 'watch' })
    expect(b.card?.say).toMatch(/^degraded: /)
    expect(b.card?.exceptions.map(e => e.text)).toEqual(['WAL archiving down', 'stuck b-1'])
  })

  it('the platform could not list the Backups: unmeasured with why, never fail', () => {
    const b = pgBackupsBlock('pg-backups', spec, sources({ fresh: false, signal: 'fail', max_age_hours: 48, backup_count: 0, error: 'forbidden', failed_at: 'list_backups', generated_at: OK.generated_at }), now)
    expect(b.rows).toEqual([])
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, say: 'backups not listed (list_backups): forbidden' })
  })

  it('a failed read says why, with no rows', () => {
    const b = pgBackupsBlock('pg-backups', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('postgres backups not read: postgres backups: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: postgres backups: HTTP 502' })
  })

  it('refuses an answer without the fields it reads', () => {
    expect(() => pgBackupsOf([{ a: 1 }])).toThrow(/unexpected answer/)
    expect(() => pgBackupsOf({ fresh: true })).toThrow(/unexpected answer/)
  })

  it('says an age in the unit a person reads', () => {
    expect([ageText(0.25), ageText(1.48), ageText(47.9), ageText(72)]).toEqual(['15 min', '1.5 h', '47.9 h', '3.0 d'])
  })
})
