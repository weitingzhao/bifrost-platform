import type { AliveMap } from './aliveBlocks'
import type { Read, SessionManifest } from './briefCells'
import { type HandedTask, taskWork } from './handedOut'
import type { LedgerEntry } from './lineBlocks'

/*
 * Who is on each open item and when it last moved, and what happened on the line in the last day (LANE-FACE2-LIVE).
 * Built only from records the platform keeps: the commits whose Work trailer names an item's key, with the session
 * that stamped them and when they reached main, STG and PROD (GET /api/v1/lineage); the task letters of the line and
 * its sub-lines with when each was read, delivered and judged (GET /api/v1/agentrt/tasks); each seat's and side
 * session's signs (GET /api/v1/catalog/workforce); and when each ledger item was last written. An item no record ties
 * to anyone says so and which record is missing; it never reads as moving.
 */

/** Two days of commits, so the last 24 hours are whole whatever the hour. The read is cached on the platform for up
 *  to five minutes: a commit can take that long to show; a task letter's read or delivery shows at the next refresh. */
export const LINEAGE_PATH = '/api/v1/lineage?days=2'
/** A sign of the item itself this recent reads as moving: someone is doing it. Agents commit, read and deliver in
 *  bursts; half an hour without one is the first point the page calls it not moving. */
export const MOVING_MINUTES = 30
export const RECENT_HOURS = 24
/** The page asks again this often while it is open and in front (a hidden tab does not ask). Each ask reads the
 *  ledger, which reads every commit's release step: 30 s with pages left open multiplied that load (事故 2026-12-05). */
export const LIVE_REFRESH_MS = 60_000

export type LineageCommit = {
  repo: string
  sha: string
  subject?: string
  at: string
  session?: string
  work?: string[]
  landed?: boolean
  reached?: { lane?: string; env: string; run?: string; at: string }[]
}
export type Lineage = { generated_at?: string; threads: { session: string; title?: string; repos?: { repo: string; commits?: LineageCommit[] }[] }[] }

/** The lineage out of the platform's answer; a malformed one is unread data, never an empty one. */
export function lineageOf(body: unknown): Lineage {
  const o = body as Lineage | null
  if (!o || !Array.isArray(o.threads) || !o.threads.every(t => t && typeof t.session === 'string' && (t.repos == null || Array.isArray(t.repos)))) throw new Error('lineage: unexpected answer')
  return o
}

export type ActivityState = 'moving' | 'awake' | 'asleep' | 'none'
/** One line under an item: who is on it, whether they are awake, its newest sign and how long ago. */
export type ItemActivity = { state: ActivityState; who: string | null; what: string; ago: string | null; at: string | null; title: string }

export type RecentKind = 'commit' | 'main' | 'stg' | 'prod' | 'sent' | 'read' | 'delivered' | 'verdict' | 'ledger'
/** One thing that happened, in words the system puts together from the record; a release of several commits is one
 *  row, its commits in `more`. */
export type RecentRow = { at: string; ago: string; who: string; item: string; text: string; kind: RecentKind; more?: string[]; unverified?: string }

/** Where an in-progress item stands right now, by the records alone: someone doing it, waiting on something the
 *  records name (a release, another line's delivery, an acceptance, the Owner or what the ledger says it waits on),
 *  or not moving. */
export type FlowKind = 'doing' | 'waiting' | 'idle'
export type ItemFlow = { kind: FlowKind; what: string; ago: string | null; title: string }
export const FLOW_WORD: Record<FlowKind, string> = { doing: 'doing', waiting: 'waiting', idle: 'not moving' }

export type LiveRead = { lineage?: Read<Lineage>; workforce?: Read<AliveMap>; /** The sessions' manifests: a harness's own session id (a Codex thread) to the thread the map names. */ sessions?: Read<SessionManifest[]> }

type Sign = { at: string; who: string | null; what: string }

const bare = (s: string) => s.replace(/^thread:/, '')
const ms = (at: string) => Date.parse(at)

function ago(at: string, now: number): string {
  const s = Math.max(0, Math.round((now - ms(at)) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Every commit of the read, once each, by the Work keys it names. */
export function commitsByWork(lineage: Lineage): Map<string, LineageCommit[]> {
  const out = new Map<string, LineageCommit[]>()
  const seen = new Set<string>()
  for (const t of lineage.threads) for (const r of t.repos ?? []) for (const c of r.commits ?? []) {
    const id = `${c.repo}@${c.sha}`
    if (seen.has(id) || !Number.isFinite(ms(c.at))) continue
    seen.add(id)
    for (const w of c.work ?? []) out.set(w, [...(out.get(w) ?? []), { ...c, session: c.session ?? t.session }])
  }
  return out
}

/** Each thread's name and whether it is awake, as the map has them (a seat's thread and a side session alike). */
export type People = Map<string, { name: string; awake: string | null; last: string | null }>
export function peopleOf(map: AliveMap | undefined, sessions?: readonly SessionManifest[]): People {
  const out: People = new Map()
  for (const m of map?.domains.flatMap(d => d.members ?? []) ?? []) {
    const t = m.thread ? bare(m.thread) : m.kind === 'side' ? bare(m.seat) : ''
    if (!t || out.has(t)) continue
    const a = m.awake ?? {}
    const last = [a.last_beat, a.last_read, a.last_commit].filter((x): x is string => !!x).sort((x, y) => ms(y) - ms(x))[0] ?? null
    const person = { name: m.kind === 'side' ? (m.display_name || m.title || bare(m.seat)) : m.seat, awake: a.value ?? null, last }
    out.set(t, person)
    // A commit's session may be the harness's own (another vendor's thread id), which the map lists under sessions.
    for (const h of (m as { sessions?: { thread?: string }[] }).sessions ?? []) if (h.thread && !out.has(bare(h.thread))) out.set(bare(h.thread), person)
  }
  // A session the map does not list may report the thread it runs in (its manifest's thread or sidebar id).
  for (const s of sessions ?? []) {
    if (out.has(bare(s.session))) continue
    const known = [s.thread, s.sidebar].map(x => (x ? out.get(bare(x)) : undefined)).find(Boolean)
    if (known) out.set(bare(s.session), known)
  }
  return out
}

/** A session no record names: "unnamed" and its first eight characters, never the bare id (task m_01M947C1CQ, round 3). */
export const unnamed = (session: string) => `unnamed ${bare(session).replace(/^local_/, '').slice(0, 8)}`

const nameOf = (people: People, session: string | undefined | null) => (session ? people.get(bare(session))?.name ?? unnamed(session) : null)

/** A letter address as the who column says it: a thread by its person's name (else unnamed and a short id), a roster
 *  address by its seat id. */
export function addressName(people: People, address: string): string {
  return address.startsWith('roster:') ? address.slice('roster:'.length) : nameOf(people, address)!
}

/** The task letters an item's Work keys name (request_work's work: context entry). */
export const tasksOfItem = (e: LedgerEntry, tasks: readonly HandedTask[]) => tasks.filter(t => { const w = taskWork(t); return w != null && (e.work ?? []).includes(w) })

/** The signs of one item, newest first, each with whose it is: its commits, and the reads and deliveries of its tasks. */
function signsOf(e: LedgerEntry, commits: Map<string, LineageCommit[]>, tasks: readonly HandedTask[], people: People): Sign[] {
  const signs: Sign[] = []
  for (const k of e.work ?? []) for (const c of commits.get(k) ?? []) {
    signs.push({ at: c.at, who: nameOf(people, c.session), what: `commit ${c.landed ? 'on main' : 'not on main'}${c.subject ? `: ${clip(c.subject, 70)}` : ''}` })
  }
  for (const t of tasksOfItem(e, tasks)) {
    if (t.read_at) signs.push({ at: t.read_at, who: nameOf(people, t.to), what: `read its task letter${t.state === 'claimed' ? '' : ` (${t.state})`}` })
    if (t.delivered_at) signs.push({ at: t.delivered_at, who: nameOf(people, t.to), what: `delivered: ${clip(t.summary, 70)}` })
  }
  return signs.filter(s => Number.isFinite(ms(s.at))).sort((a, b) => ms(b.at) - ms(a.at))
}

/**
 * The item's activity. Who: the newest commit's session, else the receiver of its newest open task letter. Moving: a
 * sign of the item itself within MOVING_MINUTES. Otherwise the doer's own state from the map (awake, asleep). No commit
 * and no task letter: not measured, with what is missing; an unread task letter says it is unread.
 */
export function activityOf(e: LedgerEntry, live: LiveRead, tasks: readonly HandedTask[], now: number): ItemActivity {
  const keys = e.work ?? []
  const missing = (what: string): ItemActivity => ({ state: 'none', who: null, what, ago: null, at: null, title: what })
  if (!keys.length) return missing('not measured: the item names no Work key, so no commit or task letter can be tied to it')
  if (!live.lineage) return missing('not measured: the commits were not read')
  if (!live.lineage.ok) return missing(`not measured: commits not read (${live.lineage.reason})`)
  const people = peopleOf(live.workforce?.ok ? live.workforce.data : undefined, live.sessions?.ok ? live.sessions.data : undefined)
  const signs = signsOf(e, commitsByWork(live.lineage.data), tasks, people)
  const open = tasksOfItem(e, tasks).filter(t => t.state === 'queued' || t.state === 'claimed').sort((a, b) => ms(b.at) - ms(a.at))
  const newest = signs[0]
  const who = newest?.who ?? nameOf(people, open[0]?.to)
  if (!newest && !open.length) return missing(`not measured: no commit in the last two days and no task letter names ${keys.join(', ')}`)
  if (!newest) {
    const t = open[0]
    return { state: 'none', who, what: `task letter unread, sent ${ago(t.at, now)} ago`, ago: null, at: null, title: `${t.task_id}: ${t.summary}` }
  }
  const minutes = (now - ms(newest.at)) / 60_000
  const title = `${newest.what} · ${new Date(newest.at).toISOString()}`
  if (minutes <= MOVING_MINUTES) return { state: 'moving', who, what: newest.what, ago: ago(newest.at, now), at: newest.at, title }
  const session = [...people].find(([, p]) => p.name === who)?.[1]
  const state: ActivityState = !live.workforce?.ok || !session ? 'none' : session.awake === 'awake' ? 'awake' : session.awake === 'asleep' ? 'asleep' : 'none'
  const why = state === 'none' ? (live.workforce?.ok ? ' · awake not measured: the map does not name this session' : ` · awake not measured: ${live.workforce ? live.workforce.ok ? '' : live.workforce.reason : 'the map was not read'}`) : ''
  return { state, who, what: `${newest.what}${why}`, ago: ago(newest.at, now), at: newest.at, title }
}

/**
 * The item's flow. Doing: its activity is moving. Waiting, first match: what the ledger says it waits on (a boundary
 * item; the Owner's cards are in Needs you), a delivery not yet judged, a task letter another session has not
 * delivered, its commits waiting on a release (`release`, from the delivery reads). Otherwise not moving, for as long
 * as its newest sign is old; an item no record ties to a session says that the match is missing, not that nobody is
 * on it.
 */
export function flowOf(e: LedgerEntry, act: ItemActivity | null, release: { text: string; waitedSeconds: number | null } | null, tasks: readonly HandedTask[], self: string | null, live: LiveRead, now: number): ItemFlow {
  if (act?.state === 'moving') return { kind: 'doing', what: [act.who, act.what].filter(Boolean).join(' · '), ago: act.ago, title: act.title }
  const people = peopleOf(live.workforce?.ok ? live.workforce.data : undefined, live.sessions?.ok ? live.sessions.data : undefined)
  const since = (at: string | null | undefined) => (at && Number.isFinite(ms(at)) ? ago(at, now) : null)
  if (e.status === 'boundary') {
    const what = e.wait?.what ?? e.waiting_on ?? null
    return { kind: 'waiting', what: what ? `waits on ${clip(what, 90)}` : 'waits; on what is not written in the ledger', ago: since(e.wait?.since ?? e.since), title: what ?? 'the ledger marks it waiting and names nothing' }
  }
  const mine = tasksOfItem(e, tasks)
  const judged = mine.filter(t => t.delivered_at && !t.verdict).sort((a, b) => ms(b.delivered_at!) - ms(a.delivered_at!))[0]
  if (judged) return { kind: 'waiting', what: `waits on acceptance: ${nameOf(people, judged.to)} delivered, ${nameOf(people, judged.from)} has not judged`, ago: since(judged.delivered_at), title: `${judged.task_id}: ${judged.summary}` }
  const out = mine.filter(t => (t.state === 'queued' || t.state === 'claimed') && (self == null || bare(t.to) !== bare(self))).sort((a, b) => ms(b.at) - ms(a.at))[0]
  if (out) return { kind: 'waiting', what: `waits on ${nameOf(people, out.to)} to deliver (${out.state === 'queued' ? 'unread' : 'read'})`, ago: since(out.at), title: `${out.task_id}: ${out.summary}` }
  // The stage text already says how long it has waited; ago is not said twice.
  if (release) return { kind: 'waiting', what: `waits on release: ${release.text}`, ago: null, title: release.text }
  // ago carries how long; what says only whose the last sign was, so the row does not say the time twice.
  if (act?.at) return { kind: 'idle', what: act.who ? `last sign: ${act.who}` : 'no sign since', ago: act.ago, title: act.title }
  return { kind: 'idle', what: act?.what.replace(/^not measured: /, '') ?? 'no record of this item read', ago: null, title: 'No commit, task letter or delivery ties a session to this item: a missing match, not proof that nobody is on it.' }
}

/** A receiver's own state for a task letter it was handed: awake or asleep and its newest sign, from the map. */
export function peerOf(to: string, live: LiveRead, now: number): string | null {
  if (!live.workforce?.ok) return null
  const p = peopleOf(live.workforce.data, live.sessions?.ok ? live.sessions.data : undefined).get(bare(to))
  if (!p) return 'state not measured: the map does not name this session'
  return `${p.name} ${p.awake ?? 'unknown'}${p.last ? ` · last sign ${ago(p.last, now)} ago` : ''}`
}

/**
 * The last RECENT_HOURS on the line, newest first: commits whose Work key names one of its items and when they reached
 * STG and PROD; its task letters sent, read, delivered and judged; ledger items written. Each line is said by the
 * system from the record; summaries and titles are their writers' words.
 */
export function recentOf(items: readonly LedgerEntry[], live: LiveRead, tasks: readonly HandedTask[], line: string, now: number, limit = 40): { rows: RecentRow[]; reason: string | null } {
  const since = now - RECENT_HOURS * 3_600_000
  const rows: RecentRow[] = []
  const add = (at: string | null | undefined, who: string | null, item: string, text: string, kind: RecentKind, more?: string[], unverified?: string) => {
    if (at && ms(at) >= since && ms(at) <= now + 60_000) rows.push({ at, ago: ago(at, now), who: who ?? '–', item, text, kind, ...(more ? { more } : {}), ...(unverified ? { unverified } : {}) })
  }
  const people = peopleOf(live.workforce?.ok ? live.workforce.data : undefined, live.sessions?.ok ? live.sessions.data : undefined)
  const titleOf = new Map<string, string>()
  for (const e of items) for (const k of e.work ?? []) if (!titleOf.has(k)) titleOf.set(k, e.title)
  const reasons: string[] = []
  if (live.lineage?.ok) {
    const byWork = commitsByWork(live.lineage.data)
    const seen = new Set<string>()
    // A release run carries several commits: one row per run and environment.
    const runs = new Map<string, { env: string; at: string; who: string; subjects: string[]; items: Set<string> }>()
    for (const [k, title] of titleOf) for (const c of byWork.get(k) ?? []) {
      if (seen.has(c.sha)) continue
      seen.add(c.sha)
      const subj = c.subject ? clip(c.subject, 90) : c.sha.slice(0, 9)
      add(c.at, nameOf(people, c.session), title, `${c.landed ? 'commit on main' : 'commit, not on main yet'}: ${subj} (${c.repo.replace(/^bifrost-/, '')})`, c.landed ? 'main' : 'commit')
      for (const r of c.reached ?? []) if (r.env === 'stg' || r.env === 'prod') {
        const key = `${r.env}|${r.run ?? r.at.slice(0, 16)}`
        const run = runs.get(key)
        if (run) { run.subjects.push(subj); run.items.add(title); if (ms(r.at) > ms(run.at)) run.at = r.at }
        else runs.set(key, { env: r.env, at: r.at, who: r.run ? r.run.replace(/-\d+$/, '') : 'release', subjects: [subj], items: new Set([title]) })
      }
    }
    for (const r of runs.values()) {
      const n = r.subjects.length
      const item = r.items.size === 1 ? [...r.items][0] : `${r.items.size} items`
      add(r.at, r.who, item, n === 1 ? `reached ${r.env.toUpperCase()}: ${r.subjects[0]}` : `${n} commits reached ${r.env.toUpperCase()}: ${r.subjects[0]} and ${n - 1} more`, r.env as RecentKind, n > 1 ? r.subjects : undefined)
    }
  } else reasons.push(live.lineage ? `commits not read (${live.lineage.reason})` : 'commits not read')
  const tied = (t: HandedTask) => { const w = taskWork(t); return (w && titleOf.get(w)) || 'not tied to an item' }
  for (const t of tasks) {
    const what = clip(t.summary || t.spec.task, 90)
    add(t.at, nameOf(people, t.from), tied(t), `task sent to ${nameOf(people, t.to)}: ${what}`, 'sent')
    add(t.read_at, nameOf(people, t.to), tied(t), `task read: ${what}`, 'read')
    add(t.delivered_at, nameOf(people, t.to), tied(t), `delivered: ${what}`, 'delivered', undefined, t.unverified || undefined)
    if (t.verdict && t.verdict_at) add(t.verdict_at, nameOf(people, t.from), tied(t), `${t.verdict}: ${what}`, 'verdict')
  }
  for (const e of items) add(e.changed_at ?? e.since, line, e.title, `ledger item ${e.id.slice(e.id.lastIndexOf('/') + 1)} written${e.version ? ` (v${e.version})` : ''}`, 'ledger')
  rows.sort((a, b) => ms(b.at) - ms(a.at))
  return { rows: rows.slice(0, limit), reason: reasons.length ? reasons.join(' · ') : null }
}
