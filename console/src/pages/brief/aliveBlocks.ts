import { type Block, type Cell, type Read, muted } from './briefCells'
import { agoText } from './lineBlocks'
import { defineBlocks } from './blockRegistry'

/** The registered blocks this module draws (console/ui-blocks.json). */
defineBlocks('brief.line-alive')

/*
 * line-alive: is a line working, all lines or one (line=<seat id>). The map computes each seat's signs from the
 * roster and the platform's records (GET /api/v1/catalog/workforce): its thread's last heartbeat, last read of its
 * mail and last commit, awake when the newest is within the map's window; the mail still unread and since when; and
 * the ledger item it last wrote it is doing. The block adds no rule of its own: what reads "not reading its mail" is
 * the unread count and the oldest unread letter's age, side by side, as the map serves them.
 */

export type AliveMember = {
  seat: string
  title?: string
  display_name?: string
  kind?: string
  /** The member's thread (thread:local_…); a side session's seat is its thread id. */
  thread?: string
  /** Who started a side session: the seat id, or the opener's thread id when it is itself a side session. */
  invited_by?: string
  awake?: {
    value?: string
    last_beat?: string | null
    last_read?: string | null
    last_commit?: string | null
    unread?: number | null
    oldest_unread_at?: string | null
    reason?: string | null
    sources_failed?: string[] | null
  }
  doing?: { id?: string; title?: string; updated_at?: string } | null
}

/** The parts of GET /api/v1/catalog/workforce this block reads. */
export type AliveMap = {
  read_at?: string
  rule?: { awake_within_minutes?: number; say?: string }
  domains: { domain: string; members?: AliveMember[] }[]
  notes?: string[]
}

export const WORKFORCE_PATH = '/api/v1/catalog/workforce'

/** The map out of the platform's answer or the engine's ({data: …}). */
export function aliveMapOf(body: unknown): AliveMap {
  const o = body as (AliveMap & { data?: AliveMap }) | null
  const m = o && Array.isArray(o.domains) ? o : o?.data
  if (!m || !Array.isArray(m.domains)) throw new Error('workforce: the answer has no domains')
  return m
}

// Kinds that are a line: a seat of the roster. Side sessions and temporary seats are left out unless named.
const LINE_KINDS = new Set(['owner', 'contract', 'outside'])
// The order rows are listed in: what needs a look first.
const ORDER: Record<string, number> = { unknown: 1, asleep: 2, awake: 3 }

const newest = (...at: (string | null | undefined)[]) => at.filter((a): a is string => !!a).sort((a, b) => Date.parse(b) - Date.parse(a))[0]

/** The state with how long since the newest sign, each of the three signs under it. */
function stateCell(a: NonNullable<AliveMember['awake']>, now: number): Cell {
  const part = (name: string, at: string | null | undefined) => (at ? `${name} ${agoText(at, now)}` : `${name} –`)
  const last = newest(a.last_beat, a.last_read, a.last_commit)
  const sub = [part('beat', a.last_beat), part('read', a.last_read), part('commit', a.last_commit)].join(' · ')
  const since = last ? ` · ${agoText(last, now)}` : ''
  if (a.value === 'awake') return { text: `awake${since}`, sub, tone: 'up' }
  if (a.value === 'asleep') return { text: `asleep${since}`, sub }
  return { ...muted(`unknown${since}`, a.reason === 'source_unreadable' ? `not read: ${(a.sources_failed ?? []).join(', ')}` : 'no heartbeat, mail read or commit recorded'), sub }
}

function mailCell(a: NonNullable<AliveMember['awake']>, now: number): Cell {
  if (a.unread == null) return muted('not read', a.sources_failed?.includes('mailbox') ? 'the mailbox was not read' : 'not served')
  if (a.unread === 0) return muted('0')
  const old = a.oldest_unread_at ? agoText(a.oldest_unread_at, now) : null
  return { text: `${a.unread} unread`, ...(old ? { sub: `oldest ${old}` } : {}), tone: 'down' }
}

export function lineAliveBlock(read: Read<AliveMap> | undefined, line: string | null, now = Date.now()): Block {
  const base = {
    id: 'line-alive' as const,
    title: line ? `Is ${line} working` : 'Is each line working',
    columns: ['Line', 'State', 'Mail', 'Doing'],
    source: `the map's workforce (GET ${WORKFORCE_PATH}): each seat's last heartbeat, last mail read and last commit, its unread mail, and the ledger item it last wrote it is doing`,
  }
  if (!read) return { ...base, rows: [], empty: 'not read' }
  if (!read.ok) return { ...base, rows: [], empty: `workforce not read: ${read.reason}` }
  const m = read.data
  const seen = new Map<string, AliveMember>()
  for (const d of m.domains) for (const e of d.members ?? []) if (!seen.has(e.seat)) seen.set(e.seat, e)
  const all = [...seen.values()]
  const members = line ? all.filter(e => e.seat === line) : all.filter(e => LINE_KINDS.has(e.kind ?? ''))
  const window = m.rule?.awake_within_minutes
  const unreadOld = (e: AliveMember) => (e.awake?.unread ?? 0) > 0
  const rows = members
    .sort((a, b) => Number(unreadOld(b)) - Number(unreadOld(a)) || (ORDER[a.awake?.value ?? ''] ?? 9) - (ORDER[b.awake?.value ?? ''] ?? 9) || a.seat.localeCompare(b.seat))
    .map(e => {
      const a = e.awake ?? {}
      return [
        { text: e.seat, ...(e.display_name && e.display_name !== e.seat ? { sub: e.display_name } : {}) },
        stateCell(a, now),
        mailCell(a, now),
        e.doing?.title ? { text: e.doing.title, ...(e.doing.id ? { sub: `${e.doing.id.slice(e.doing.id.lastIndexOf('/') + 1)}${e.doing.updated_at ? ` · written ${agoText(e.doing.updated_at, now)} ago` : ''}` } : {}), title: `the line's own words: ${e.doing.title}` } : muted('–', 'no open ledger item'),
      ]
    })
  const count = (v: string) => members.filter(e => (e.awake?.value ?? 'unknown') === v).length
  const withMail = members.filter(unreadOld)
  const lead = members.length
    ? `${count('awake')} awake · ${count('asleep')} asleep · ${count('unknown')} unknown${withMail.length ? ` · ${withMail.length} with unread mail` : ''}`
    : undefined
  const left = line ? 0 : all.length - members.length
  return {
    ...base, rows, ...(lead ? { lead } : {}),
    ...(rows.length ? {} : { empty: line ? `${line} is not a seat in the roster` : 'no line in the roster' }),
    notes: [
      `Awake: the newest of the last heartbeat, mail read and commit is within ${window ? `${window} minutes` : 'the map\'s window (not served)'}; asleep: older; unknown: none recorded, or a source not read.`,
      'Rows: lines with unread mail first, then unknown, asleep, awake. State: how long since the newest of the three signs, each one under it.',
      'Doing: the ledger item the line last wrote it is doing, in its own words; when the line last wrote it is under it.',
      ...(left ? [`${left} side sessions and temporary seats left out; name one with line=<seat id>.`] : []),
      ...(m.read_at ? [`The map answered from memory as of ${agoText(m.read_at, now)} ago.`] : []),
    ],
  }
}
