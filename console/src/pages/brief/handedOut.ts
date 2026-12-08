import { shortActor } from '../../lib/delivery/releaseWindowWords'
import type { AliveMap } from './aliveBlocks'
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
  /** Its receiver's first deliver letter's cost part, when one says. */
  cost?: string
  /** What its receiver's first deliver letter says was not verified, in the receiver's words; empty when none says. */
  unverified?: string
  /** When its receiver read it, delivered it, and its sender judged it (accepted, returned...), as the platform has them. */
  read_at?: string | null
  delivered_at?: string | null
  verdict?: string
  verdict_at?: string | null
}
/** One session's task letters (GET /api/v1/agentrt/tasks?for=…). As a line's read (readLineTasks), for is the seat's
 *  session and tasks are those of the seat and its sub-lines together, once each. */
/** The asks one seat was sent and how it answered them, a week back at most (GET /agentrt/letters/asks; counts, no text). */
/** by_from: asks per sending line (the roster domain of the sender's thread; owner, unknown), summing to asked; absent
 *  from an older server (8-2, a6863d2c). */
export type StationAsks = { to: string; since: string; asked: number; by_kind?: Record<string, number>; by_from?: Record<string, number>; answered: number; unanswered: number; reply_median_seconds: number | null; open_oldest_seconds: number | null }

export type TaskList = {
  for: string
  tasks: HandedTask[]
  /** The line's sub-lines: desktop threads the seat's thread started, directly or through another (the workforce map). */
  sides?: LineSession[]
  /** Why the sub-lines are not known, when the map was not read. */
  sidesReason?: string
  /** Sub-lines whose letters were not read. */
  unread?: { session: string; label: string; reason: string }[]
  /** Names the map gives threads (bare thread id → display name). */
  names?: Record<string, string>
}
export type LineSession = { session: string; label: string }

/** A malformed list is unread data, never an empty list or a silently shortened one. */
export function tasksOf(body: unknown): TaskList {
  const o = body as TaskList | null
  if (!o || typeof o.for !== 'string' || !Array.isArray(o.tasks) || !o.tasks.every(t =>
    t && typeof t.task_id === 'string' && typeof t.from === 'string' && typeof t.to === 'string' &&
    typeof t.summary === 'string' && typeof t.spec?.task === 'string' &&
    (!t.spec.context || (Array.isArray(t.spec.context) && t.spec.context.every(c => typeof c === 'string'))) &&
    Number.isFinite(Date.parse(t.at)) && typeof t.state === 'string' && typeof t.overdue === 'boolean' &&
    (t.need_by == null || Number.isFinite(Date.parse(t.need_by))) && (t.cost == null || typeof t.cost === 'string'),
  )) throw new Error('tasks: unexpected answer')
  return o
}

export type Handoff = {
  id: string; what: string; detail: string; to: string
  /** Sent or received by the line (one of its sessions on both ends: sent). */
  dir: 'sent' | 'received'
  /** Who to whom, by name: "to X" from the seat, "from X" to the seat, "A → B" when a sub-line is an end. */
  route: string
  state: string; age: string; due: string | null; overdue: boolean; work: string | null
  /** What it cost, by its deliver letter; "not measured" with why for a task handed back; null while it is not. */
  cost: string | null
  /** For a letter the line sent: its receiver awake or asleep and its newest sign (the map); null when not read. */
  peer?: string | null
  /** What the delivery left unverified, in the receiver's own words. */
  unverified?: string
}

// States in which the receiver has handed the work back, so a cost could have been written.
const HANDED_BACK = new Set(['delivered', 'accepted', 'returned'])
export const COST_NOT_MEASURED = 'cost not measured: no deliver letter of its receiver names a cost'

const HOURS = /(?<![\w.])(\d+(?:\.\d+)?)\s*(?:h|hrs?|hours?|小时|小時)(?![a-z0-9_])/i
const MINUTES = /(?<![\w.])(\d+(?:\.\d+)?)\s*(?:m|mins?|minutes?|分钟|分鐘)(?![a-z0-9_])/i

/**
 * The time a cost names, in minutes: its first hours phrase plus its first minutes phrase ("1 h 20 min", "约 25 分钟",
 * "45 min, Owner 0"). Null when it names no time; a cost is its receiver's own words, so this is a reading of them.
 */
export function costMinutes(cost: string): number | null {
  const h = HOURS.exec(cost)
  const m = MINUTES.exec(cost)
  if (!h && !m) return null
  return Math.round((h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0))
}

// No-break spaces keep a number with its unit when the tile's line wraps.
const minutesText = (n: number) => n < 60 ? `${n}\u00a0min` : `${Math.floor(n / 60)}\u00a0h${n % 60 ? `\u00a0${n % 60}\u00a0min` : ''}`

/** The time the tasks' costs name, summed, and how many costs it leaves out because they name no time. */
export function costTotal(tasks: readonly Pick<Handoff, 'cost'>[]): { costed: number; summed: number; minutes: number; text: string } {
  const costs = tasks.flatMap(t => t.cost && t.cost !== COST_NOT_MEASURED && t.cost.startsWith('cost ') ? [t.cost.slice(5)] : [])
  const times = costs.map(costMinutes)
  const summed = times.filter(x => x != null).length
  const minutes = times.reduce<number>((a, x) => a + (x ?? 0), 0)
  const left = costs.length - summed
  const text = !costs.length ? 'total not measured: no task names a cost'
    : !summed ? `total not measured: none of the ${costs.length} costs names a time`
    : `time ${minutesText(minutes)} from ${summed} of ${costs.length}${left ? ` (${left} name no time, not summed)` : ''}`
  return { costed: costs.length, summed, minutes, text }
}

export type HandoffGroup = { id: string; title: string; tasks: Handoff[] }
export type HandedOut = { count: number | null; sent: number; received: number; reason: string | null; caveat: string | null; groups: HandoffGroup[] }
export const HANDOFF_WINDOW = 'Task letters the line\'s seat and its sub-lines (threads the seat started) sent or received in the platform\'s last 30 days; states are read from the platform. Age is time since sent.'
const sessionOf = (s: string) => s.replace(/^thread:/, '')

/**
 * The sub-lines of a seat: the members the workforce map says it started, directly or through another sub-line, each
 * with a thread. A side session is keyed by its thread id; a temporary seat (invited_by a seat id) by its seat id and
 * its thread, so the sides it opens and the letters it sends count for the line too.
 * LANE-FACE2-LIVE, 2026-12-05: the UI chief is a temporary seat 10-cockpit invited; counting sides only left its tasks out.
 */
export function sidesOf(map: AliveMap, seat: string): LineSession[] {
  const members = map.domains.flatMap(d => d.members ?? [])
  const subs = members.flatMap(m => {
    if (!m.seat || !m.invited_by) return []
    const thread = m.kind === 'side' ? sessionOf(m.seat) : m.thread ? sessionOf(m.thread) : ''
    return thread ? [{ m, thread, keys: m.kind === 'side' ? [thread] : [m.seat, thread] }] : []
  })
  const opener = new Map(subs.flatMap(s => s.keys.map(k => [k, s.m.invited_by ?? ''] as const)))
  const under = (key: string) => {
    let at = opener.get(key) ?? ''
    for (let i = 0; i < 8 && at; i++) {
      if (at === seat) return true
      at = opener.get(sessionOf(at)) ?? ''
    }
    return false
  }
  const seen = new Set<string>()
  return subs.filter(s => under(s.keys[0]) && !seen.has(s.thread) && !!seen.add(s.thread))
    .map(s => ({ session: s.thread, label: s.m.display_name || s.m.title || s.thread }))
}

/** The names the map gives threads: a seat's thread and a side session by their display names. */
export function namesOf(map: AliveMap): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of map.domains.flatMap(d => d.members ?? [])) {
    const t = m.thread ? sessionOf(m.thread) : m.kind === 'side' ? sessionOf(m.seat) : ''
    if (t) out[t] = m.display_name || m.title || m.seat
  }
  return out
}

/** A line's task letters: the seat's own (a failed read is the line's), and each sub-line's (a failed one is named),
 *  once each. The map not read leaves the seat's own, with why. */
export async function readLineTasks(seat: string, session: string, readTasks: (session: string) => Promise<TaskList>, readMap?: () => Promise<AliveMap>): Promise<TaskList> {
  let sides: LineSession[] = []
  let names: Record<string, string> = {}
  let sidesReason: string | undefined
  if (readMap) {
    try {
      const map = await readMap()
      sides = sidesOf(map, seat).filter(x => x.session !== sessionOf(session))
      names = namesOf(map)
    } catch (e) {
      sidesReason = `sub-lines not read: ${e instanceof Error ? e.message : String(e)}`
    }
  } else sidesReason = 'sub-lines not read'
  const [own, ...rest] = await Promise.allSettled([readTasks(sessionOf(session)), ...sides.map(x => readTasks(x.session))])
  if (own.status === 'rejected') throw own.reason
  const seen = new Set<string>()
  const tasks: HandedTask[] = []
  const unread: NonNullable<TaskList['unread']> = []
  for (const [i, r] of [own, ...rest].entries()) {
    if (r.status === 'rejected') { const x = sides[i - 1]; unread.push({ ...x, reason: r.reason instanceof Error ? r.reason.message : String(r.reason) }); continue }
    for (const t of r.value.tasks) if (!seen.has(t.task_id)) { seen.add(t.task_id); tasks.push(t) }
  }
  return { for: own.value.for, tasks, sides, names, ...(sidesReason ? { sidesReason } : {}), ...(unread.length ? { unread } : {}) }
}

/** request_work writes the Work id as a separate context entry. Free prose and titles are not Work keys. */
export const taskWork = (t: HandedTask) => t.spec.context?.map(c => /^work:\s*(\S+)\s*$/i.exec(c)?.[1]).find(Boolean) ?? null

export function handedOutOf(read: Read<TaskList> | undefined, session: string | null, items: LedgerEntry[], now: number, peer?: (to: string) => string | null): HandedOut {
  const missing = (reason: string): HandedOut => ({ count: null, sent: 0, received: 0, reason: `not read — ${reason}`, caveat: null, groups: [] })
  if (read && !read.ok) return missing(read.reason)
  if (!session) return missing('the line has no session in the roster')
  if (!read) return missing('tasks have not been read')
  if (sessionOf(read.data.for) !== sessionOf(session)) return missing('tasks were served for another session')
  const groups = new Map<string, HandoffGroup>()
  const own = sessionOf(session)
  const sides = new Map((read.data.sides ?? []).map(x => [x.session, x.label]))
  const inLine = (a: string) => sessionOf(a) === own || sides.has(sessionOf(a))
  const name = (a: string) => sides.get(sessionOf(a)) ?? read.data.names?.[sessionOf(a)] ?? shortActor(a)
  const tasks = read.data.tasks.filter(t => inLine(t.from) || inLine(t.to))
  let sent = 0
  for (const t of tasks) {
    const dir = inLine(t.from) ? 'sent' as const : 'received' as const
    if (dir === 'sent') sent++
    const route = sessionOf(t.from) === own && !inLine(t.to) ? `to ${name(t.to)}`
      : sessionOf(t.to) === own && !inLine(t.from) ? `from ${name(t.from)}`
        : `${name(t.from)} → ${name(t.to)}`
    const work = taskWork(t)
    const tied = items.filter(e => e.kind !== 'note' && work != null && e.work?.includes(work))
    const key = tied.map(e => e.id).join(',')
    const group = groups.get(key) ?? { id: key, title: tied.length ? tied.map(e => e.title).join(' · ') : 'not tied to an item', tasks: [] }
    group.tasks.push({ id: t.task_id, what: t.summary || t.spec.task, detail: t.spec.task, to: t.to, dir, route, state: t.state === 'queued' ? 'unread' : t.state === 'claimed' ? 'read' : t.state, age: agoText(t.at, now), due: t.need_by, overdue: t.overdue, work, cost: t.cost ? `cost ${t.cost}` : HANDED_BACK.has(t.state) ? COST_NOT_MEASURED : null, ...(peer && dir === 'sent' ? { peer: peer(t.to) } : {}), ...(t.unverified ? { unverified: t.unverified } : {}) })
    groups.set(key, group)
  }
  // Unmatched tasks stay visible after the item groups, including in a goal-scoped ledger.
  const unmatched = groups.get('')
  groups.delete('')
  const caveat = [read.data.sidesReason ?? (read.data.sides ? undefined : 'sub-lines not read'), ...(read.data.unread ?? []).map(x => `${x.label}: letters not read (${x.reason})`)].filter(Boolean).join(' · ') || null
  return { count: tasks.length, sent, received: tasks.length - sent, reason: null, caveat, groups: [...groups.values(), ...(unmatched ? [unmatched] : [])] }
}

/** The text face uses the same groups and fields as the drawing. */
export function handoffRows(v: HandedOut): Cell[][] {
  if (v.reason) return [[{ text: `— Handed out (${v.reason})`, span: 5 }]]
  return [
    [{ text: `— Handed out (${v.count ? `${v.count}: ${v.received} received, ${v.sent} sent · costs: ${costTotal(v.groups.flatMap(g => g.tasks)).text}` : 'none'})`, span: 5 }],
    ...(v.caveat ? [[{ text: v.caveat, span: 5 }]] : []),
    ...v.groups.flatMap(g => [
      [{ text: g.title, span: 5 }],
      ...g.tasks.flatMap(t => [[
        { text: t.what, sub: [t.id, t.work].filter(Boolean).join(' · '), title: t.detail },
        { text: t.state }, { text: t.route },
        { text: t.due ? `${t.overdue ? 'overdue · ' : ''}${t.due}` : '–', ...(t.overdue ? { tone: 'down' as const } : {}) },
        { text: [`age ${t.age}`, t.cost].filter(Boolean).join(' · '), ...(t.peer ? { sub: t.peer } : {}) },
      ] as Cell[]].concat(t.unverified ? [[{ text: `  not verified, in the deliverer's words: ${t.unverified}`, span: 5, tone: 'muted' as const }]] : [])),
    ]),
  ]
}
