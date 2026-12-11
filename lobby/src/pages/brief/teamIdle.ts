import type { Read } from './briefCells'
import { addressOf } from './engineReads'

/*
 * Who is idle and why (LANE-FACE3-NOW, plan page round 3, block plan-idle): one row per side session of the line's
 * team, its reason as the coordination read gives it (GET /api/v1/agentrt/team-idle, each side's reason), never judged
 * again here. The page only names and orders the reasons: the ones that want someone to act first (a task not read,
 * read then quiet, waiting on the Owner's card), then the waits on a machine or another line, then the free and the
 * working. Waiting on CI and waiting on the release window are drawn apart from quiet: a read that serves neither
 * reason says them not measured, not zero.
 */

export const IDLE_KINDS = ['unread_task', 'quiet_on_task', 'waiting_owner_card', 'waiting_line', 'waiting_ci', 'waiting_window', 'queue_empty', 'working'] as const
export type IdleKind = (typeof IDLE_KINDS)[number]

export const IDLE_LABEL: Record<IdleKind, string> = {
  unread_task: 'Task not read',
  quiet_on_task: 'Read, then nothing',
  waiting_owner_card: 'Waiting on your card',
  waiting_line: 'Waiting on another line',
  waiting_ci: 'Waiting on CI',
  waiting_window: 'Waiting on the release window',
  queue_empty: 'Free: queue empty',
  working: 'Working',
}

export type TeamSide = { thread: string; last_beat?: string; quiet_minutes?: number; open_tasks?: number; idle?: boolean; reason?: string; waits_on?: string }
/** A thread whose oldest unread letter has waited unheard_after_minutes with no sign of life since (busy: signs since,
 *  unread all the same: a session in a long foreground wait). */
export type UnheardThread = { thread: string; opener?: string; unread: number; oldest_at: string; waiting_minutes: number; last_sign?: string; busy?: boolean }
export type TeamIdleRead = {
  teams?: { opener: string; sides?: TeamSide[]; idle?: boolean; open_items?: number }[]; sides_read?: boolean; read_at?: string; idle_after_minutes?: number
  /** Absent on a platform before the mail watch: then mail waiting is not measured. */
  unheard?: UnheardThread[]; mail_read?: boolean; unheard_after_minutes?: number
}

/** Every thread's mail waiting unread past the watch's line (team-idle all=1; the station's doorbell). */
export const ALL_IDLE_PATH = addressOf({ group: 'agents', name: 'team-idle', params: { all: '1' } })
export function allIdleOf(body: unknown): TeamIdleRead {
  if (body == null || typeof body !== 'object') throw new Error('team idle: unexpected answer')
  return body as TeamIdleRead
}

export type IdleRow = { thread: string; name: string | null; mail: { unread: number; waitingMinutes: number } | null; kind: IdleKind | null; label: string; waitsOn: string | null; quietMinutes: number | null; openTasks: number; lastBeat: string | null }
export type MailRow = { thread: string; name: string | null; unread: number; waitingMinutes: number; busy: boolean; label: string }
/** Threads with letters waiting unread (the read's unheard): who, how many, how long the oldest has waited. */
export type MailView = { rows: MailRow[]; after: number | null; reason: string | null }
export type IdleView = {
  rows: IdleRow[]
  /** Mail waiting unread, apart from the sides' reasons: it covers the line's own thread too. */
  mail?: MailView
  /** Per kind: how many sides stand so. */
  counts: Record<IdleKind, number>
  /** Said when nothing could be read or judged. */
  reason: string | null
}

/** The read's reason as the page names it; waiting_owner is the Owner's card. An unknown reason keeps its own word. */
const kindOf = (r: string | undefined): IdleKind | null =>
  r === 'waiting_owner' ? 'waiting_owner_card' : (IDLE_KINDS as readonly string[]).includes(r ?? '') ? (r as IdleKind) : null

export const MAIL_BUSY = 'in a foreground wait: letters unread'
export const MAIL_QUIET = 'no sign of life since the oldest came'

/** The read's unheard threads, longest wait first; a read without the field says mail waiting is not measured. */
export function mailView(read: TeamIdleRead, names: Record<string, string> = {}): MailView {
  const after = read.unheard_after_minutes ?? null
  if (!Array.isArray(read.unheard)) return { rows: [], after, reason: 'mail waiting not measured: the team read serves no unheard threads' }
  if (read.mail_read === false) return { rows: [], after, reason: 'mail waiting not read: the platform could not read the letters' }
  const rows = read.unheard.filter(u => u && typeof u.thread === 'string').map(u => ({
    thread: bare(u.thread), name: names[bare(u.thread)] ?? null, unread: u.unread ?? 0, waitingMinutes: u.waiting_minutes ?? 0, busy: u.busy === true, label: u.busy ? MAIL_BUSY : MAIL_QUIET,
  })).sort((a, b) => b.waitingMinutes - a.waitingMinutes)
  return { rows, after, reason: rows.length ? null : `no thread has a letter waiting unread over ${after ?? 30} min` }
}

/**
 * names: the map's display names by bare thread id (the workforce read): a row leads with the name, the id kept for the
 * title. A thread that is both a side with a reason and in the unheard list is one row: its letters waiting are said on
 * its reason's row, and the mail list keeps only threads that are no side here, so no thread reads two ways at once.
 */
export function idleView(read: Read<TeamIdleRead> | undefined, opener: string | null, names: Record<string, string> = {}): IdleView {
  const counts = Object.fromEntries(IDLE_KINDS.map(k => [k, 0])) as Record<IdleKind, number>
  if (!read) return { rows: [], counts, reason: 'not read' }
  if (!read.ok) return { rows: [], counts, reason: `team not read: ${read.reason}` }
  const allMail = mailView(read.data, names)
  if (read.data.sides_read === false) return { rows: [], mail: allMail, counts, reason: 'the platform could not read the side sessions' }
  const teams = (read.data.teams ?? []).filter(t => !opener || bare(t.opener) === bare(opener))
  // One row a session: a thread heard under two openers (or twice under one) is one side, its newest beat kept
  // (PROD 12-05 17:05 CT, part=idle: the UI chief of staff and UI / Console each drew two rows).
  const byThread = new Map<string, TeamSide>()
  for (const s of teams.flatMap(t => t.sides ?? [])) {
    const was = byThread.get(bare(s.thread))
    if (!was || (s.last_beat ?? '') > (was.last_beat ?? '')) byThread.set(bare(s.thread), s)
  }
  const sides = [...byThread.values()]
  if (!sides.length) return { rows: [], mail: allMail, counts, reason: `no side session heard${opener ? ` for ${bare(opener)}` : ''}` }
  const waiting = new Map(allMail.rows.map(m => [m.thread, m]))
  const rows: IdleRow[] = sides.map(s => {
    const kind = kindOf(s.reason)
    const t = bare(s.thread)
    const m = waiting.get(t)
    return {
      thread: t, name: names[t] ?? null, mail: m ? { unread: m.unread, waitingMinutes: m.waitingMinutes } : null,
      kind, label: kind ? IDLE_LABEL[kind] : s.reason ? s.reason : 'reason not served',
      waitsOn: s.waits_on ? (names[bare(s.waits_on)] ?? bare(s.waits_on)) : null, quietMinutes: s.quiet_minutes ?? null, openTasks: s.open_tasks ?? 0, lastBeat: s.last_beat ?? null,
    }
  })
  for (const r of rows) if (r.kind) counts[r.kind] = (counts[r.kind] ?? 0) + 1
  const rank = (k: IdleKind | null) => (k ? IDLE_KINDS.indexOf(k) : IDLE_KINDS.length)
  rows.sort((a, b) => rank(a.kind) - rank(b.kind) || (b.quietMinutes ?? 0) - (a.quietMinutes ?? 0))
  const onRows = new Set(rows.map(r => r.thread))
  const rest = allMail.rows.filter(m => !onRows.has(m.thread))
  const mail: MailView = { ...allMail, rows: rest, reason: rest.length ? null : allMail.reason ?? (allMail.rows.length ? 'every thread with mail waiting is a side above, said on its row' : null) }
  return { rows, mail, counts, reason: null }
}

/** A row's lead: the map's name for the thread, else "unnamed" and its id cut to 8, as the who column says it
 *  (liveActivity's unnamed; the whole id goes in the title). */
export const threadLead = (thread: string, name: string | null) => name ?? `unnamed ${thread.replace(/^thread:/, '').replace(/^local_/, '').slice(0, 8)}`

const bare = (t: string) => t.replace(/^thread:/, '')
