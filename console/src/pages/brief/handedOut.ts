import type { Cell, Read } from './briefCells'
import { agoText, type LedgerEntry } from './lineBlocks'

/** The task-letter read used by list_tasks, including closed tasks in its 30-day window. */
export const tasksPath = (session: string) => `/api/v1/agentrt/tasks?${new URLSearchParams({ for: `thread:${session.replace(/^thread:/, '')}`, state: 'all' })}`

export type HandedTask = {
  task_id: string
  from: string
  to: string
  summary: string
  spec: { task: string; context?: string[] }
  at: string
  state: string
  need_by: string | null
  overdue: boolean
}
export type TaskList = { for: string; tasks: HandedTask[] }

/** A malformed list is unread data, never an empty list or a silently shortened one. */
export function tasksOf(body: unknown): TaskList {
  const o = body as TaskList | null
  if (!o || typeof o.for !== 'string' || !Array.isArray(o.tasks) || !o.tasks.every(t =>
    t && typeof t.task_id === 'string' && typeof t.from === 'string' && typeof t.to === 'string' &&
    typeof t.summary === 'string' && typeof t.spec?.task === 'string' &&
    (!t.spec.context || (Array.isArray(t.spec.context) && t.spec.context.every(c => typeof c === 'string'))) &&
    Number.isFinite(Date.parse(t.at)) && typeof t.state === 'string' && typeof t.overdue === 'boolean' &&
    (t.need_by == null || Number.isFinite(Date.parse(t.need_by))),
  )) throw new Error('tasks: unexpected answer')
  return o
}

export type Handoff = { id: string; what: string; detail: string; to: string; state: string; age: string; due: string | null; overdue: boolean; work: string | null }
export type HandoffGroup = { id: string; title: string; tasks: Handoff[] }
export type HandedOut = { count: number | null; reason: string | null; groups: HandoffGroup[] }
export const HANDOFF_WINDOW = 'Task letters sent in the platform\'s last 30 days; states are read from the platform. Age is time since sent.'
const sessionOf = (s: string) => s.replace(/^thread:/, '')

/** request_work writes the Work id as a separate context entry. Free prose and titles are not Work keys. */
export const taskWork = (t: HandedTask) => t.spec.context?.map(c => /^work:\s*(\S+)\s*$/i.exec(c)?.[1]).find(Boolean) ?? null

export function handedOutOf(read: Read<TaskList> | undefined, session: string | null, items: LedgerEntry[], now: number): HandedOut {
  const missing = (reason: string): HandedOut => ({ count: null, reason: `not read — ${reason}`, groups: [] })
  if (read && !read.ok) return missing(read.reason)
  if (!session) return missing('the line has no session in the roster')
  if (!read) return missing('tasks have not been read')
  if (sessionOf(read.data.for) !== sessionOf(session)) return missing('tasks were served for another session')
  const groups = new Map<string, HandoffGroup>()
  const tasks = read.data.tasks.filter(t => sessionOf(t.from) === sessionOf(session))
  for (const t of tasks) {
    const work = taskWork(t)
    const tied = items.filter(e => e.kind !== 'note' && work != null && e.work?.includes(work))
    const key = tied.map(e => e.id).join(',')
    const group = groups.get(key) ?? { id: key, title: tied.length ? tied.map(e => e.title).join(' · ') : 'not tied to an item', tasks: [] }
    group.tasks.push({ id: t.task_id, what: t.summary || t.spec.task, detail: t.spec.task, to: t.to, state: t.state === 'queued' ? 'unread' : t.state === 'claimed' ? 'read' : t.state, age: agoText(t.at, now), due: t.need_by, overdue: t.overdue, work })
    groups.set(key, group)
  }
  // Unmatched tasks stay visible after the item groups, including in a goal-scoped ledger.
  const unmatched = groups.get('')
  groups.delete('')
  return { count: tasks.length, reason: null, groups: [...groups.values(), ...(unmatched ? [unmatched] : [])] }
}

/** The text face uses the same groups and fields as the drawing. */
export function handoffRows(v: HandedOut): Cell[][] {
  if (v.reason) return [[{ text: `— Handed out (${v.reason})`, span: 5 }]]
  return [
    [{ text: `— Handed out (${v.count || 'none'})`, span: 5 }],
    ...v.groups.flatMap(g => [
      [{ text: g.title, span: 5 }],
      ...g.tasks.map(t => [
        { text: t.what, sub: [t.id, t.work].filter(Boolean).join(' · '), title: t.detail },
        { text: t.state }, { text: `to ${t.to}` },
        { text: t.due ? `${t.overdue ? 'overdue · ' : ''}${t.due}` : '–', ...(t.overdue ? { tone: 'down' as const } : {}) },
        { text: `age ${t.age}` },
      ]),
    ]),
  ]
}
