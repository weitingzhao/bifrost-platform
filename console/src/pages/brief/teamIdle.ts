import type { Read } from './briefCells'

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
export type TeamIdleRead = { teams?: { opener: string; sides?: TeamSide[]; idle?: boolean; open_items?: number }[]; sides_read?: boolean; read_at?: string; idle_after_minutes?: number }

export type IdleRow = { thread: string; kind: IdleKind | null; label: string; waitsOn: string | null; quietMinutes: number | null; openTasks: number; lastBeat: string | null }
export type IdleView = {
  rows: IdleRow[]
  /** Per kind: how many sides stand so, or null when the read does not serve that reason yet. */
  counts: Record<IdleKind, number | null>
  /** Said when nothing could be read or judged. */
  reason: string | null
}

/** The read's reason as the page names it; waiting_owner is the Owner's card. An unknown reason keeps its own word. */
const kindOf = (r: string | undefined): IdleKind | null =>
  r === 'waiting_owner' ? 'waiting_owner_card' : (IDLE_KINDS as readonly string[]).includes(r ?? '') ? (r as IdleKind) : null

/** The reasons the read gives only from a later platform release: until one is seen they are not measured. */
const LATER = new Set<IdleKind>(['waiting_ci', 'waiting_window'])

export function idleView(read: Read<TeamIdleRead> | undefined, opener: string | null): IdleView {
  const counts = Object.fromEntries(IDLE_KINDS.map(k => [k, LATER.has(k) ? null : 0])) as Record<IdleKind, number | null>
  if (!read) return { rows: [], counts, reason: 'not read' }
  if (!read.ok) return { rows: [], counts, reason: `team not read: ${read.reason}` }
  if (read.data.sides_read === false) return { rows: [], counts, reason: 'the platform could not read the side sessions' }
  const teams = (read.data.teams ?? []).filter(t => !opener || bare(t.opener) === bare(opener))
  const sides = teams.flatMap(t => t.sides ?? [])
  if (!sides.length) return { rows: [], counts, reason: `no side session heard${opener ? ` for ${bare(opener)}` : ''}` }
  const rows: IdleRow[] = sides.map(s => {
    const kind = kindOf(s.reason)
    return {
      thread: bare(s.thread), kind, label: kind ? IDLE_LABEL[kind] : s.reason ? s.reason : 'reason not served',
      waitsOn: s.waits_on ? bare(s.waits_on) : null, quietMinutes: s.quiet_minutes ?? null, openTasks: s.open_tasks ?? 0, lastBeat: s.last_beat ?? null,
    }
  })
  for (const r of rows) if (r.kind) counts[r.kind] = (counts[r.kind] ?? 0) + 1
  const rank = (k: IdleKind | null) => (k ? IDLE_KINDS.indexOf(k) : IDLE_KINDS.length)
  rows.sort((a, b) => rank(a.kind) - rank(b.kind) || (b.quietMinutes ?? 0) - (a.quietMinutes ?? 0))
  return { rows, counts, reason: null }
}

const bare = (t: string) => t.replace(/^thread:/, '')
