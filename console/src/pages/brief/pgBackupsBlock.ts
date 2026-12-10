/*
 * Postgres backups (#brief?b=pg-backups; line 0-foundation-decouple): did the Postgres backups run, and how old is the
 * newest. Asked 「备份跑了没有」「最新的备份多久以前」.
 *
 * It reads its own source, declared here (blockSource.ts, Brief spec 3b): the page through the engine (infra ·
 * cluster.postgres-backup, ZONE-2), get_brief from the platform (/api/v1/cluster/postgres/backup-status). The route
 * answers one object, not a list: whether the newest completed CNPG Backup is within max_age_hours (fresh, signal), its
 * name and age, how many Backup CRs there are, the stuck ones, and whether WAL archiving works. Every judgement (fresh,
 * signal, the age) is the platform's (api/internal/cluster/postgres_backup.go); this file only picks and lays it out.
 *
 * Two answers are not a backup that failed: a failed read (the engine or the platform did not answer), and an answer
 * with `error` (the platform could not list the Backups: failed_at kube_client or list_backups). Both are unmeasured,
 * never 0 or "fail" (LAW-8). "no completed CNPG Backup" (no age_hours, no error) is an answer: backups did not run.
 * Made by scripts/ui-blocks/new_block.py, then filled in by hand: the scaffold assumes a list, this route answers one object.
 */

import { defineBlocks } from './blockRegistry'
import { type Block, type Cell, muted } from './briefCells'
import type { CardException } from './cards/cardTypes'
import { blockSource } from './blockSource'
import { isObj } from './briefKit'
import { type CardFace, type Face, sourceBlock } from './sourceBlock'

export const PG_BACKUPS_BLOCKS = defineBlocks('pg-backups')

/** The route's answer as served (cluster.PostgresBackupStatusResponse; Detail is cleared on the way out). */
export type PgBackupStatus = {
  fresh: boolean
  signal: string
  last_completed_at?: string
  last_backup_name?: string
  last_backup_phase?: string
  max_age_hours: number
  age_hours?: number
  backup_count: number
  stuck_backups?: string[]
  wal_archiving_ok?: boolean
  wal_archiving_detail?: string
  error?: string
  failed_at?: string
  generated_at: string
}

/** The answer checked: the fields the block reads have their types, or it throws, so a bad answer is a reason. */
export function pgBackupsOf(body: unknown): PgBackupStatus {
  if (!isObj(body) || typeof body.fresh !== 'boolean' || typeof body.signal !== 'string' || typeof body.backup_count !== 'number' || typeof body.max_age_hours !== 'number') {
    throw new Error('postgres backups: unexpected answer: no fresh, signal, backup_count or max_age_hours')
  }
  return body as unknown as PgBackupStatus
}

/** Its source: the page asks the engine, get_brief the platform path. */
export const PG_BACKUPS_SOURCE = blockSource<PgBackupStatus>({
  name: 'pg-backups', label: 'postgres backups', path: '/api/v1/cluster/postgres/backup-status', engine: { group: 'infra', name: 'cluster.postgres-backup', params: {} },
  parse: pgBackupsOf, page: { staleTime: 60_000, retry: false },
})

const HREF = '#brief?b=pg-backups'

/** An age the platform gave in hours, in the unit a person reads: minutes under an hour, days past two. */
export const ageText = (h: number): string => (h < 1 ? `${Math.max(0, Math.round(h * 60))} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} d`)
/** The age as a card's number and unit (the number alone in main, the unit beside it). */
const ageMain = (h: number): { value: string; unit: string } => { const [value, unit] = ageText(h).split(' '); return { value: value!, unit: `${unit} old` } }

/** What wants someone, as the platform said it: no fresh backup, stuck Backups, WAL archiving down. At most 3. */
function exceptionsOf(s: PgBackupStatus): CardException[] {
  const out: CardException[] = []
  if (!s.fresh && s.age_hours == null) out.push({ key: 'you', text: 'no completed backup', aside: `${s.backup_count} Backup CRs`, href: HREF })
  else if (!s.fresh && s.age_hours != null && s.age_hours > s.max_age_hours) out.push({ key: 'you', text: `newest ${ageText(s.age_hours)} old`, aside: `limit ${s.max_age_hours} h`, href: HREF, ...(s.last_backup_name ? { title: s.last_backup_name } : {}) })
  if (s.wal_archiving_ok === false) out.push({ key: 'you', text: 'WAL archiving down', aside: s.wal_archiving_detail ?? '', href: HREF })
  for (const name of s.stuck_backups ?? []) out.push({ key: 'waiting', text: `stuck ${name}`, aside: 'Backup CR', href: HREF })
  return out.slice(0, 3)
}

/** The full form (XL, as=page, as=text): one row per thing the route says. */
function table(answer: PgBackupStatus): Face {
  const s = answer
  if (s.error) return { rows: [], empty: `backups not listed (${s.failed_at ?? 'unknown step'}): ${s.error}` }
  const v = (x: string | number | undefined | null, tone?: Cell['tone']): Cell => (x == null || x === '' ? muted('–') : { text: String(x), ...(tone ? { tone } : {}) })
  const rows: Cell[][] = [
    [{ text: 'Fresh' }, v(s.fresh ? `yes (${s.signal})` : `no (${s.signal})`, s.fresh ? 'up' : 'down')],
    [{ text: 'Newest backup age' }, s.age_hours == null ? muted('no completed backup') : v(ageText(s.age_hours), s.fresh ? undefined : 'down')],
    [{ text: 'Limit' }, v(`${s.max_age_hours} h`)],
    [{ text: 'Newest backup' }, v(s.last_backup_name)],
    [{ text: 'Completed at' }, v(s.last_completed_at)],
    [{ text: 'Phase' }, v(s.last_backup_phase)],
    [{ text: 'Backup CRs' }, v(s.backup_count)],
    [{ text: 'Stuck' }, s.stuck_backups?.length ? v(s.stuck_backups.join(', '), 'down') : muted('none')],
    [{ text: 'WAL archiving' }, s.wal_archiving_ok == null ? muted('not read') : v(`${s.wal_archiving_ok ? 'ok' : 'down'}${s.wal_archiving_detail ? ` · ${s.wal_archiving_detail}` : ''}`, s.wal_archiving_ok ? undefined : 'down')],
  ]
  return { rows }
}

/** The card (S): the newest backup's age, whether it is within the limit, and what wants someone. */
function card(answer: PgBackupStatus): CardFace {
  const s = answer
  const at = s.generated_at
  if (s.error) return { at, main: { value: '–', unit: '' }, say: `backups not listed (${s.failed_at ?? 'unknown step'}): ${s.error}`, state: 'unmeasured', exceptions: [] }
  const exceptions = exceptionsOf(s)
  const main = s.age_hours == null ? { value: 'none', unit: 'completed' } : ageMain(s.age_hours)
  const ok = s.fresh && s.signal === 'ok'
  const say = s.age_hours == null
    ? `no completed backup among ${s.backup_count} Backup CRs`
    : `${ok ? 'ran' : s.signal}: newest ${ageText(s.age_hours)} old, limit ${s.max_age_hours} h; ${s.backup_count} Backup CRs`
  return { at, main: { ...main, tone: ok ? 'done' : 'you' }, met: { good: ok ? 1 : 0, of: 1 }, say, state: ok ? 'clear' : 'watch', exceptions, ...(exceptions.length ? { size: 'm' as const } : {}) }
}

/** Postgres backups (Brief spec 3b): its block, and the source it reads. */
export const PG_BACKUPS = sourceBlock({
  ids: PG_BACKUPS_BLOCKS, source: PG_BACKUPS_SOURCE, scope: 'CNPG · newest completed',
  frame: { columns: ['What', 'Value'], cols: [{ width: '28%', wrap: 'word' }, { role: 'text', wrap: 'word' }] as Block['cols'] },
  table, card,
})
export const pgBackupsBlock = PG_BACKUPS.build
