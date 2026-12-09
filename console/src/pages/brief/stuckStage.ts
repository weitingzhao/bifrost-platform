import type { ReleaseWindowResponse } from '@/domains/delivery/api/deliveryTypes'
import { shortActor } from '../../lib/delivery/releaseWindowWords'
import type { Read, SessionManifest } from './briefCells'
import type { Reach } from './reachBlock'

/*
 * Where an open item's work is stuck, by the system's records alone: each commit the ledger ties to the item (its
 * evidence: repo@sha and where the lineage sees it) placed on ready / main / STG / PROD, and the item at its furthest-
 * behind commit, with how long that commit has waited. A release stage names who holds the release window. Basis:
 * owner_said 64343f32 (2026-12-04 PROD: the 10-cockpit G2 page did not move for 20 minutes while its fixes sat on
 * main awaiting a release, and why was only in a chat).
 */

export type Stage = 'ready' | 'main' | 'checkout' | 'stg'

/** One commit's evidence as the ledger serves it (api/internal/ledger stateOf). */
export type CommitEvidence = { kind: string; ref: string; at?: string; note?: string }

export type ItemStage = {
  stage: Stage
  /** How many of the item's commits are at this stage. */
  count: number
  /** The longest any of them has waited there, in seconds; null when no record says. */
  waitedSeconds: number | null
  /** What the release window says, for a release stage; null for ready. */
  window: string | null
  /** The line on the item: "on main, not on STG · 2 commits · 3h · window held by …". */
  text: string
  /** Waited more than a day. */
  late: boolean
}

export const STAGE_WORD: Record<Stage, string> = { ready: 'on ready, not on main', main: 'on main, not on STG', checkout: 'on main, not in the shared checkout', stg: 'on STG, not on PROD' }
const ORDER: Stage[] = ['ready', 'main', 'checkout', 'stg']

/** The ledger's notes for a commit no release carries (api/internal/ledger releasestep.go). A governance file of
 *  bifrost-trade-infra takes effect once on main: it reaches the shared checkouts, not STG or PROD. */
export const NOTE_NO_RELEASE = 'on main, no release step'
export const NOTE_STEP_NOT_READ = 'on main, release step not read'
/** How its note for a commit the item names and the lineage holds none of starts: not a commit waiting anywhere. */
export const NOTE_NAMED_NOT_FOUND = 'named, but the lineage holds no such commit'
const DAY = 86_400

const sameSha = (a: string, b: string) => a.length > 0 && b.length > 0 && (a.startsWith(b) || b.startsWith(a))

export function ago(seconds: number): string {
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}m`
  if (seconds < DAY) return `${Math.round(seconds / 3600)}h`
  return `${Math.round(seconds / DAY)}d`
}

/** The release window in a few words, or why it is not known. */
export function windowWords(read: Read<ReleaseWindowResponse> | undefined, now: number): string {
  if (!read) return 'release window not read'
  if (!read.ok) return `release window not read: ${read.reason}`
  const w = read.data.window
  if (!read.data.open || !w) return 'no release window held'
  const since = Date.parse(w.started_at)
  return `release window held by ${shortActor(w.who)}${w.what ? ` (${w.what})` : ''}${Number.isFinite(since) ? ` for ${ago((now - since) / 1000)}` : ''}`
}

type Placed = { stage: Stage; waited: number | null; hosts?: string[] } | { stage: 'unknown'; why: string } | { stage: 'reached' }

/** Where one commit no release carries is: in each host's shared checkout (the newest report per host, as the
 *  services-reach block counts them) when its HEAD is that commit or newer on main's list of commits PROD lacks. */
function inCheckouts(repo: string, sha: string, at: number | null, reach: Read<Reach> | undefined, sessions: Read<SessionManifest[]> | undefined, now: number): Placed {
  if (!sessions) return { stage: 'unknown', why: 'shared checkouts not read' }
  if (!sessions.ok) return { stage: 'unknown', why: `shared checkouts not read: ${sessions.reason}` }
  if (!reach?.ok) return { stage: 'unknown', why: reach ? `delivery not read: ${reach.reason}` : 'delivery not read' }
  const u = reach.data.unreleased[repo]
  if (!u?.ok || u.data.reason) return { stage: 'unknown', why: `${repo}'s commits on main not read${u && !u.ok ? `: ${u.reason}` : u?.ok ? `: ${u.data.reason}` : ''}` }
  const list = u.data.commits ?? []
  const i = list.findIndex(c => sameSha(c.commit, sha))
  if (i < 0) return { stage: 'unknown', why: `${sha.slice(0, 9)} not among ${repo}'s commits not on PROD${u.data.complete === false ? ' (list incomplete)' : ''}` }
  const newest = new Map<string, SessionManifest>()
  for (const m of sessions.data) {
    if (!m.checkouts?.[repo] || !m.checkouts_at) continue
    const host = m.host || '?'
    const had = newest.get(host)
    if (!had || (had.checkouts_at ?? '') < m.checkouts_at) newest.set(host, m)
  }
  if (newest.size === 0) return { stage: 'unknown', why: `no session has reported its checkout of ${repo}` }
  const behind: string[] = []
  let placed = 0
  for (const [host, m] of [...newest].sort()) {
    const head = m.checkouts![repo]
    if (sameSha(head, sha) || (u.data.main && sameSha(head, u.data.main))) { placed++; continue }
    const k = list.findIndex(c => sameSha(c.commit, head))
    if (k >= 0) { placed++; if (k > i) behind.push(host); continue }
    // PROD's commit lacks every commit on the list.
    if (u.data.prod && sameSha(head, u.data.prod.commit)) { placed++; behind.push(host) }
  }
  if (behind.length) return { stage: 'checkout', waited: list[i].waiting_seconds ?? (at == null ? null : Math.max(0, (now - at) / 1000)), hosts: behind }
  return placed === newest.size ? { stage: 'reached' } : { stage: 'unknown', why: `a shared checkout of ${repo} is at a commit not on main's list` }
}

/** Where one commit on main but not on PROD is: on STG when an STG deliverable runs it or a newer commit of main. */
function onMain(repo: string, sha: string, at: number | null, reach: Read<Reach> | undefined, now: number): Placed {
  const sinceCommit = at == null ? null : Math.max(0, (now - at) / 1000)
  if (!reach?.ok) return { stage: 'unknown', why: reach ? `delivery not read: ${reach.reason}` : 'delivery not read' }
  const u = reach.data.unreleased[repo]
  if (!u?.ok) return { stage: 'unknown', why: u ? `${repo} not read: ${u.reason}` : `${repo}: no environment runs it` }
  const list = u.data.commits ?? []
  const i = list.findIndex(c => sameSha(c.commit, sha))
  const waited = i >= 0 ? list[i].waiting_seconds : sinceCommit
  const stgShas = reach.data.released.running.filter(r => r.environment === 'stg' && !r.reason && r.commits?.[repo]).map(r => r.commits![repo])
  if (i < 0) {
    // A list cut short holds the newest commits PROD lacks: one not on it is older than all of them, so an STG that runs
    // a listed commit runs this one too. 2026-12-05 PROD: 98a181a25 read "not placed (list incomplete)".
    if (u.data.complete === false && stgShas.some(st => list.some(c => sameSha(c.commit, st)))) return { stage: 'stg', waited: sinceCommit }
    if (u.data.complete === false) return { stage: 'unknown', why: `${sha.slice(0, 9)} is older than the newest ${list.length}${u.data.count != null ? ` of the ${u.data.count}` : ''} commits ${repo}'s main has and PROD lacks: the list GET /api/v1/delivery/unreleased?repo=${repo} serves stops there, and no STG runs a commit on it` }
    return { stage: 'unknown', why: `${sha.slice(0, 9)} not among ${repo}'s commits not on PROD` }
  }
  const onStg = stgShas.some(s => { const k = list.findIndex(c => sameSha(c.commit, s)); return k >= 0 && k <= i })
  return { stage: onStg ? 'stg' : 'main', waited }
}

/** An item's stage from its commit evidence, or null when none of its commits waits (all live, or none). */
export function itemStage(evidence: readonly CommitEvidence[] | undefined, reach: Read<Reach> | undefined, win: Read<ReleaseWindowResponse> | undefined, now: number, sessions?: Read<SessionManifest[]>): ItemStage | { unknown: string } | null {
  const pending = (evidence ?? []).filter(e => e.kind === 'commit' && e.note !== 'on PROD' && !e.note?.startsWith('applied'))
  if (pending.length === 0) return null
  const placed: Placed[] = pending.map(e => {
    const [repo, sha = ''] = e.ref.split('@')
    const at = e.at ? Date.parse(e.at) : NaN
    const t = Number.isFinite(at) ? at : null
    if (e.note === 'not on main') return { stage: 'ready', waited: t == null ? null : Math.max(0, (now - t) / 1000) }
    if (e.note?.startsWith(NOTE_NAMED_NOT_FOUND)) return { stage: 'unknown', why: `${repo}@${sha.slice(0, 9)}: the lineage holds no such commit` }
    if (e.note === NOTE_NO_RELEASE) return inCheckouts(repo, sha, t, reach, sessions, now)
    if (e.note === NOTE_STEP_NOT_READ) return { stage: 'unknown', why: `${repo}@${sha.slice(0, 9)}: whether a release carries it was not read` }
    return onMain(repo, sha, t, reach, now)
  })
  const known = placed.filter((p): p is Extract<Placed, { waited: number | null }> => p.stage !== 'unknown' && p.stage !== 'reached')
  if (known.length === 0) {
    const why = placed.find((p): p is Extract<Placed, { why: string }> => p.stage === 'unknown')
    return why ? { unknown: why.why } : null
  }
  const stage = ORDER.find(s => known.some(p => p.stage === s))!
  const here = known.filter(p => p.stage === stage)
  const waits = here.map(p => p.waited).filter((w): w is number => w != null)
  const waitedSeconds = waits.length ? Math.max(...waits) : null
  const window = stage === 'ready' || stage === 'checkout' ? null : windowWords(win, now)
  const hosts = stage === 'checkout' ? [...new Set(here.flatMap(p => p.hosts ?? []))] : []
  const text = [STAGE_WORD[stage], `${here.length} commit${here.length === 1 ? '' : 's'}`, waitedSeconds != null ? `waiting ${ago(waitedSeconds)}` : null, hosts.length ? `behind on ${hosts.join(', ')}` : null, window].filter(Boolean).join(' · ')
  return { stage, count: here.length, waitedSeconds, window, text, late: waitedSeconds != null && waitedSeconds > DAY }
}

export type StuckSummary = { moved: number; ready: number; main: number; checkout: number; stg: number; idle: number; unknown: number; window: string; text: string }

/** The row on top: what moved in the last day, and what of the open work waits on a release, by stage. */
export function stuckSummary(items: readonly { changed_at?: string; since?: string; evidence?: readonly CommitEvidence[] }[], stages: readonly (ItemStage | { unknown: string } | null)[], win: Read<ReleaseWindowResponse> | undefined, now: number): StuckSummary {
  const dayAgo = now - DAY * 1000
  const moved = items.filter(e => {
    const t = [e.changed_at, e.since, ...(e.evidence ?? []).filter(x => x.kind === 'commit').map(x => x.at)].map(s => (s ? Date.parse(s) : NaN)).filter(Number.isFinite)
    return t.some(x => x >= dayAgo)
  }).length
  const count = (s: Stage) => stages.filter(x => x != null && 'stage' in x && x.stage === s).length
  const unknown = stages.filter(x => x != null && 'unknown' in x).length
  const ready = count('ready'), main = count('main'), checkout = count('checkout'), stg = count('stg')
  const idle = stages.filter(x => x == null).length
  const window = windowWords(win, now)
  const waiting = ready + main + checkout + stg
  const text = `Last 24h: ${moved} of ${items.length} moved · ${waiting} waiting on landing or release (${ready} on ready, ${main} on main not STG, ${checkout ? `${checkout} on main not in the shared checkout, ` : ''}${stg} on STG not PROD)${unknown ? ` · ${unknown} not placed` : ''} · ${idle} with nothing waiting to release · ${window}`
  return { moved, ready, main, checkout, stg, idle, unknown, window, text }
}
