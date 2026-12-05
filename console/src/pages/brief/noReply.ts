import type { Read } from './briefCells'
import type { HandedTask, TaskList } from './handedOut'

/*
 * No reply yet (LANE-FACE3-NOW, plan page round 3, block plan-now, its third part): what the line sent that nobody has
 * acted on, by kind, all from the system's records: task letters not read, delivered and not judged, read and gone
 * quiet (the task read's stall), and asks with no letter back (GET /api/v1/agentrt/letters?unanswered=1&with=…).
 * The asks are read in a short window (lettersPath), not a week every minute.
 */

export const NO_REPLY_HOURS = 48

export type Letter = { message_id: string; from: string; to: string; kind: string; type?: string; summary?: string; about?: string[]; at: string; read_at: string | null; answered_at: string | null; waited_seconds: number | null }
export type LettersRead = { letters: Letter[]; read_at?: string }

/** The asks the line's session sent with no letter back, in the last NO_REPLY_HOURS hours. */
export const lettersPath = (session: string, now: number) => `/api/v1/agentrt/letters?${new URLSearchParams({
  with: `thread:${session.replace(/^thread:/, '')}`, unanswered: '1', since: new Date(now - NO_REPLY_HOURS * 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z'), limit: '50',
})}`

export type NoReplyRow = { id: string; to: string; what: string; at: string; waitedMinutes: number | null; read: boolean }
export type NoReplyPart = { key: 'unread' | 'unjudged' | 'stalled' | 'asks'; name: string; rows: NoReplyRow[]; reason: string | null }

type Stall = { stalled?: boolean; quiet_minutes?: number }

export function noReplyOf(session: string | null, tasks: Read<TaskList> | undefined, letters: Read<LettersRead> | undefined, now: number): NoReplyPart[] {
  const mine = (t: HandedTask) => session != null && bare(t.from) === bare(session)
  const taskReason = !tasks ? 'task letters not read' : !tasks.ok ? `task letters not read: ${tasks.reason}` : null
  const sent = tasks?.ok ? tasks.data.tasks.filter(mine) : []
  const row = (t: HandedTask, since: string | null | undefined): NoReplyRow => ({
    id: t.task_id, to: bare(t.to), what: t.summary, at: since ?? t.at,
    waitedMinutes: Math.max(0, Math.round((now - Date.parse(since ?? t.at)) / 60_000)), read: t.read_at != null,
  })
  const stallOf = (t: HandedTask) => (t as HandedTask & { stall?: Stall }).stall
  const asks: NoReplyPart = !letters ? { key: 'asks', name: 'Asked, no answer', rows: [], reason: 'letters not read' }
    : !letters.ok ? { key: 'asks', name: 'Asked, no answer', rows: [], reason: `letters not read: ${letters.reason}` }
      : {
        key: 'asks', name: 'Asked, no answer', reason: null,
        rows: letters.data.letters.filter(l => session != null && bare(l.from) === bare(session) && l.answered_at == null).map(l => ({
          id: l.message_id, to: bare(l.to), what: l.summary ?? `${l.type ?? l.kind} letter`, at: l.at,
          waitedMinutes: l.waited_seconds != null ? Math.round(l.waited_seconds / 60) : null, read: l.read_at != null,
        })),
      }
  return [
    { key: 'unread', name: 'Task not read', rows: sent.filter(t => t.state === 'queued').map(t => row(t, t.at)), reason: taskReason },
    { key: 'unjudged', name: 'Delivered, waiting on your verdict', rows: sent.filter(t => t.state === 'delivered').map(t => row(t, t.delivered_at)), reason: taskReason },
    { key: 'stalled', name: 'Read, then quiet', rows: sent.filter(t => t.state === 'claimed' && stallOf(t)?.stalled).map(t => row(t, t.read_at)), reason: taskReason },
    asks,
  ]
}

const bare = (t: string) => t.replace(/^thread:/, '')
