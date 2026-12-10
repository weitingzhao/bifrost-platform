import type { CardSummary } from './cards/cardTypes'
import { type Block, type Cell, type Read, muted } from './briefCells'
import { agoText } from './lineBlocks'
import { defineBlocks } from './blockRegistry'
import { blockModule, noReadings } from './blockModule'
import { addressOf } from './engineReads'

/** The registered blocks this module draws (console/ui-blocks.json). */
export const LINE_ALIVE_BLOCKS = defineBlocks('line-alive')

/*
 * line-alive: is a line working, all lines or one (line=<seat id>). The map computes each seat's signs from the
 * roster and the platform's records (GET /api/v1/catalog/workforce): its thread's last heartbeat, last read of its
 * mail and last commit, awake when the newest is within the map's window; the mail still unread and since when; and
 * the ledger item it last wrote it is doing. The block adds no rule of its own: what reads "not reading its mail" is
 * the unread count and the oldest unread letter's age, side by side, as the map serves them.
 */

export type AliveMember = {
  seat: string
  /** "liaison" when nobody sits the seat and the thread only answers its mail. */
  via?: string
  title?: string
  /** The title the seat's thread last reported in its heartbeats: the desktop sidebar's title, as the Owner named it. */
  thread_title?: string
  display_name?: string
  kind?: string
  /** The member's thread (thread:local_…); a side session's seat is its thread id. */
  thread?: string
  /** The harness sessions its thread beat from, newest first, named as GET /agent/threads names them. */
  sessions?: { vendor: string; thread: string; last_beat?: string }[]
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

export const WORKFORCE_PATH = addressOf({ group: 'catalog', name: 'workforce', params: {} })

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
    nameSubInText: true as const,
    title: line ? `Is ${line} working` : 'Is each line working',
    columns: ['Line', 'State', 'Mail', 'Doing'],
    // The state reads with its signs under it; the item it is doing reads in words and wraps.
    cols: [{ width: '22%', narrow: '26%', wrap: 'word' }, { width: '24%', narrow: '26%', role: 'text', wrap: 'word' }, undefined, { role: 'text', wrap: 'word' }] as Block['cols'],
    source: `the map's workforce (GET ${WORKFORCE_PATH}): each seat's last heartbeat, last mail read and last commit, its unread mail, and the ledger item it last wrote it is doing`,
  }
  const href = `#brief?b=line-alive${line ? `&line=${encodeURIComponent(line)}` : ''}`
  const face = { id: 'line-alive', name: line ? `Is ${line} working` : 'Is each line working', tab: 'Lines alive', scope: line ?? 'every line', at: new Date(now).toISOString(), every: '60 s', href, source: 'system' as const, chart: null }
  if (!read) return { ...base, rows: [], empty: 'not read', card: { ...face, main: { value: '–', unit: '' }, say: 'workforce not read', state: 'unmeasured', exceptions: [], size: 's' } }
  if (!read.ok) return { ...base, rows: [], empty: `workforce not read: ${read.reason}`, card: { ...face, main: { value: '–', unit: '' }, say: `workforce not read: ${read.reason}`, state: 'unmeasured', exceptions: [], size: 's' } }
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
  // The card (ADDING-A-BLOCK v2.0 step 4): how many lines are awake by the map's own rule; the lines with mail they have
  // not read named, the oldest letter first (unread mail is the map's raw count: any is worth a look).
  const oldestOf = (e: AliveMember) => Date.parse(e.awake?.oldest_unread_at ?? '') || Infinity
  const mail = [...withMail].sort((a, b) => oldestOf(a) - oldestOf(b))
  const card: CardSummary = members.length
    ? {
      ...face,
      main: { value: String(count('awake')), unit: `of ${members.length} awake`, ...(count('awake') ? { tone: 'done' as const } : {}) },
      say: `${count('asleep')} asleep · ${count('unknown')} unknown${mail.length ? ` · ${mail.length} with unread mail` : ''}`,
      state: mail.length ? 'watch' : 'clear',
      exceptions: mail.slice(0, 3).map(e => ({ key: 'idle' as const, text: e.seat, aside: `${e.awake?.unread} unread${e.awake?.oldest_unread_at ? ` · oldest ${agoText(e.awake.oldest_unread_at, now)}` : ''}`, href, title: `${e.display_name ?? e.seat}: ${e.awake?.unread} letters unread` })),
      legend: ([['done', 'awake'], ['grey-2', 'asleep'], ['grey-3', 'unknown']] as const).map(([key, label]) => ({ key, label, value: count(label), title: `${count(label)} ${label}` })).filter(p => p.value > 0),
      size: mail.length ? 'm' : 's',
    }
    : { ...face, main: { value: '–', unit: '' }, say: line ? `${line} is not a seat in the roster` : 'no line in the roster', state: 'unmeasured', exceptions: [], size: 's' }
  return {
    ...base, card, rows, ...(lead ? { lead } : {}),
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

/** A line's seat as the plan page's head names it (Owner 12-06 ~23:10 CT: a page opened for a line says whose line it
 *  is; ~23:30 CT: the page is English, and under the name the session's own name as the user gave it in the sidebar,
 *  word for word; the system's ids only on hover). name: the line's English name, its seat id without the number
 *  (10-cockpit → Cockpit); session: the sidebar title its thread last reported, null when none was reported. */
export type HeadSeat = { name: string; session: string | null; seat: string; domain: string; awake: string | null; awakeAgo: string | null; /** The newest harness session its thread beat from (vendor, thread), to find its model in GET /agent/threads. */ harness: { vendor: string; thread: string } | null }

const UPPER = new Set(['ci', 'ui', 'mcp', 'ib', 'api', 'prod', 'stg'])
/** A seat id as an English name: the leading number dropped, each word capitalised (3-4-verify-release-ci → Verify Release CI). */
export function seatName(seat: string): string {
  const words = seat.replace(/^[\d-]+/, '').split('-').filter(Boolean)
  return words.length ? words.map(w => (UPPER.has(w) ? w.toUpperCase() : w[0]!.toUpperCase() + w.slice(1))).join(' ') : seat
}

/** The name a page head gives a seat: its roster title when the seat card carries one (SDK · Architecture), else the
 *  id spelled out (seatName); the id itself only on hover (Owner 12-08: "Sdk Widget Shell" read as a typo). */
export function seatHeadName(seat: Pick<HeadSeat, 'name'>, title: string | null | undefined): string {
  return title?.trim() || seat.name
}

export function headSeatOf(map: AliveMap | undefined, line: string | null, now = Date.now()): HeadSeat | null {
  if (!map || !line) return null
  for (const d of map.domains) {
    const m = d.members?.find(x => x.seat === line)
    if (!m) continue
    const signs = [m.awake?.last_beat, m.awake?.last_read, m.awake?.last_commit].filter((x): x is string => !!x).map(Date.parse).filter(Number.isFinite)
    const newest = signs.length ? Math.max(...signs) : null
    return { name: seatName(m.seat), session: m.thread_title || null, seat: m.seat, domain: d.domain, awake: m.awake?.value ?? null, awakeAgo: newest != null ? agoText(new Date(newest).toISOString(), now) : null, harness: m.sessions?.[0] ? { vendor: m.sessions[0].vendor, thread: m.sessions[0].thread } : null }
  }
  return null
}

/** The agent sitting a seat as its harness reported it: maker, model, client version and effort (absent: not reported). */
export type HeadAgent = { vendor: string; model: string | null; version: string | null; effort: string | null }

/** A model id as a name: claude-sonnet-5 → Sonnet 5, claude-opus-5-5 → Opus 5.5; any other id as served. */
export function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?(?:-\d{8})?$/.exec(id)
  return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id
}

/** The seat's newest session in the threads read, as its heartbeats last reported it; null when the read has no row for it. */
export function headAgentOf(seat: HeadSeat | null, threads: { thread: string; vendor: string; model?: string; harness_version?: string; effort?: string }[] | undefined): HeadAgent | null {
  if (!seat?.harness || !threads) return null
  const t = threads.find(x => x.thread === seat.harness!.thread && x.vendor === seat.harness!.vendor)
  return t ? { vendor: t.vendor, model: t.model ?? null, version: t.harness_version ?? null, effort: t.effort ?? null } : { vendor: seat.harness.vendor, model: null, version: null, effort: null }
}

/** Whether a line's sessions are alive (Brief spec 3b). */
export const LINE_ALIVE = blockModule({ ids: LINE_ALIVE_BLOCKS, readings: noReadings(LINE_ALIVE_BLOCKS), build: (_id, spec, src) => lineAliveBlock(src.workforce, spec.line), card: true })
