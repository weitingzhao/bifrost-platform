import { noReplyOf } from './noReply'
import { type LedgerStructure, waitsOf } from './waitGraph'
import { idleView, IDLE_KINDS, IDLE_LABEL, threadLead } from './teamIdle'
import { heldGroups } from './notMoving'
import type { TeamIdleRead } from './teamIdle'
import type { LettersRead } from './noReply'
import { type HandedTask, type TaskList, HANDOFF_WINDOW, costsNamed, handedOutOf, handoffRows, namesOf } from './handedOut'
import { type BriefNote, NOTE_CAVEAT, noteByline } from './briefNotes'
import { type Block, type BriefSources, type Cell, type Read, type SessionManifest, muted } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { interfaceLine } from './capabilityBlocks'
import { blockModule, noReadings } from './blockModule'
import type { ReleaseWindowResponse } from '@/domains/delivery/api/deliveryTypes'
import type { Reach } from './reachBlock'
import { type CommitEvidence, itemStage, stuckSummary } from './stuckStage'
import { type FlowKind, type LiveRead, FLOW_WORD, LIVE_REFRESH_MS, addressName, peopleOf, RECENT_HOURS, activityOf, flowWords, peerOf, recentOf, tasksOfItem } from './liveActivity'
import { type LineDebt, debtView } from './lineDebt'
import { type PlanStages, clockText, itemReach, rhythmOf, stagesOf } from './deliveryStages'
import { type LedgerCandidate, type LedgerRound, type LedgerRoundStay, type PlanRounds, type RoundCondition, fromRoundOf, goalOfRound, roundScopeOf, roundsOf } from './planRounds'
import { type OwnerAsksRead, type OwnerRequest, askerSession, awaitsDecision, ownerAsksOf } from './ownerBlocks'
import { PLAN_SECTIONS, type LedgerDay, type PlanBar, type PlanDeps, type PlanGoal, type PlanGoalRow, type PlanMeasure, type PlanSectionId, type PlanAsk, type PlanItem, type PlanCondition, type MovingFacts, type Rollup, type RoundDelivery, type LeftItem, barOf, daysOf, daysText } from './planView'
import { defineBlocks } from './blockRegistry'
import { planCards } from './planCards'
import { CT_DAY, clip } from './briefKit'

/** The registered blocks this module draws (console/ui-blocks.json). */
export const LINE_PLAN_BLOCKS = defineBlocks('line-plan')

/*
 * One line's blocks (line=<seat id>). line-plan: the line's progress page, in the sections of the progress-page
 * standard (v1, 2026-12-04): Goal, the four numbers and one bar, Needs you, In progress, Not started, Done, Handed out, Debt,
 * Decisions, What changed. Each item's state is the platform's, computed from the commits whose Work trailer names it
 * and the audit's conclusions, said in five words; titles, texts and decisions are the line's own words, marked so.
 */

/** The delivery reads line-plan places open work with (services-reach's, and the release window). */
export type ReleaseRead = {
  reach?: Read<Reach>
  window?: Read<ReleaseWindowResponse>
  /** The line's newest note (put_brief_note with line): its own words on where it stands, shown on top. */
  note?: BriefNote | { missing: string }
  /** The sessions' manifests: their shared checkouts place a commit no release carries. */
  sessions?: Read<SessionManifest[]>
  /** The line's tech debt from the register. */
  debt?: Read<LineDebt>
  teamIdle?: Read<TeamIdleRead>
  unanswered?: Read<LettersRead>
  /** The all-lines ledger: its wait graph (structure). */
  lines?: Read<{ structure?: LedgerStructure }>
} & LiveRead

/** An item's stage as one line on its row, or nothing when none of its commits waits. */
const stageLine = (s: ReturnType<typeof itemStage>): PlanItem['stage'] =>
  s == null ? null : 'unknown' in s ? { text: 'not placed', late: false, title: `not placed: ${s.unknown}` } : { text: s.text, late: s.late }

export type LedgerEntry = {
  id: string
  /** The ledger could not read this item's state yet (right after a release): neither done nor open (items-v3). */
  unread?: boolean
  kind?: string
  title: string
  text?: string
  work?: string[]
  /** Commits the line listed by hand (repo@sha), measured like a Work key's. */
  commits?: string[]
  /** The line this item was handed to, and when. */
  handed_to?: { line: string; at?: string }
  /** The standards (S ids) the item says it moves. */
  standards?: string[]
  /** What the ledger says measures the item's landing: a standard's reading, its commits (Work key), its own word
   *  (measure), or nothing. */
  measured_by?: 'reading' | 'commits' | 'items' | 'self' | 'none'
  measure?: string
  /** Replaced or abandoned commits, excluded from progress but kept in evidence. */
  superseded?: string[]
  /** Items of other lines that deliver this one: its state and progress are theirs (measured_by items). */
  delivered_by?: string[]
  /** The goal the item sits under (<line>/G<n>). */
  parent?: string
  since?: string
  /** When the item's newest version was written (since is the first write). */
  changed_at?: string
  version?: number
  status?: string
  status_reason?: string
  until?: string
  waiting_on?: string
  /** The card or question the item waits on (approval:<n> or question:<n>); the ledger reads it waiting while that
   *  is open on the platform, and no longer once it is decided or expires. */
  request?: string
  /** on: the seats (or another line's items, <line>/I<n>) the wait names, as ids; the who order groups by it. */
  wait?: { what?: string; since?: string; escalate_to?: string; max_minutes?: number; on?: string[] }
  progress?: { done: number; total: number; unit: string } | null
  /** The commits, audits and cards that say the state (commit: repo@sha, note = where the lineage sees it). */
  evidence?: CommitEvidence[]
  /** The round of the line it is in now (<line>/R<n>), and every stay of it in a round, oldest first. */
  round?: string
  rounds?: LedgerRoundStay[]
  /** When the audit accepted the item (its delivery verdict, evidence kind audit); null: not yet; absent: not served. */
  accepted_at?: string | null
  shipped_at?: string
  /** Who wrote the wait as it stands and when (the oldest version that keeps it); absent on an older ledger. */
  wait_said?: { by?: string; at?: string }
  /** Delivered from its commits alone (all live, the items delivering it delivered, no more to come); why: what is
   *  missing when not. The plan page counts and ticks by this, never by status, stage or readings (I37). */
  delivery?: LedgerDelivery
  /** What is checked once it is delivered, apart from delivery: the audit page reads this, and every "verifying" or
   *  "overdue" on the plan page (5-approvals/I31: a short reading no longer holds the item's status). */
  verification?: LedgerVerification
  /** Where an open item stands at the time of the read, what holds it and why it wants someone today; absent while its
   *  state is unread, and on a done one. */
  flow?: LedgerFlow
}

/** who: whose the newest sign was, or the line or session waited on; at: the newest sign's time, or when the wait began;
 *  held: what keeps it from moving; push: why it wants someone today, push_at its until or its stuck commit's time. */
export type LedgerFlow = { kind: 'doing' | 'waiting' | 'idle' | 'not_started'; what: string; who?: string; at?: string; held?: 'line' | 'nobody' | 'unmeasured'; push?: 'cycle' | 'unowned' | 'idle' | 'past' | 'due' | 'stuck'; push_at?: string }

export type LedgerDelivery = { delivered: boolean; delivered_at?: string; why?: string }
export type LedgerVerification = { state: 'none' | 'waiting_delivery' | 'verifying' | 'overdue' | 'met' | 'accepted' | 'short' | string; verify_due?: string; short_of?: string[] }

export type LedgerStandard = { id: string; title: string; parent?: string; expected_by?: string; deferred_to?: string; verify_after?: string; reading?: { source?: string; name?: string; labels?: Record<string, string>; better?: string; value?: number | null; target?: number; unit?: string; status?: string; reason?: string } }

/** One row of a line's scorecard as the ledger serves it: a standard's score against its target, from a reading, the
 *  audit or the line's own word, and whether it is met (null: no score to judge). */
export type LedgerScoreRow = { id: string; title: string; score: number | null; /** The reading's value before this one, and when. */ previous?: { value: number; at?: string | null } | null; source: string; target?: number | null; better?: string; unit?: string; at?: string | null; met?: boolean | null }

/** GET /api/v1/agentrt/ledger/lines/{line}: one line's goal, standards, items, done items and decisions. */
export type LedgerLine = {
  id: string
  goal?: string
  /** The line's goals; items and standards name theirs in parent. */
  goals?: { id: string; title: string; text?: string; rollup?: Rollup; /** Computed by the ledger: every round serving it is past and nothing under it is open. */ closed?: boolean; /** Put away by its line (the reason), "" or absent when not. */ archived?: string }[]
  standards?: LedgerStandard[]
  items?: LedgerEntry[]
  /** recent: the newest five done items; all: every one (asked with ?done=all), shaped as the open items. */
  done?: { count?: number; recent?: LedgerEntry[]; all?: LedgerEntry[] }
  decided?: LedgerEntry[]
  rollup?: Rollup
  /** Other lines' items handed to this line. */
  handed_in?: { id: string; title: string; from_line?: string }[]
  /** This line's items handed to other lines (handed_to). */
  handed_out?: LedgerEntry[]
  /** How many days back the lineage looks for commits naming a Work key. */
  window_days?: number
  /** Each day's moves, oldest first, when the read asked ?days=N. */
  daily?: LedgerDay[]
  /** The line's rounds in id order and its candidates (open items in no round, under a goal a round lists); absent
   *  for a line that writes no round. */
  rounds?: LedgerRound[]
  candidates?: LedgerCandidate[]
  /** The line's Backlog: its open items in no round, not delivered, not dropped (5-approvals/I41); absent: not served. */
  backlog?: { count?: number; ids?: string[] }
  /** The line's scorecard: one row per standard, apart from its rounds (5-approvals/I41); absent: not served. */
  scorecard?: LedgerScoreRow[]
  /** The line's shipped items waiting on a reading, by verify_due (no due last); absent: the ledger does not serve it yet. */
  verifying?: { id: string; title: string; round?: string; shipped_at?: string | null; verify_due?: string | null; reason: string }[]
  /** The line's verifications (kind verification), written while planning, each with its check as the ledger computes it. */
  verifications?: { id: string; title: string; text?: string; verifies?: string[]; how?: string; after?: string; owner?: string; implicit?: boolean; check?: { state: string; verifier: string; delivered_at?: string; due?: string; short_of?: string[]; waiting_on_delivery?: string[] } }[]
  computed_at?: string
}

/** The days of moves a plan block asks for: the ledger answers daily[] for them, oldest first, ending today. */
export const PLAN_DAYS = 7
/** A goal named in the address (G2) as the ledger names it (<line>/G2). */
export const goalIdOf = (line: string, goal: string) => (goal.includes('/') ? goal : `${line}/${goal}`)
/** The line's ledger read; with a goal, ?parent= cuts it to that goal and what sits under it, with the goal's rollup
 *  (a platform without the parameter answers the whole line, and the block cuts it itself). */
/** done=all: every done item, so stages, rounds and the done list count all of them, not the newest five. */
export const ledgerPath = (line: string) => `/api/v1/agentrt/ledger/lines/${encodeURIComponent(line)}?days=${PLAN_DAYS}&done=all`

/** The line out of the platform's answer. When it carries done.all, that list is the line's done items and their count;
 *  a platform or engine that does not pass done=all leaves the newest five and the page says how many it counted. */
export function ledgerOf(body: unknown): LedgerLine {
  const o = body as LedgerLine | null
  if (o == null || typeof o !== 'object' || typeof o.id !== 'string') throw new Error('ledger: unexpected answer')
  const all = o.done?.all
  return Array.isArray(all) ? { ...o, done: { ...o.done, recent: all, count: all.length } } : o
}


/** How long ago, said short: minutes, hours, then days. */
export function agoText(at: string, now: number): string {
  const m = Math.max(0, Math.floor((now - new Date(at).getTime()) / 60_000))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`
}

/** What a waiting item waits on, as the line wrote it (the ledger's waiting_on, else its wait). */
/** When an item's wait or due date runs out (ISO): the ledger's until, else its wait's since plus max_minutes; null when
 *  the ledger writes neither (the page says not measured, never guesses one from the words). */
export function untilOf(e: Pick<LedgerEntry, 'until' | 'wait'>): string | null {
  if (e.until) return e.until
  const since = e.wait?.since ? Date.parse(e.wait.since) : NaN
  return Number.isFinite(since) && e.wait?.max_minutes ? new Date(since + e.wait.max_minutes * 60_000).toISOString() : null
}
const waitWhat = (e: LedgerEntry) => e.waiting_on ?? e.wait?.what
/** Past its date by a date the ledger reads: its wait ran out ("waited on … past …"), its until passed, or its
 *  verify_due passed with the reading short (verification overdue, on a delivered item too). The ledger's warn says
 *  more than that (the audit concluded 部分, an item it is delivered by): those have no date to be past (CoS task
 *  m_01M95J0PNG, PROD 12-06). */
export function pastDue(e: LedgerEntry, now: number): boolean {
  if (e.verification?.state === 'overdue') return true
  if (e.status === 'ok') return false
  if (/^waited on .+ past /.test(e.status_reason ?? '')) return true
  const u = untilOf(e)
  return u != null && Date.parse(u) < now
}
/** The audit's conclusion short of reached (部分: partly, 没达到: not met), with its conclusion's ref (evidence kind
 *  audit): the ledger reads such an item warn or fail whatever its commits say. */
export function auditShortOf(e: LedgerEntry): { verdict: 'partly' | 'not met'; ref: string | null } | null {
  const m = /the audit concluded (部分|没达到)/.exec(e.status_reason ?? '')
  if (!m) return null
  return { verdict: m[1] === '部分' ? 'partly' : 'not met', ref: (e.evidence ?? []).find(x => x.kind === 'audit')?.ref ?? null }
}
/** The card or question an item names in its request field. */
export const requestOf = (e: LedgerEntry): { kind: 'approval' | 'question'; number: number } | null => {
  const m = /^(approval|question):(\d+)$/.exec(e.request ?? '')
  return m ? { kind: m[1] as 'approval' | 'question', number: Number(m[2]) } : null
}
/** Whether an item waits on the Owner. With a request, the ledger decides: it waits while that card or question is
 *  open (status boundary), as Needs you counts it. Without one, the line's words: they name the Owner or a card. */
export const waitsOnOwner = (e: LedgerEntry) =>
  requestOf(e) ? e.status === 'boundary' : /\bowner\b|card #?\d+/i.test(waitWhat(e) ?? '')


/** The platform's cards, newest 500 in summary (GET /api/v1/approvals?status=all&view=summary&limit=500). */
const CARDS_LIMIT = 500
export const CARDS_PATH = `/api/v1/approvals?status=all&view=summary&limit=${CARDS_LIMIT}`

/** The card an item says it waits on, as the platform has it: pending (on the Owner now), decided, expired, not
 *  found, or not read; whether the line's own session asked it. Nothing when the item names no card number. */
export type CardState = { number: number; text: string; pending: boolean } | { number: null; text: string; pending: false }

export function cardStateOf(e: LedgerEntry, cards: Read<OwnerRequest[]> | undefined, seatSession: string | null, now: number): CardState | null {
  const what = waitWhat(e) ?? ''
  const req = requestOf(e)
  if (req?.kind === 'question') return null
  const n = req ? String(req.number) : /card #?(\d+)/i.exec(what)?.[1]
  if (!n) return waitsOnOwner(e) ? { number: null, text: 'no card number written', pending: false } : null
  const number = Number(n)
  if (!cards) return { number, text: `card #${number}: not read`, pending: false }
  if (!cards.ok) return { number, text: `card #${number}: not read (${cards.reason})`, pending: false }
  const c = cards.data.find(x => x.number === number)
  if (!c) return { number, text: `card #${number}: not among the platform's newest ${CARDS_LIMIT} cards`, pending: false }
  const expired = c.status === 'expired' || (c.status === 'pending' && Date.parse(c.expires_at) <= now)
  const withdrawn = c.status === 'rejected' && (c as { decided_by?: string }).decided_by != null && (c as { decided_by?: string }).decided_by !== 'owner'
  const word = expired ? 'expired' : withdrawn ? 'withdrawn by its requester' : c.status
  const other = seatSession && askerSession(c) !== seatSession ? ' · asked by another session' : ''
  return { number, text: `card #${number}: ${word}${other}`, pending: c.status === 'pending' && !expired }
}

/** The state in the five words, and why beside it when the word alone would mislead. */
/** Whether something says how the item lands in commits: its Work key, commits listed by hand, or other lines' items
 *  that deliver it. 2026-12-05 STG sample line (5-approvals): items with only listed commits, all on PROD, read
 *  "not started · no Work key". */
/**
 * What a candidate (no round holds it) already has: its own commits, the commits of the items that deliver it (the
 * ledger's evidence on them counts them), its tasks delivered back. Null: nothing yet, as far as was read.
 */
export function aheadText(e: LedgerEntry, tasks: readonly HandedTask[], tasksRead: boolean): string | null {
  const gone = new Set(e.superseded ?? [])
  const own = (e.evidence ?? []).filter(x => x.kind === 'commit' && !gone.has(x.ref)).length
  const viaItems = (e.evidence ?? []).filter(x => x.kind === 'item' && Number(/\b(\d+) commits?\b/.exec(x.note ?? '')?.[1] ?? 0) > 0).map(x => x.ref)
  const delivered = tasksRead ? tasksOfItem(e, tasks).filter(t => t.state === 'delivered' || t.state === 'accepted').length : 0
  const parts = [
    own ? `${own} commit${own === 1 ? '' : 's'}` : null,
    viaItems.length ? `commits by ${viaItems.join(', ')}` : null,
    delivered ? `${delivered} task${delivered === 1 ? '' : 's'} delivered` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

const hasKey = (e: LedgerEntry) => Boolean(e.work?.length || e.commits?.length || e.delivered_by?.length)

/** The items that deliver this one, by line: 5-approvals → I3, I5. */
export const deliveredByOf = (e: LedgerEntry): { line: string; items: string[] }[] => {
  const by = new Map<string, string[]>()
  for (const id of e.delivered_by ?? []) {
    const at = id.lastIndexOf('/')
    const line = at > 0 ? id.slice(0, at) : '?'
    by.set(line, [...(by.get(line) ?? []), id.slice(at + 1)])
  }
  return [...by].map(([line, items]) => ({ line, items }))
}

function stateWord(e: LedgerEntry, now: number): { word: string; why: string | null } {
  if (!hasKey(e)) return { word: 'not started', why: 'no Work key' }
  // The audit's 部分 or 没达到 is its own word, not overdue (CoS m_01M95KDD4R, after task m_01M95J0PNG).
  const audit = auditShortOf(e)
  if (audit) return { word: `audit: ${audit.verdict}`, why: audit.ref ? `what is short: its conclusion ${audit.ref}` : null }
  switch (e.status) {
    case 'ok': return { word: 'done', why: null }
    case 'fail': return { word: 'in progress', why: `failed${e.status_reason ? `: ${e.status_reason}` : ''}` }
    // warn is overdue only past a date (pastDue); else the ledger's reason, such as an item delivering it.
    case 'warn': return pastDue(e, now) ? { word: 'overdue', why: null } : { word: 'in progress', why: e.status_reason ?? null }
    case 'boundary': return { word: 'waiting', why: null }
    case 'pending': return { word: 'in progress', why: null }
    case 'unknown': return { word: 'not started', why: NO_COMMIT }
    default: return { word: e.status ?? '–', why: e.status_reason ?? null }
  }
}

export const NO_COMMIT = 'no commit yet'

export type MeasuredBy = 'reading' | 'commits' | 'items' | 'self' | 'none'
/** What says an item landed: the ledger's measured_by. A ledger that serves none (before 12-04's) is read from the
 *  item's fields the same way: a cited standard, else a Work key or commits, else its own measure text, else none. */
/** A goal's short name: its title up to the first colon (the ledger's goals read "name：what it means"), else its first
 *  24 characters. */
export const shortNameOf = (title: string): string => {
  const head = title.split(/[：:]/)[0].trim()
  return head.length && head.length <= 24 ? head : `${title.slice(0, 24).trim()}…`
}

export const measureOf = (e: LedgerEntry): MeasuredBy =>
  e.measured_by ?? (e.standards?.length ? 'reading' : e.delivered_by?.length ? 'items' : e.work?.length || e.commits?.length ? 'commits' : e.measure?.trim() ? 'self' : 'none')

// The order In progress lists its rows in: what needs a look first.
const IN_PROGRESS_ORDER: Record<string, number> = { warn: 0, boundary: 1, fail: 2, pending: 3 }

export function linePlanBlock(line: string | null, read: Read<LedgerLine> | undefined, now = Date.now(), words = false, cards?: Read<OwnerRequest[]>, seatSession: string | null = null, asks: OwnerAsksRead = {}, goal: string | null = null, release: ReleaseRead = {}, tasks?: Read<TaskList>, part: PlanSectionId[] | null = null, round: string | null = null): Block {
  const base = {
    wholeInText: true as const,
    id: 'line-plan' as const, title: line ? `${line}: plan and progress` : 'A line\'s plan and progress', columns: ['Item', 'State', 'Blocked on', 'Due', 'Changed'],
    // The item reads first; what it waits on is words, not a number; Work keys break at their hyphens.
    cols: [{ width: '38%', narrow: '34%', wrap: 'word' }, { width: '20%', narrow: '22%', role: 'text', wrap: 'any', clip: 'text' }, { width: '30%', role: 'text', wrap: 'word' }, { wrap: 'nowrap' }] as Block['cols'],
    source: `the line's ledger (GET /api/v1/agentrt/ledger/lines/${line ?? '<line>'}): goal, items, Work keys, waits and decisions are the line's own words; each state is computed from the commits whose Work trailer names it (main, STG, PROD) and the audit's conclusions; cards and questions are the platform's`,
  }
  if (!line) return { ...base, rows: [], empty: 'name a line: line=<seat id>, e.g. line=3-4-verify-release-ci' }
  if (!read) return { ...base, rows: [], empty: 'not read' }
  if (!read.ok) return { ...base, rows: [], empty: `ledger not read: ${read.reason}` }
  const short = (id: string) => id.slice(id.lastIndexOf('/') + 1)
  // goal=G2 shows only the items, done items, decisions and standards under that goal (their parent).
  const goals = read.data.goals ?? []
  // Goal, then round (LANE-PLAN-STRUCTURE): a round belongs to one goal, so round=R1 alone names its goal too.
  const allRounds = read.data.rounds ?? []
  const namedRound = round ? allRounds.find(r => short(r.id) === round) : undefined
  if (!goal && namedRound && goalOfRound(namedRound)) goal = short(goalOfRound(namedRound)!)
  const goalId = goal ? goalIdOf(line, goal) : null
  const theGoal = goalId ? goals.find(g => g.id === goalId) : undefined
  if (goalId && !theGoal) return { ...base, rows: [], empty: `no goal ${goal} in ${line}'s ledger${goals.length ? ` (its goals: ${goals.map(g => short(g.id)).join(', ')})` : ' (it keeps none)'}` }
  // A platform that took ?parent= answers only that goal (through nested parents too); else cut by each parent here.
  const cutByPlatform = goalId != null && goals.length === 1 && goals[0].id === goalId
  // Under the goal through nested parents too (an item under an item under the goal).
  const parentIdOf = new Map([...(read.data.items ?? []), ...(read.data.done?.recent ?? [])].map(e => [e.id, e.parent]))
  const under = (e: { parent?: string }) => {
    if (!goalId) return true
    for (let p = e.parent, n = 0; p && n < 20; p = parentIdOf.get(p), n++) if (p === goalId) return true
    return false
  }
  // Rounds are the line's sprints and goals its abstract targets, kept apart (Owner 12-06): with no goal= every round
  // of the line is on offer, whichever goal it names; the ledger's implicit whole-goal rounds (<goal>/R0) are not
  // sprints and stay off. An old goal= address still cuts to that goal's rounds.
  const hereRounds = goalId ? allRounds.filter(r => goalOfRound(r) === goalId) : allRounds.filter(r => !r.implicit)
  // With rounds here, every section counts the picked round's items; its standards are the round's own when it names them.
  const scope = roundScopeOf(hereRounds, read.data.candidates, round)
  const scoped = scope != null
  const inScope = (e: LedgerEntry) => !scope || scope.has(e)
  const stdInScope = (s: LedgerStandard) => scope?.kind !== 'round' || !scope.standards.length || scope.standards.includes(s.id)
  const keep = (e: LedgerEntry) => (cutByPlatform || under(e)) && inScope(e)
  const l: LedgerLine = (goalId && !cutByPlatform) || scoped
    ? { ...read.data, items: (read.data.items ?? []).filter(keep), standards: (read.data.standards ?? []).filter(s => (cutByPlatform || under(s)) && stdInScope(s)), decided: (read.data.decided ?? []).filter(d => cutByPlatform || under(d)), done: { recent: (read.data.done?.recent ?? []).filter(keep) } }
    : read.data
  const day = (at: string) => CT_DAY.format(new Date(at))
  const open = (l.items ?? []).filter(e => e.kind !== 'note' && e.status !== 'ok' && e.status !== 'info')
  const done = l.done?.recent ?? []
  const keyed = open.filter(hasKey)
  const started = keyed.filter(e => e.status && e.status in IN_PROGRESS_ORDER)
    .sort((a, b) => IN_PROGRESS_ORDER[a.status as string] - IN_PROGRESS_ORDER[b.status as string] || Number(waitsOnOwner(b)) - Number(waitsOnOwner(a)) || (b.since ?? '').localeCompare(a.since ?? ''))
  const notStarted = open.filter(e => !started.includes(e))
  // The goal switch: each goal with its items and the round it is in now (its current round, else its latest), or
  // "not run in rounds" on a line that runs rounds; picking a goal leaves the round behind.
  const allItems = [...(read.data.items ?? []).filter(e => e.kind !== 'note' && e.status !== 'info'), ...(read.data.done?.recent ?? [])]
  // accepted_at is left out when the audit has not accepted an item (platform d2e85f94, omitempty), so it is served once
  // any item of this read carries it: then an item without it reads not accepted (null); before that, not measured.
  const acceptServed = allItems.some(e => 'accepted_at' in e)
  const acceptedOf = (e: LedgerEntry) => ('accepted_at' in e ? { acceptedAt: e.accepted_at ?? null } : acceptServed ? { acceptedAt: null } : {})
  const roundNowOf = (g: string): string | null => {
    const rs = allRounds.filter(r => goalOfRound(r) === g)
    if (!rs.length) return allRounds.length ? 'not run in rounds' : null
    const cur = rs.find(r => r.state === 'current')
    if (cur) return cur.implicit ? 'whole goal' : `${short(cur.id)} now`
    const last = [...rs].sort((a, b) => (a.started ?? '').localeCompare(b.started ?? '')).at(-1)!
    return `${short(last.id)} ${last.state}`
  }
  // The audit's newest conclusion on a goal, as the ledger serves it in the goal's evidence (platform 6513c002).
  const auditOfGoal = (g: LedgerEntry): Pick<PlanGoal, 'audit'> => {
    const a = (g.evidence ?? []).find(x => x.kind === 'audit')
    return a?.note ? { audit: { verdict: a.note, at: a.at ?? null, ref: a.ref ?? null } } : {}
  }
  const goalList: PlanGoal[] = goals.map(g => ({ id: short(g.id), title: g.title, short: shortNameOf(g.title), items: allItems.filter(e => e.parent === g.id).length, href: `#brief?b=line-plan&line=${encodeURIComponent(line)}&goal=${encodeURIComponent(short(g.id))}`, ...(roundNowOf(g.id) ? { round: roundNowOf(g.id)! } : {}), ...(g.closed || g.archived ? { closed: true } : {}), ...auditOfGoal(g) }))
  const changedOf = (e: LedgerEntry) => {
    const at = e.changed_at ?? e.since
    if (!at) return null
    const title = `${e.since ? `first written ${day(e.since)}` : ''}${e.version && e.version > 1 ? ` · v${e.version}` : ''}${e.changed_at ? ` · changed ${day(e.changed_at)}` : ''}`.replace(/^ · /, '')
    return { text: `${agoText(at, now)} ago`, title }
  }
  // A card an item waits on, as the platform has it; red while it is on the Owner (pending) or cannot be read.
  const cardOf = (e: LedgerEntry) => (e.status === 'boundary' ? cardStateOf(e, cards, seatSession, now) : null)
  // On the Owner only with a card or question really open on the platform: an item with a request reads the ledger
  // (boundary = still open); one without reads the card the line named, pending and not expired.
  const ownerRedOf = (e: LedgerEntry, card: CardState | null) =>
    e.status === 'boundary' && waitsOnOwner(e) && (requestOf(e) != null || card?.pending === true)
  // Says it waits on the Owner but names no card the platform shows open or decided: no number, not among the newest
  // cards, or the cards not read. Listed apart, not counted as on him.
  const noCardOf = (e: LedgerEntry, card: CardState | null) =>
    e.status === 'boundary' && waitsOnOwner(e) && requestOf(e) == null && (!card || card.number == null || /not read|not among/.test(card.text))
  const subOf = (e: LedgerEntry, card: CardState | null) => {
    const req = requestOf(e)
    if (!req) return card?.text ?? null
    if (req.kind === 'approval') return card && !/not read|not among/.test(card.text) ? card.text : `card #${req.number}: open on the platform (the ledger)`
    const q = asks.questions?.ok ? asks.questions.data.find(x => x.number === req.number) : undefined
    return q ? `question #${req.number}: ${q.status}` : `question #${req.number}: open on the platform (the ledger)`
  }
  // Where an item's commits wait (ready / main / shared checkout / STG), from the delivery reads; only asked when they were read.
  const releaseRead = release.reach != null || release.window != null
  const stageOfItem = (e: LedgerEntry) => (releaseRead ? itemStage(e.evidence, release.reach, release.window, now, release.sessions) : null)
  const lineTasks = tasks?.ok ? tasks.data.tasks : []
  const liveAsked = release.lineage != null
  // When each round of the line ended: the chip on an item carried out of it says so.
  const roundEnds = new Map((read.data.rounds ?? []).map(r => [r.id, r.ended]))
  const planItem = (e: LedgerEntry, live = false): PlanItem => {
    const st = stateWord(e, now)
    const stage = e.status === 'ok' ? null : stageOfItem(e)
    const activity = live && liveAsked ? activityOf(e, release, lineTasks, now) : null
    const c = changedOf(e)
    const what = e.status === 'boundary' ? waitWhat(e) ?? e.request : undefined
    const card = cardOf(e)
    const ownerRed = ownerRedOf(e, card)
    const overdue = pastDue(e, now)
    const blocked = what ? `${waitsOnOwner(e) ? 'the Owner: ' : ''}${clip(what, 120)}` : e.status === 'fail' ? st.why : e.status === 'boundary' ? 'who: not written in the ledger' : null
    return {
      id: short(e.id), title: e.title, work: e.work ?? [], deliveredBy: deliveredByOf(e), state: st.word, stateWhy: st.why,
      progress: e.progress && e.progress.total > 0 ? { done: e.progress.done, total: e.progress.total } : null,
      where: e.text ?? null, blocked, blockedSub: subOf(e, card),
      red: ownerRed || overdue || e.status === 'fail',
      due: e.until ? day(e.until) : null, overdue,
      until: untilOf(e), waitingOn: waitWhat(e) ?? null,
      ...(e.wait?.on?.length ? { waitOn: e.wait.on } : {}),
      ...(e.verification?.state === 'verifying' ? { shipped: true, verifyDue: e.verification.verify_due ?? null } : {}),
      // Shipped, its reading still short past verify_due: back to someone (the ledger's verification reads overdue).
      ...(e.verification?.state === 'overdue' ? { verifyOverdue: true, verifyDue: e.verification.verify_due ?? null } : {}),
      ...(e.wait_said?.at ? { waitSaid: { at: e.wait_said.at, by: e.wait_said.by ?? null } } : {}),
      ...acceptedOf(e), ledgerStatus: e.status,
      changed: c?.text ?? null, changedTitle: c?.title || null,
      measure: measureOf(e), ...(e.measured_by ? { measuredBy: e.measured_by } : {}), ...(e.delivery ? { delivery: e.delivery } : {}), ...(e.verification ? { verification: e.verification } : {}),
      stage: stageLine(stage),
      reach: itemReach(e, release.lineage),
      fromRound: fromRoundOf(e, roundEnds),
      standards: (e.standards ?? []).map(short),
      activity,
      unverified: tasksOfItem(e, lineTasks).filter(t => t.unverified).map(t => ({ task: t.task_id, by: t.to.replace(/^thread:/, ''), text: t.unverified! })),
      flow: live && liveAsked ? flowWords(e.flow, release, now) : null,
      ...(e.flow ? { ledgerFlow: e.flow } : {}),
    }
  }
  // Items on the Owner sit in Needs you, items that say so with no card in their own section; In progress has the rest.
  const ownerItems = started.filter(e => ownerRedOf(e, cardOf(e)))
  const noCardItems = started.filter(e => noCardOf(e, cardOf(e)))
  const inProgress = started.filter(e => !ownerItems.includes(e) && !noCardItems.includes(e)).map(e => planItem(e, true))
  const notStartedItems = notStarted.map(e => planItem(e))
  const noCommitItems = notStartedItems.filter(i => i.work.length || i.deliveredBy.length)
  const noKeyItems = notStartedItems.filter(i => !i.work.length && !i.deliveredBy.length)
  const doneItems = done.map(e => planItem(e))
  const handedOut = handedOutOf(tasks, seatSession, [...open, ...done], now, release.workforce ? to => peerOf(to, release, now) : undefined)
  const debt = debtView(release.debt)
  // The last day on the line (Recent): read only when the commits were asked for.
  const recent = liveAsked ? recentOf([...open, ...done], release, lineTasks, line, now) : { rows: [], reason: 'not read: the commits were not asked for' }
  if (liveAsked && tasks && !tasks.ok) recent.reason = [recent.reason, `task letters not read (${tasks.reason})`].filter(Boolean).join(' · ')

  // Round 3 (LANE-FACE3-NOW): Now's no-reply and what the round still lacks, who is idle, what is not moving.
  const noReply = noReplyOf(seatSession, tasks, release.unanswered, now)
  // What the round going on still lacks: its close conditions (the standards it names, each with its state now) and its open items.
  // A scheduled round reads the same way: its items listed with where each stopped (task m_01M96ZKZWB: G1 › R5 said
  // "not delivered: I99" with no list under it).
  const goingOn = scope?.kind === 'round' && (scope.state === 'current' || scope.state === 'scheduled') ? scope : null
  // Task m_01M943ZF6F: what the round lacks is grouped by state, in the order that wants someone first (on you, nobody
  // moving, waiting on someone else, being done, not started), the longest stopped first in each; each condition names
  // the items that say they move it (their standards), so a standard and its item do not read as one thing twice.
  const lacking = goingOn ? [...ownerItems.map(e => planItem(e, true)), ...inProgress, ...notStartedItems] : []
  const nowGroups = NOW_GROUPS.map(g => ({ ...g, items: lacking.filter(i => nowGroupOf(i, ownerItems.some(e => short(e.id) === i.id)) === g.key).sort((a, b) => agoMinutes(b.flow?.ago) - agoMinutes(a.flow?.ago)) })).filter(g => g.items.length)
  const movers = new Map<string, string[]>()
  for (const e of [...open, ...done]) for (const sid of e.standards ?? []) movers.set(short(sid), [...(movers.get(short(sid)) ?? []), short(e.id)])
  const stdOf = new Map((l.standards ?? []).map(x => [short(x.id), x]))
  // Verifying, by time from shipping and not by round: the goal's (or line's) shipped items waiting on a reading, as the
  // ledger sorts them (impl-brief §8). The same whichever round is picked; null while the ledger does not serve the list.
  const entryById = new Map(allItems.map(e => [e.id, e]))
  const verifying = Array.isArray(read.data.verifying) ? read.data.verifying.filter(x => !goalId || entryById.get(x.id)?.parent === goalId).map(x => {
    const e = entryById.get(x.id)
    return { id: short(x.id), title: x.title, round: x.round ? short(x.round) : null, shippedAt: x.shipped_at ?? null, verifyDue: x.verify_due ?? null, reason: x.reason, standards: (e?.standards ?? []).map(short), warn: e?.verification?.state === 'overdue' }
  }) : null
  // The ledger leaves an item out of its verifying list once it is past verify_due (verification overdue); the block
  // keeps it, first and warn, so a late reading is not lost from where it was being watched (impl-brief §8).
  if (verifying) {
    const overdue = allItems.filter(e => e.verification?.state === 'overdue' && (!goalId || e.parent === goalId) && !verifying.some(v => v.id === short(e.id)))
      .sort((a, b) => Date.parse(a.verification?.verify_due ?? '') - Date.parse(b.verification?.verify_due ?? ''))
      .map(e => ({ id: short(e.id), title: e.title, round: e.round ? short(e.round) : null, shippedAt: e.shipped_at ?? null, verifyDue: e.verification?.verify_due ?? null, reason: e.status_reason ?? '', standards: (e.standards ?? []).map(short), warn: true }))
    verifying.unshift(...overdue)
  }
  // A condition as the page reads it: the ledger's items on it (other lines' too) before the line's own movers, closed
  // ones counted as done; expected_by and deferred_to from the condition first, else the standard.
  // What each moving item is, from the line's own entry or else the standard's own list (another line's item).
  const entryByShort = new Map(allItems.map(e => [short(e.id), e]))
  const factsOf = (id: string, c: RoundCondition): MovingFacts => {
    const e = entryByShort.get(id)
    if (e) {
      const verify = e.verification?.state ?? ''
      return { id, line: null, title: e.title, status: e.status ?? 'unknown', shipped: e.status === 'ok' || verify === 'verifying' || verify === 'overdue', verifyDue: e.verification?.verify_due ?? null, overdue: verify === 'overdue',
        ...acceptedOf(e), ...(e.measured_by ? { measuredBy: e.measured_by } : {}), ...(e.delivery ? { delivery: e.delivery } : {}), until: untilOf(e), waitingOn: e.status === 'boundary' ? waitWhat(e) ?? e.request ?? null : null,
        ...(e.wait?.on?.length ? { waitOn: e.wait.on } : {}),
        ...(e.status !== 'ok' && e.delivered_by?.some(d => entryById.get(d)?.status !== 'ok') ? { by: e.delivered_by.filter(d => entryById.get(d)?.status !== 'ok') } : {}),
        ...(auditShortOf(e) ? { audit: auditShortOf(e)! } : {}),
        progress: e.progress && e.progress.total > 0 ? { done: e.progress.done, total: e.progress.total } : null,
        // The ledger reads such an item "all N commits on PROD or applied; more to come (more)".
        ...(e.status !== 'ok' && /\(more\)|more to come/.test(e.status_reason ?? '') ? { more: waitWhat(e) ?? e.request ?? e.text ?? e.status_reason ?? 'more to come' } : {}),
        // Its own commits all on PROD, the rest delivered by another line (status_reason "delivered by N items: ...").
        ...(e.status !== 'ok' && e.delivered_by?.length && e.progress && e.progress.total > 0 && e.progress.done >= e.progress.total
          ? { waitsOn: e.delivered_by.filter(d => entryById.get(d)?.status !== 'ok') } : {}) }
    }
    const x = (c.items ?? []).find(i => short(i.id) === id)
    return { id, line: x?.line ?? null, title: x?.title ?? id, status: x?.status ?? 'unknown', shipped: x?.open === false || x?.status === 'ok', verifyDue: null, overdue: false, until: null, waitingOn: null, progress: null }
  }
  const conditionOf = (c: RoundCondition, by: Map<string, string[]> = movers) => {
    const movedBy = [...new Set([...(c.items ?? []).filter(x => x.open !== false).map(x => short(x.id)), ...(by.get(short(c.id)) ?? []), ...(c.items ?? []).filter(x => x.open === false).map(x => short(x.id))])]
    return { id: short(c.id), title: c.title ?? null, status: c.status, reason: c.reason, value: c.value ?? null, target: c.target ?? null,
    movedBy, facts: movedBy.map(id => factsOf(id, c)),
    closedBy: (c.items ?? []).filter(x => x.open === false).map(x => short(x.id)),
    expectedBy: c.expected_by ?? stdOf.get(short(c.id))?.expected_by ?? null, deferredTo: c.deferred_to ?? stdOf.get(short(c.id))?.deferred_to ?? null }
  }
  // Observations: every standard the goal's rounds (the line's, under All) name, as its latest round reads it, with
  // every item of the line that names it (not only the round shown); the same whichever round is picked.
  const obsRounds = allRounds.filter(r => !r.implicit && (!goalId || goalOfRound(r) === goalId))
    .sort((a, b) => (a.started ?? a.planned_start ?? '').localeCompare(b.started ?? b.planned_start ?? ''))
  const moversAll = new Map<string, string[]>()
  for (const e of allItems) for (const sid of e.standards ?? []) moversAll.set(short(sid), [...(moversAll.get(short(sid)) ?? []), short(e.id)])
  const obsById = new Map<string, PlanCondition & { round: string }>()
  for (const r of obsRounds) for (const c of r.standard_states ?? []) if (!c.deferred_to) obsById.set(short(c.id), { ...conditionOf(c, moversAll), round: short(r.id) })
  const observations = obsRounds.length ? [...obsById.values()] : null
  const pickedPast = scope?.kind === 'round' && scope.state === 'past' && !scope.implicit ? scope : null
  // What a round holds as the ledger counts it (I37): its rollup's items_delivered of items_total and left_ids, and each
  // item in it now with its delivery as served: the line's own whose stay there did not end carried, dropped or left
  // (an implicit round: the goal's own items naming no round), and the other lines' items it includes.
  const OUT_OF_ROUND = new Set(['carried', 'dropped', 'left'])
  const roundDelivery = (full: string | undefined): RoundDelivery | null => {
    const r = full ? allRounds.find(x => x.id === full) : undefined
    if (!r) return null
    const inRound = (e: LedgerEntry) => r.implicit
      ? !e.round && !e.rounds?.length && (!r.parent || e.parent === r.parent)
      : e.rounds?.length ? e.rounds.some(st => st.round === r.id && !OUT_OF_ROUND.has(st.outcome ?? '')) : e.round === r.id
    const none = { id: '', status: 'unknown', reason: '', items: [] } as unknown as RoundCondition
    const own: MovingFacts[] = allItems.filter(inRound).map(e => {
      const st = e.rounds?.find(x => x.round === r.id)
      return { ...factsOf(short(e.id), none), ...(r.state === 'past' ? { left: st ? { outcome: st.outcome ?? 'unread', to: st.to ? short(st.to) : null } : null } : {}) }
    })
    const included: MovingFacts[] = (r.included ?? []).map(i => ({ id: short(i.id), line: i.line, title: i.title, status: i.status ?? 'unknown', shipped: i.delivery?.delivered ?? false, verifyDue: null, overdue: false,
      until: null, waitingOn: null, progress: null, ...(i.delivery ? { delivery: i.delivery } : {}) }))
    const ro = r.rollup
    return { delivered: typeof ro?.items_delivered === 'number' ? ro.items_delivered : null, total: typeof ro?.items_total === 'number' ? ro.items_total : null,
      pct: typeof ro?.percent_delivered === 'number' ? ro.percent_delivered : null, unread: ro?.items_unread ?? 0,
      left: ro?.left_ids ?? [], ready: typeof r.ready_to_close === 'boolean' ? r.ready_to_close : null, members: [...own, ...included] }
  }
  const closing = {
    // A past round's list: every item it held (task m_01M963PTXW), each with how it left the round, from its stay.
    past: pickedPast ? (() => {
      const r = allRounds.find(x => x.id === pickedPast.full)
      const leftOf = (id: string): Pick<MovingFacts, 'left'> => {
        const e = entryByShort.get(id)
        const st = e?.rounds?.find(x => x.round === pickedPast.full)
        return { left: st ? { outcome: st.outcome ?? 'unread', to: st.to ? short(st.to) : null } : null }
      }
      const conditions = pickedPast.conditions.map(c => conditionOf(c)).map(c => ({ ...c, facts: (c.facts ?? []).map(f => ({ ...f, ...leftOf(f.id) })) }))
      const moving = new Set(conditions.flatMap(c => c.facts.map(f => f.id)))
      const items = (r?.items ?? []).map(short).filter(id => !moving.has(id)).map(id => ({ ...factsOf(id, { id: '', status: 'unknown', reason: '', items: [] } as unknown as RoundCondition), ...leftOf(id) }))
      return { id: pickedPast.id, started: r?.started ?? null, ended: r?.ended ?? null, conditions, items, ledger: roundDelivery(pickedPast.full) }
    })() : null,
    ledger: roundDelivery(goingOn?.full),
    started: goingOn ? allRounds.find(r => r.id === goingOn.full)?.started ?? null : null,
    round: goingOn ? (goingOn.implicit && goalId ? short(goalId) : goingOn.id) : null, items: lacking, groups: nowGroups,
    expectedClose: goingOn ? allRounds.find(r => r.id === goingOn.full)?.expected_close ?? null : null,
    // The ledger serves an item's verification with its verifying list: without it "shipped" is not measured.
    stageServed: Array.isArray(read.data.verifying),
    conditions: (goingOn?.conditions ?? []).map(c => conditionOf(c)),
    at: new Date(now).toISOString(), everySeconds: liveAsked ? LIVE_REFRESH_MS / 1000 : null,
  }
  const idle = idleView(release.teamIdle, seatSession, release.workforce?.ok ? namesOf(release.workforce.data) : {})
  // Start here names a person or a seat, as the who column does (task m_01M94KZVMG); the address stays for the letters.
  const pushPeople = peopleOf(release.workforce?.ok ? release.workforce.data : undefined, release.sessions?.ok ? release.sessions.data : undefined)
  const pushed = heldGroups([...inProgress, ...notStartedItems], lineTasks, seatSession, line)
  const push = { ...pushed, groups: pushed.groups.map(g => ({ ...g, root: { ...g.root, ...(g.root.who ? { name: addressName(pushPeople, g.root.who) } : {}) } })) }
  // The round-3 sections only where their reads were asked (the page's live reads); another face is as before.
  const round3 = release.teamIdle != null || release.unanswered != null

  // Needs you: what the line waits on the Owner for, and the cards and questions its session has open on the platform.
  const mine = (a: { requester?: string; requester_thread?: string }) => seatSession != null && askerSession(a) === seatSession
  const named = new Set(ownerItems.map(e => cardOf(e)?.number).filter((n): n is number => n != null))
  const namedQuestions = new Set(ownerItems.map(requestOf).filter(r => r?.kind === 'question').map(r => r!.number))
  const needsYou: PlanAsk[] = ownerItems.map(e => {
    const card = cardOf(e)
    const at = e.wait?.since ?? e.since
    return { what: e.title, ref: clip(waitWhat(e) ?? e.request ?? '', 90), state: subOf(e, card) ?? 'open on the platform', waited: at ? agoText(at, now) : null, red: true }
  })
  const noCard: PlanAsk[] = noCardItems.map(e => {
    const card = cardOf(e)
    const at = e.wait?.since ?? e.since
    return { what: e.title, ref: clip(waitWhat(e) ?? '', 90), state: card?.text ?? 'no card number written', waited: at ? agoText(at, now) : null, red: false }
  })
  const requests = asks.requests?.ok ? asks.requests.data.filter(r => awaitsDecision(r, now) && mine(r) && !(r.number != null && named.has(r.number))) : []
  const questions = asks.questions?.ok ? asks.questions.data.filter(q => q.status === 'open' && mine(q) && !namedQuestions.has(q.number)) : []
  for (const r of requests) needsYou.push({ what: r.summary ?? r.action, ref: `card #${r.number ?? '?'}`, state: 'pending on the platform', waited: r.created_at ? agoText(r.created_at, now) : null, red: true })
  for (const q of questions) needsYou.push({ what: q.title, ref: `question #${q.number}`, state: 'open on the platform', waited: agoText(q.created_at, now), red: true })
  const asksRead = asks.requests?.ok === true && asks.questions?.ok === true
  const waitingOnYou = needsYou.length
  // With the live reads, In progress is split by the ledger's flow (doing, waiting, not moving); without them, or while
  // an item's flow is not served, by the ledger's state words.
  const flowCount = (k: FlowKind) => inProgress.filter(i => i.flow?.kind === k).length
  const flow = liveAsked && inProgress.every(i => i.flow) ? { doing: flowCount('doing'), waiting: flowCount('waiting'), idle: flowCount('idle') } : null
  const inProgressParts = { inProgress: inProgress.filter(i => i.state !== 'waiting').length, waiting: inProgress.filter(i => i.state === 'waiting').length, flow }
  const partsText = flow ? `${flow.doing} doing · ${flow.waiting} waiting · ${flow.idle} not moving` : `${inProgressParts.inProgress} in progress · ${inProgressParts.waiting} waiting`
  // The line's own words on top: its newest note, stale once the ledger changed after it was written.
  const newestChange = [...(l.items ?? []), ...(l.done?.recent ?? [])].map(e => e.changed_at ?? e.since ?? '').sort().at(-1) || null
  const lineNote = release.note == null ? null
    : 'missing' in release.note ? { missing: release.note.missing }
      : (() => {
        const stale = newestChange != null && Date.parse(release.note.at) < Date.parse(newestChange)
        // Who wrote it and how long ago, and whether the ledger moved since: the line's words, not the system's numbers.
        const byline = `${noteByline(release.note).replace(/^Agent's note/, "Line's note")} · written ${agoText(release.note.at, now)} ago${stale ? ` · may be out of date: the ledger changed ${agoText(newestChange!, now)} ago, after it` : ''}`
        return { byline, text: release.note.text, at: release.note.at, stale, caveat: `Written by the line, not computed by the system. ${NOTE_CAVEAT}` }
      })()
  const stuck = releaseRead ? stuckSummary(started, started.map(stageOfItem), release.window, now) : null

  // Every number is the ledger's (10-cockpit/I41, S18): a round, the goal or the line reads its own rollup as served; a
  // scope the ledger serves none for (the candidates) reads not measured. The page counts no items of its own.
  const r: Rollup = scoped
    ? scope.kind === 'round' ? scope.rollup ?? {} : {}
    : goalId ? theGoal?.rollup ?? (cutByPlatform ? read.data.rollup ?? {} : {}) : l.rollup ?? {}
  const bar = barOf(r)
  const by = (k: string) => r.by_state?.[k] ?? 0
  // The ids the rollup leaves undelivered, each with its title and delivery as served, so the whole line's card can list
  // them (task m_01M96ZKZWB): the line's own items, then what its rounds took in from other lines; else the id alone.
  if (bar.delivered?.left.length) {
    const seen = new Map<string, LeftItem>()
    for (const e of allItems) seen.set(e.id, { id: e.id, title: e.title, delivery: e.delivery ?? null, until: e.until ?? null, waitingOn: e.waiting_on ?? null, since: e.since ?? null, begun: (e.evidence ?? []).filter(x => x.kind === 'commit' && x.at).map(x => x.at!).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null, progress: e.progress ?? null })
    for (const rd of allRounds) for (const i of rd.included ?? []) if (!seen.has(i.id)) seen.set(i.id, { id: i.id, title: i.title, delivery: i.delivery ?? null, until: null, waitingOn: null })
    bar.delivered = { ...bar.delivered, items: bar.delivered.left.map(id => seen.get(id) ?? seen.get(`${line}/${id}`) ?? { id, title: null, delivery: null, until: null, waitingOn: null }) }
  }
  // How far the work got by release stage, and when each commit passed (LANE-FACE2-STAGES): the open items and the
  // done items the ledger serves, from their commit evidence and the lineage.
  const doneTotalServed = goalId && !cutByPlatform ? done.length : l.done?.count ?? done.length
  const stages = stagesOf([...open, ...done], measureOf, hasKey, release.lineage, { served: done.length, total: doneTotalServed })
  const rhythm = rhythmOf(open, done, hasKey, release.lineage, now)
  // Rounds over the whole line (a round spans goals); its current round's main number is how many of all its items are fully on PROD.
  const roundItems = [...(read.data.items ?? []).filter(e => e.kind !== 'note' && e.status !== 'info'), ...(read.data.done?.recent ?? [])]
  // Switching rounds leaves the goal behind: the goals on offer are the new round's.
  const roundHref = (r: string | null): string => `#brief?b=line-plan&line=${encodeURIComponent(line)}${goalId ? `&goal=${encodeURIComponent(short(goalId))}` : ''}${r ? `&round=${encodeURIComponent(r)}` : ''}`
  // The candidates of this goal's rounds: open items in no round under it.
  const parentOf = new Map(allItems.map(e => [e.id, e.parent]))
  const hereCandidates = (read.data.candidates ?? []).filter(c => !goalId || parentOf.get(c.id) === goalId)
  const entryOf = new Map(allItems.map(e => [e.id, e]))
  const rounds: PlanRounds | null = roundsOf(hereRounds, hereCandidates, roundItems, line, round, roundHref,
    items => stagesOf(items as LedgerEntry[], measureOf, hasKey, release.lineage, { served: 0, total: 0 }), now,
    id => { const e = entryOf.get(id); return e ? aheadText(e, lineTasks, tasks?.ok === true) : null })
  const donePair = /(\d+) of (\d+)/.exec(bar.percentOf ?? '')
  // The Backlog and the scorecard are the whole line's, whatever round or goal the page shows: read from the line, not the cut.
  const openById = new Map((read.data.items ?? []).map(e => [e.id, e]))
  const backlogIds = read.data.backlog ? read.data.backlog.ids ?? [] : null
  const backlog = backlogIds ? { count: read.data.backlog?.count ?? backlogIds.length, items: backlogIds.flatMap(id => { const e = openById.get(id); return e ? [planItem(e)] : [] }), unread: backlogIds.filter(id => !openById.has(id)).map(short) } : null
  const scorecard = Array.isArray(read.data.scorecard) ? read.data.scorecard.map(r => ({ ...r, id: short(r.id) })) : null
  const standardList = (l.standards ?? []).map(s => ({ id: short(s.id), title: s.title, text: s.reading?.reason ?? 'no reading', status: s.reading?.status ?? null }))
  const doneTotal = goalId && !cutByPlatform ? done.length : l.done?.count ?? done.length
  // What the page counts, in words, on every view of a line with rounds.
  const nItems = open.length + doneTotal
  // The one place the page says what it counts: goal › round, then how and how many.
  const where = [goalId ? short(goalId) : 'Whole line', scope?.kind === 'round' ? (scope.implicit ? 'Whole goal' : scope.id) : scope?.kind === 'next' ? 'Next' : null].filter(Boolean).join(' › ')
  const how = scope?.kind === 'round' ? scope.implicit ? 'one round: no round written in the ledger' : (scope.state === 'current' ? 'the round going on' : scope.state === 'past' ? 'past: counted as of now, not as it closed' : scope.state)
    : scope?.kind === 'next' ? 'the candidates for the next round'
    // I42: a goal with rounds but none going on opens whole, so it says that, not that it runs no rounds.
    : goalId && allRounds.some(r => goalOfRound(r) === goalId) ? 'whole goal: no round going on'
    : goalId && allRounds.length ? 'not run in rounds' : null
  const scopeView = { label: `Showing ${where}${how ? ` · ${how}` : ''} · ${nItems} items`, where }
  const tiles = {
    scope: r.items_total ?? open.length + doneTotal, inProgress: by('pending') + by('fail') + by('warn'), overdue: keyed.filter(e => pastDue(e, now)).length,
    waiting: by('boundary'), waitingOnYou: asksRead || needsYou.length ? waitingOnYou : null, notStarted: by('unknown') + by('nokey'),
    standards: standardList.length,
  }
  // The whole ledger's last write, whatever the view counts: a goal or a round shows the same time as All.
  const all = [...(read.data.items ?? []), ...(read.data.done?.recent ?? []), ...(read.data.decided ?? [])]
  const lastWrite = all.map(e => e.changed_at ?? e.since ?? '').sort().at(-1) || null
  const days = daysOf(l.daily)
  const changed = {
    days,
    note: days.length
      ? 'What changed, each day (Chicago): commits the items name that first reached PROD that day · items whose last commit went live that day · ledger versions written. Items that changed state each day: not measured — the ledger keeps no state history (asked of its line, approvals).'
      : 'What changed: not measured here — this read served no daily record (the ledger serves it with ?days=; the UI engine\'s ledger read takes no days yet); items that changed state each day are not kept at all.',
  }

  // The text face: the same sections as rows, in the same order, each led by its name.
  const head = (name: string, n: number | string): Cell[] => [{ text: `— ${name} (${n})`, span: 5 }]
  const itemRow = (it: PlanItem): Cell[] => [
    { text: it.title, sub: it.work.length ? it.work.join(', ') : it.id, ...(it.where ? { title: `the line's own words: ${it.where}` } : {}) },
    { text: it.state, ...(it.progress ? { sub: `${it.progress.done} of ${it.progress.total} on PROD` } : it.stateWhy ? { sub: it.stateWhy } : {}), ...(it.state === 'done' ? { tone: 'up' as const } : it.red && it.state !== 'waiting' ? { tone: 'down' as const } : {}) },
    it.blocked ? { text: it.blocked, ...(it.blockedSub || it.stage ? { sub: [it.blockedSub, it.stage?.text].filter(Boolean).join(' · ') } : {}), ...(it.red && it.state === 'waiting' ? { tone: 'down' as const } : {}) }
      : it.stage ? { text: it.stage.text, ...(it.stage.late ? { tone: 'down' as const } : {}) } : muted('–'),
    it.due ? { text: it.overdue ? `past ${it.due}` : it.due, ...(it.overdue ? { tone: 'down' as const } : {}) } : muted('–'),
    it.changed ? { text: it.changed, ...(it.changedTitle ? { title: it.changedTitle } : {}) } : muted('–'),
  ]
  // The text face's activity line: one row under the item, the same words as the drawing.
  const activityRow = (it: PlanItem): Cell[][] => {
    const a = it.activity, f = it.flow
    if (!a || !f) return []
    const doer = f.kind !== 'doing' && a.who && (a.state === 'awake' || a.state === 'asleep') ? ` · ${a.who} ${a.state}` : ''
    return [[{ text: `  ${FLOW_WORD[f.kind]} · ${f.what}${f.kind === 'waiting' && f.ago ? ` · ${f.ago}` : f.kind === 'doing' && f.ago ? ` · ${f.ago} ago` : ''}${doer}`, span: 5, title: f.title, ...(f.kind === 'doing' ? { tone: 'up' as const } : f.kind === 'idle' ? { tone: 'down' as const } : {}) }]]
  }
  // What its deliveries left unverified, one row each under the item, in the deliverer's words.
  const unverifiedRows = (it: PlanItem): Cell[][] => it.unverified.map(u => [{ text: `  not verified, in ${u.by}'s words (${u.task}): ${u.text}`, span: 5, tone: 'muted' as const }])
  const flowGroups = (items: PlanItem[]): Cell[][] => !flow ? items.flatMap(it => [itemRow(it), ...activityRow(it), ...unverifiedRows(it)])
    : (['doing', 'waiting', 'idle'] as const).flatMap(k => {
      const these = items.filter(i => i.flow?.kind === k)
      return these.length ? [head(`In progress · ${FLOW_WORD[k]}`, these.length), ...these.flatMap(it => [itemRow(it), ...activityRow(it), ...unverifiedRows(it)])] : []
    })
  const sectionRows: Partial<Record<PlanSectionId, Cell[][]>> = {
    tiles: [
      ...(lineNote && !('missing' in lineNote) ? [[{ text: `${lineNote.byline}${lineNote.stale ? ' · older than the line\'s last change' : ''}: ${lineNote.text}`, span: 5, title: lineNote.caveat }]] : []),
      ...(stuck ? [[{ text: stuck.text, span: 5 }]] : []),
    ],
    rounds: rounds ? roundRows(rounds) : [],
    verifying: verifying == null ? [[muted('Verifying: not measured (the ledger does not serve its verifying list yet)')]] : [head('Verifying', verifying.length || 'none'), ...verifying.map(x => [{ text: x.title, sub: x.id }, { text: x.standards.join(' ') || '–', sub: x.reason }, x.round ? { text: x.round } : muted('no round'), x.shippedAt ? { text: `shipped ${day(x.shippedAt)}` } : muted('–'), x.verifyDue ? { text: `due ${day(x.verifyDue)}${x.warn ? ' · past due' : ''}` } : muted('due: not measured')])],
    candidates: rounds ? [head('Candidates', rounds.candidates.length || 'none'), ...rounds.candidates.map(c => [{ text: c.title, sub: c.id }, { text: c.ahead && rounds.aheadOf ? `ahead of ${rounds.aheadOf}: ${c.ahead}` : c.status ?? '–' }, muted('–'), muted('–'), c.added ? { text: `${agoText(c.added, now)} ago` } : muted('–')])] : [],
    stages: stageRows(stages, bar.percent, donePair),
    rhythm: [head('Delivery rhythm', rhythm.reason ?? `${rhythm.commits} commits reached PROD in ${rhythm.releases} releases${rhythm.medianMinutes != null ? ` · commit to PROD median ${rhythm.medianMinutes} min` : ''}`),
      ...rhythm.rows.map(r => {
        const n = r.runs.at(-1)
        return [{ text: r.title, sub: r.id }, r.runs.length ? { text: `${r.toProd} to PROD`, ...(r.offMain ? { sub: `${r.offMain} not on main` } : {}) } : muted('–'),
          n ? { text: [`committed ${clockText(n.main, now)}`, n.stg != null ? `STG ${clockText(n.stg, now)}` : null, n.prod != null ? `PROD ${clockText(n.prod, now)}` : null].filter(Boolean).join(' · '), title: n.title } : muted(r.quiet ?? '–'),
          muted(r.runs.length > 1 ? `${r.runs.length} commits` : '–'), muted('–')] as Cell[]
      })],
    'needs-you': [
      head('Needs you', needsYou.length || 'none'),
      ...needsYou.map(a => [{ text: a.what, sub: a.ref }, { text: 'waiting' }, { text: a.state, ...(a.red ? { tone: 'down' as const } : {}) }, muted('–'), a.waited ? { text: `${a.waited} ago` } : muted('–')]),
      ...(noCard.length ? [head('Says it waits on the Owner, no card', noCard.length), ...noCard.map(a => [{ text: a.what, sub: a.ref }, { text: 'waiting' }, { text: a.state }, muted('–'), a.waited ? { text: `${a.waited} ago` } : muted('–')])] : []),
    ],
    'in-progress': [head('In progress', inProgress.length ? partsText : 'none'), ...flowGroups(inProgress)],
    // The Backlog and the scorecard as the ledger serves them (5-approvals/I41): plan-backlog's and plan-scorecard's full form and text face.
    backlog: !backlog ? [[muted('Backlog: not measured (the ledger does not serve backlog for this line)')]] : [head('Backlog', backlog.count || 'none'), ...backlog.items.map(itemRow), ...(backlog.unread.length ? [[muted(`${backlog.unread.length} named by the ledger, not among the open items read: ${backlog.unread.join(', ')}`)]] : [])],
    scorecard: !scorecard ? [[muted('Scorecard: not measured (the ledger does not serve a scorecard for this line)')]] : [head('Scorecard', scorecard.length ? `${scorecard.filter(r => r.met === true).length} of ${scorecard.length} met` : 'none'), ...scorecard.map(r => [
      { text: r.title, sub: r.id },
      r.met === true ? { text: 'met', tone: 'up' as const } : r.met === false ? { text: 'not met', tone: 'down' as const } : muted(r.score == null ? 'no number yet' : 'not judged'),
      { text: r.score == null ? '–' : `${r.score}${r.unit ? ` ${r.unit}` : ''}${r.target != null ? ` of ${r.target}${r.unit ? ` ${r.unit}` : ''}` : ''}`, sub: r.source === 'self' ? "the line's word" : r.source },
      muted(r.previous != null ? `previous ${r.previous.value}` : '–'),
      r.at ? { text: day(r.at) } : muted('–'),
    ] as Cell[])],
    'now': !round3 ? [] : [head('No reply yet', noReply.reduce((n, p) => n + p.rows.length, 0) || 'none'),
      ...noReply.flatMap(p => p.reason ? [[{ text: `${p.name}: ${p.reason}`, span: 5, tone: 'muted' as const }] as Cell[]] : p.rows.map(r => [{ text: r.what, sub: `${p.name} · ${r.id}` }, { text: r.read ? 'read' : 'not read' }, muted(r.to), muted('–'), { text: r.waitedMinutes != null ? `${r.waitedMinutes} min` : '–' }] as Cell[])),
      ...(closing.round ? [
        ...(closing.conditions.length ? [head(`${closing.round} closes when`, closing.ledger?.ready == null ? 'ready to close: not served' : closing.ledger.ready ? 'ready to close' : 'not ready to close'), ...closing.conditions.map(c => [{ text: c.title ?? c.id, sub: c.id }, { text: c.status }, { text: c.reason }, muted(c.value != null ? `${c.value}${c.target != null ? ` of ${c.target}` : ''}` : '–'), muted('–')] as Cell[])] : []),
        head(`${closing.round} still lacks`, closing.items.length || 'nothing open'), ...closing.items.map(itemRow)] : [])],
    'happening': !round3 ? [] : [head('Happening now', recent.rows.length ? `${Math.min(recent.rows.length, 12)} newest` : recent.reason ?? 'none'),
      ...recent.rows.slice(0, 12).map(r => [{ text: r.text, sub: `${r.kind} · ${r.item}` }, muted(r.who), muted('–'), muted('–'), { text: `${r.ago} ago` }] as Cell[])],
    'idle': !round3 ? [] : [head('Who is idle and why', idle.reason ?? IDLE_KINDS.map(k => `${IDLE_LABEL[k]} ${idle.counts[k] ?? 'not measured'}`).join(' · ')),
      ...idle.rows.map(r => [{ text: threadLead(r.thread, r.name), sub: r.mail ? `${r.label} · ${r.mail.unread} unread, oldest ${r.mail.waitingMinutes} min` : r.label }, { text: r.waitsOn ? `waits on ${r.waitsOn}` : '–' }, muted(`${r.openTasks} open`), muted('–'), { text: r.quietMinutes != null ? `quiet ${r.quietMinutes} min` : '–' }] as Cell[]),
      ...(idle.mail ? [head('Mail waiting unread', idle.mail.reason ?? `${idle.mail.rows.length} thread${idle.mail.rows.length === 1 ? '' : 's'}`),
        ...idle.mail.rows.map(m => [{ text: threadLead(m.thread, m.name), sub: m.label }, { text: `${m.unread} unread` }, muted(`oldest ${m.waitingMinutes} min`), muted('–'), muted('–')] as Cell[])] : [])],
    'push': !round3 ? [] : [head('Not moving', push.groups.length ? `${push.groups.length} groups` : 'none'),
      ...push.groups.flatMap(g => [[{ text: `${g.title}: ${g.cause}`, sub: `start here: ${g.root.name ?? g.root.who ?? 'nobody named'} · ${g.root.what}`, span: 5 }] as Cell[], ...g.rows.map(r => [{ text: r.text, sub: r.id }, muted(r.sub ?? '–'), muted('–'), muted('–'), muted('–')] as Cell[])]),
      ...(push.waitingNotStuck.length ? [head('Waiting, not stuck', push.waitingNotStuck.length), ...push.waitingNotStuck.map(r => [{ text: r.text, sub: r.id }, muted(r.sub ?? '–'), muted('–'), muted('–'), muted('–')] as Cell[])] : [])],
    'recent': [head('Recent', recent.rows.length ? `${recent.rows.length} in the last ${RECENT_HOURS}h` : recent.reason ?? 'none'),
      ...(recent.rows.length && recent.reason ? [[{ text: recent.reason, span: 5 }]] : []),
      ...recent.rows.flatMap(r => [[{ text: r.text, sub: r.item, ...(r.more ? { title: r.more.join('\n') } : {}) }, { text: r.who }, muted(r.kind), muted('–'), { text: `${r.ago} ago`, title: r.at }], ...(r.unverified ? [[{ text: `  not verified, in ${r.who}'s words: ${r.unverified}`, span: 5, tone: 'muted' as const }]] : [])])],
    'not-started': [head('Not started', notStartedItems.length || 'none'),
      ...(noCommitItems.length ? [head(`Not started · ${NO_COMMIT}`, noCommitItems.length), ...noCommitItems.map(itemRow)] : []),
      ...(noKeyItems.length ? [head('Not started · no Work key', noKeyItems.length), ...noKeyItems.map(itemRow)] : []),
    ],
    done: [head('Done', done.length < (l.done?.count ?? done.length) ? `${done.length} most recent of ${l.done?.count}` : String(done.length)), ...doneItems.map(itemRow)],
    'handed-out': handoffRows(handedOut),
    debt: [head('Debt', debt.count ?? debt.reason ?? 'not measured'),
      ...debt.entries.map(d => [{ text: d.title, sub: [d.id, d.priority].filter(Boolean).join(' · '), ...(d.fix ? { title: `fix: ${d.fix}` } : {}) }, { text: d.state ?? '–' }, muted(d.domain ?? '–'), muted('–'), muted('–')] as Cell[]),
      ...(debt.oldest ? [[{ text: debt.oldest, span: 5, tone: 'muted' as const }]] : [])],
    decisions: [head('Decisions', (l.decided ?? []).length || 'none'),
      ...(l.decided ?? []).map(d => [{ text: d.title, sub: short(d.id), ...(d.text ? { title: `the line's own words: ${d.text}` } : {}) }, muted('decided'), muted('–'), muted('–'), d.since ? { text: `${agoText(d.since, now)} ago`, title: day(d.since) } : muted('–')]),
    ],
  }
  const measures = open.map(measureOf)
  const measured = { reading: measures.filter(m => m === 'reading').length, commits: measures.filter(m => m === 'commits').length, items: measures.filter(m => m === 'items').length, self: measures.filter(m => m === 'self').length, none: measures.filter(m => m === 'none').length }
  const servedBy = open.every(e => e.measured_by != null)
  const delivered = open.filter(e => e.delivered_by?.length)
  const sys = measured.reading + measured.commits + measured.items

  // Goals as the plan's next layer (plan-page layout §六): on the whole-line page, each goal's share of the plan's items,
  // its own bar and landed commits, stuck and on-the-Owner counts, from the items under it; items under no goal apart.
  const ownerSet = new Set(ownerItems)
  const goalIds = new Set(goals.map(g => g.id))
  const goalRowOf = (id: string | null, title: string, href: string | null): PlanGoalRow => {
    const inG = (e: LedgerEntry) => (id == null ? !e.parent || !goalIds.has(e.parent) : e.parent === id)
    const o = open.filter(inG), d = done.filter(inG)
    // The goal's own rollup as the ledger serves it (I41): no rollup, nothing measured; the page counts none itself.
    const served = id ? goals.find(g => g.id === id)?.rollup : undefined
    const gb: PlanBar = served ? barOf(served) : { segs: [], percent: null, percentOf: 'not served', commits: null, delivered: null }
    const items = served?.items_total ?? o.length + d.length
    const st = served?.by_state
    return { id: id ? short(id) : 'no goal', title, href, items, share: 0, bar: gb, stuck: st ? (st.boundary ?? 0) + (st.warn ?? 0) + (st.fail ?? 0) : null, onOwner: o.filter(e => ownerSet.has(e)).length }
  }
  const goalRows: PlanGoalRow[] = goalId || goals.length === 0 ? [] : [
    ...goalList.map(g => ({ ...goalRowOf(goalIdOf(line, g.id), g.title, g.href), ...(g.round ? { round: g.round } : {}), ...(g.closed ? { closed: true } : {}) })),
    goalRowOf(null, 'Items under no goal', null),
  ].filter(g => g.id !== 'no goal' || g.items > 0)
  const goalItems = goalRows.reduce((n, g) => n + g.items, 0)
  for (const g of goalRows) g.share = goalItems ? g.items / goalItems : 0
  const doneCut = doneTotal > done.length
  // The whole and each goal come from their own rollups; when the goals' sums differ from the whole, say so (no false "=").
  const ofPair = (t: string | null | undefined): [number, number] | null => { const m = /(\d+) of (\d+)/.exec(t ?? ''); return m ? [Number(m[1]), Number(m[2])] : null }
  const pairs = goalRows.map(g => ofPair(g.bar.percentOf))
  const whole = ofPair(bar.percentOf)
  const sums = pairs.every(Boolean) ? pairs.reduce<[number, number]>((a, p) => [a[0] + p![0], a[1] + p![1]], [0, 0]) : null
  const adds = !!(whole && sums && whole[0] === sums[0] && whole[1] === sums[1])
  const composition = goalRows.length
    // A goal whose rollup is not served has no number to sum: neither "=" nor "≠", the page says which is missing.
    ? `${bar.percentOf} ${adds ? '=' : sums ? '≠' : '·'} ${goalRows.map(g => `${g.id} ${g.bar.percentOf}`).join(' + ')}${!adds && sums ? ` (the goals sum to ${sums[0]} of ${sums[1]}; the line's rollup and the goals' rollups count differently)` : ''}${!sums ? ' (not every goal\'s rollup is served, so they are not summed)' : ''}${doneCut ? ` (the goals count the ${done.length} most recent done items the ledger serves)` : ''}`
    : null

  // What the plan depends on and what depends on it (§六 3), from the ledger's own fields.
  // Items the line handed to other lines (the ledger's handed_out): shown in Handed out beside the task letters.
  const handedItems = (l.handed_out ?? []).filter(e => e.handed_to?.line).map(e => ({ id: short(e.id), title: e.title, to: e.handed_to!.line, at: e.handed_to!.at ? day(e.handed_to!.at) : null }))
  const ownIds = new Set([...open, ...done].map(e => short(e.id)).concat(goals.map(g => short(g.id))))
  const SEAT = /\b\d+-\d*-?[a-z][\w-]*\b/
  const deps: PlanDeps = {
    within: open.flatMap(e => {
      const hits = [...(e.waiting_on ?? '').matchAll(/\b(?:[\w-]+\/)?([IG]\d+)\b/g)].map(m => m[1]).filter(x => ownIds.has(x) && x !== short(e.id))
      return hits.length ? [{ item: short(e.id), on: [...new Set(hits)].join(', ') }] : []
    }),
    outward: [
      ...open.filter(e => e.status === 'boundary' && !waitsOnOwner(e) && SEAT.test(e.waiting_on ?? '')).map(e => ({ item: short(e.id), on: (e.waiting_on ?? '').match(SEAT)![0] })),
      ...open.filter(e => e.delivered_by?.length).map(e => ({ item: short(e.id), on: [...new Set(e.delivered_by!.map(x => x.split('/')[0]))].join(', ') })),
      ...handedItems.map(h => ({ item: h.id, on: h.to })),
    ],
    inward: (l.handed_in ?? []).map(h => ({ item: h.title, from: h.from_line ?? h.id.split('/')[0] })),
    up: 'none — the project keeps no goal above the lines\' plans',
  }
  // The wait graph over every line (the all-lines ledger's structure): null while it was not read.
  const waits = waitsOf(release.lines, line)
  // Depends on as a part of its own (plan-depends' full form): the same three lists the side column draws.
  sectionRows.depends = [head('Depends on', deps.within.length + deps.outward.length + deps.inward.length || 'none'),
      ...deps.outward.map(x => [{ text: x.item }, { text: 'waits on another line' }, { text: x.on }, muted('–'), muted('–')] as Cell[]),
      ...deps.within.map(x => [{ text: x.item }, { text: 'waits within the line' }, { text: x.on }, muted('–'), muted('–')] as Cell[]),
      ...deps.inward.map(x => [{ text: x.item }, { text: 'handed to this line' }, { text: x.from }, muted('–'), muted('–')] as Cell[]),
      // Lines waiting on each other (the wait graph's seat pairs): not read, it says so; none, nothing is drawn.
      ...(waits == null ? [[muted('Lines waiting on each other: not measured (the all-lines ledger was not read)')]] as Cell[][]
        : waits.pairs.map(p => [{ text: p.mine.join(', ') || '–' }, { text: 'this line and another wait on each other' }, { text: p.other }, { text: p.theirs.map(x => x.slice(x.lastIndexOf('/') + 1)).join(', ') || '–' }, muted('–')] as Cell[]))]

  // The eight measures (§一), each from the reads above; what no read serves says not measured and what is missing.
  const tasksAll = handedOut.groups.flatMap(g => g.tasks)
  const sentOpen = tasksAll.filter(t => t.dir === 'sent' && !/^(delivered|accepted|cancelled|withdrawn|expired)/.test(t.state)).length
  const costed = costsNamed(tasksAll)
  const withDue = open.filter(e => e.until).length
  const waitingToLand = stuck ? stuck.ready + stuck.main + stuck.checkout + stuck.stg : null
  const planMeasures: PlanMeasure[] = [
    { id: 'scope', label: 'Scope', value: String(tiles.scope), sub: `items${goalRows.length ? ` in ${goals.length} goal${goals.length === 1 ? '' : 's'}` : ''} · added or moved this week: not measured`,
      note: 'Items in the ledger under this line, open and done. Items added or removed each week: not measured — the ledger keeps no history of its items.' },
    { id: 'done', label: 'Done', value: bar.unread ? 'reading' : bar.percent == null ? '–' : `${bar.percent}%`, fill: bar.percent == null ? null : bar.percent / 100, sub: bar.unread ? `${bar.percentOf}; no share until they are` : bar.commits ? `work landed · ${bar.commits.done} of ${bar.commits.total} commits` : `${bar.percentOf} · work landed: no commits named`,
      note: `Done: ${bar.percentOf}, by the ledger's rule${r.rule ? ` (${r.rule})` : ''}. Work landed: of the commits the items' Work keys name, those on PROD or applied, done items or not.` },
    { id: 'time', label: 'Overdue', value: String(tiles.overdue), ...(tiles.overdue ? { tone: 'down' as const } : {}), sub: `${withDue} of ${open.length} open have a due date · burndown not measured`,
      note: 'Overdue: open items past their due date (the ledger\'s warn). Expected against actual and a burndown: not measured — the ledger keeps no history of due dates.' },
    flow
      ? { id: 'flow', label: 'Not moving', value: String(flow.idle), ...(flow.idle ? { tone: 'down' as const } : {}), sub: `${flow.doing} doing · ${flow.waiting} waiting · of ${inProgress.length} in progress${stuck ? ` · to land: ready ${stuck.ready} · main ${stuck.main}${stuck.checkout ? ` · checkout ${stuck.checkout}` : ''} · STG ${stuck.stg}` : ''}`,
        note: `In progress, by the ledger's flow. Doing: a commit, a task letter read or a delivery of the item just now. Waiting: on what the ledger names, a delivery still to be judged, a task letter another session has not delivered, or its commits waiting on a release. Not moving: none of these.` }
      : { id: 'flow', label: 'Waiting to land', value: waitingToLand == null ? '–' : String(waitingToLand), sub: stuck ? `ready ${stuck.ready} · main ${stuck.main}${stuck.checkout ? ` · checkout ${stuck.checkout}` : ''} · STG ${stuck.stg} · moved today ${stuck.moved}` : 'delivery not read',
        note: 'In-progress items whose furthest-behind commit waits: on a ready branch, on main and not on STG, behind in a host\'s shared checkout, or on STG and not on PROD (the delivery reads). Moved: written, changed or with a commit in the last 24 hours.' },
    { id: 'deps', label: 'Dependencies', value: String(new Set(deps.outward.map(x => x.item)).size), sub: `rely on others · ${deps.inward.length} rely on us · ${deps.within.length} blocked within · ${sentOpen} handed out open`,
      note: 'Rely on others: the line\'s items whose wait names another line\'s seat, that other lines\' items deliver, or that were handed to another line. Rely on us: other lines\' items handed to this line. Blocked within: items waiting on another item or goal of this line. Handed out open: task letters sent and not yet delivered.' },
    { id: 'owner', label: 'Needs you', value: tiles.waitingOnYou == null ? '–' : String(tiles.waitingOnYou), ...(tiles.waitingOnYou ? { tone: 'down' as const } : {}), sub: tiles.waitingOnYou == null ? 'cards and questions not read' : `${noCard.length} say they wait on you, no card`,
      note: 'Needs you: cards and questions open on the platform that this line\'s items or session name. Items that say they wait on the Owner with no card the platform shows are listed apart, not counted.' },
    { id: 'trust', label: 'Measured by the system', value: open.length ? `${sys} of ${open.length}` : '–', fill: open.length ? sys / open.length : null, sub: `${measured.self} on the line's word · ${measured.none} on nothing · ledger written ${lastWrite ? `${agoText(lastWrite, now)} ago` : '–'}${lineNote && !('missing' in lineNote) && lineNote.stale ? ' · note older than the ledger' : ''}`,
      note: `Of the ${open.length} open items, those whose landing a reading, their commits or other lines' items measure; the rest rest on the line's own word or on nothing.` },
    { id: 'cost', label: 'Costs reported', value: handedOut.count == null ? '–' : String(costed), sub: `${handedOut.count == null ? 'tasks not read' : `of ${tasksAll.length} handed out`} · debt ${debt.count ?? 'not measured'}`,
      note: `Costs: each delivered task's cost is its receiver's own words, counted here and never summed. Debt: the entries of the debt register (agent-config/TECH_DEBT.md) in the line's domains.` },
  ]

  const lead = `${goalId ? `${short(goalId)} · ` : ''}scope ${tiles.scope} items · ${bar.unread ? `done share pending: ${bar.percentOf}` : bar.percent == null ? 'done share not served' : `${bar.percent}% done (${bar.percentOf})`}${bar.commits ? ` · ${bar.commits.done} of ${bar.commits.total} commits on PROD` : ''} · in progress ${tiles.inProgress} (overdue ${tiles.overdue}) · waiting ${tiles.waiting} (on you ${tiles.waitingOnYou ?? '–'}) · not started ${tiles.notStarted} · measured by the system ${measured.reading + measured.commits + measured.items} of ${open.length} open (reading ${measured.reading}, commits ${measured.commits}, other lines' items ${measured.items}), the line's own word ${measured.self}, nothing ${measured.none} · standards ${tiles.standards}`
  // Items with the same Work key read different states when one has commits listed by hand and the other only the key.
  const byKey = new Map<string, LedgerEntry[]>()
  for (const e of keyed) for (const k of e.work ?? []) byKey.set(k, [...(byKey.get(k) ?? []), e])
  const split = [...byKey].filter(([, es]) => es.some(e => e.status === 'unknown') && es.some(e => e.status !== 'unknown')).map(([k, es]) => `${k} (${es.map(e => short(e.id)).join(', ')})`)
  const inWindow = l.window_days ? `in the lineage's last ${l.window_days} days` : "in the lineage's recent window (its length is not served on this read)"
  const said = (entries: LedgerEntry[]) => words ? entries.filter(e => e.text).map(e => `${short(e.id)} (the line's own words): ${e.text}`) : []
  const sectionNotes: Record<PlanSectionId, string[]> = {
    'rounds': rounds ? [`Rounds of ${goalId ? short(goalId) : 'the goals together'}, from the ledger's rounds (GET /api/v1/agentrt/ledger/lines/${line}: each round's state from its start and end, the items that stayed in it and how they left: done, carried with where to, dropped, still open, taken out, in the round). A round's main number is how many of all its items are fully on PROD (every commit there), with the rest by part: partly on PROD, release nothing (on main is their end), no commit yet; the done share is the ledger's rule, said beside it. A past round: done of the items that stayed in it, and where the rest went. One round alone: round=R<n>; the candidates: round=next.`] : [],
    'verifying': [`Verifying: the ledger's delivered items with a bound reading short (verification verifying), by verify_due (delivered plus the standard's verify_after, else its expected_by; none last), the goal's whatever round is picked. Past verify_due with the standard unmet the ledger reads the verification overdue; the item stays done on its delivery. ${verifying == null ? 'Not served by this ledger yet: not measured.' : ''}`],
    'candidates': rounds ? [`Candidates: the ledger's open items in no round, under a goal some round lists (work under another goal is the line's standing work and stays where it is). Not counted in any round's numbers.`] : [],
    'backlog': [`Backlog: the ledger's backlog for the whole line (its open items in no round, not delivered, not dropped), whatever round or goal the page shows; the page counts none itself.`],
    'scorecard': [`Scorecard: one row per standard of the line, apart from its rounds; met is the ledger's judgement (a reading against its target, the audit's conclusion), never compared on the page.`],
    'goal': [
      ...(allRounds.length ? [`${scopeView.label}. Goal, then round: a goal run in rounds shows its rounds, and every section counts the picked round's items (round=R<n>, default the round going on); Whole line is every goal together, each with the round it is in now.`] : []),
      `Goal (the line's own words): ${theGoal ? `${short(theGoal.id)} ${theGoal.title}` : l.goal ?? 'none written'}`,
      ...(goalId ? [`Only ${short(goalId)}: the items, done items, decisions and standards whose parent is ${goalId}. All goals: drop goal= from the address.`] : goalList.length > 1 ? [`Goals: ${goalList.map(g => `${g.id} (${g.items} items)`).join(' · ')}; one alone: goal=<G id>.`] : []),
      ...(goalRows.length ? [`Goals of the plan: ${goalRows.map(g => `${g.id} ${g.items} items · ${g.bar.percent == null ? 'done –' : `${g.bar.percent}% done (${g.bar.percentOf})`}${g.bar.commits ? ` · ${g.bar.commits.done} of ${g.bar.commits.total} commits on PROD` : ''} · ${g.stuck ?? '–'} stuck · ${g.onOwner} on you`).join(' | ')}. The whole: ${composition}.`] : []),
      `Depends on: within the line ${deps.within.length ? deps.within.map(d => `${d.item} ← ${d.on}`).join(', ') : 'none'} · other lines ${deps.outward.length ? deps.outward.map(d => `${d.item} → ${d.on}`).join(', ') : 'none'} · handed in ${deps.inward.length ? deps.inward.map(d => `${d.item} (${d.from})`).join(', ') : 'none'} · above: ${deps.up}.`,
      `Measures: ${planMeasures.map(m => `${m.label} ${m.value} (${m.sub})`).join(' · ')}.`,
    ],
    'tiles': [
      ...(lineNote ? ['missing' in lineNote ? `Line's note: none shown (${lineNote.missing}). A line puts one with put_brief_note line=<seat>.` : `Line's note: the line's newest note (put_brief_note with line); ${NOTE_CAVEAT}${lineNote.stale ? ' Written before the ledger last changed for this line.' : ''}`] : []),
      ...(standardList.length ? [`Standards, read by the system: ${standardList.map(s => `${s.id} ${s.title}: ${s.text}${s.status ? ` (${s.status})` : ''}`).join(' · ')}`] : []),
      `Five states: done, in progress, waiting, overdue, not started. Not started counts ${by('unknown')} items whose Work key no commit ${inWindow} names (${NO_COMMIT}) and ${by('nokey')} with no Work key (the ledger's by_state); failed reads in progress, red.`,
      ...(split.length ? [`Items with the same Work key read different states: ${split.join('; ')}; reported to the ledger's line (approvals).`] : []),
      `Measured by: of the ${open.length} open items, ${measured.reading} cite a standard bound to a reading (it says whether they landed), ${measured.commits} are measured by their Work key's commits reaching PROD, ${measured.items} by the items of other lines that deliver them, ${measured.self} only by the line's own word on how (measure), ${measured.none} by nothing. ${servedBy ? "The ledger's measured_by." : "Read from the items' fields: this ledger serves no measured_by."}`,
      ...(delivered.length ? [`Delivered by other lines (their items' states and progress read as the item's own, one level deep): ${delivered.map(e => `${short(e.id)} ← ${deliveredByOf(e).map(d => `${d.line} ${d.items.join(', ')}`).join('; ')}`).join(' · ')}.`] : []),
      ...(goalId ? [cutByPlatform ? `Cut to ${short(goalId)} by the ledger (?parent=), with the goal's rollup.` : `Cut to ${short(goalId)} here, by each item's parent, through nested parents.`] : []),
      ...(bar.commits ? ['Two counts, apart: items done counts items (the ledger\'s rule below), an item only when all of it is done; work landed counts every commit the items name that has reached PROD, done items or not.'] : []),
      ...(r.rule ? [`Done share: ${r.rule}.`] : []),
    ],
    'stages': [`How far it got: of the items with commits (open, and the done items the ledger serves), how many have every commit on main; of those whose commits release, how many have every one on STG and on PROD. One commit left behind holds its item back. From each item's evidence (the lineage's place for each commit: not on main, on main, on PROD, applied, or on main with no release step); STG where a commit has not reached PROD from the lineage's reached[] (${'GET /api/v1/lineage'}, two days)${stages.stg.lineageRead ? '' : ': not read, so STG counts only commits already on PROD'}. Apart, never in a share: items whose commits release nothing (governance files of bifrost-trade-infra take effect on main), items with no commit measured by the line's word, items not started, items with a commit whose release step the ledger could not read (in neither STG nor PROD). The done count is the ledger's own rule, a different one: all of it on PROD and the line says no more is to come.${stages.doneCut ? ` The ledger serves ${stages.doneCut.served} of its ${stages.doneCut.total} done items; the stages count those.` : ''}`],
    'rhythm': [`Delivery rhythm: each item with a commit in the lineage's last two days, on one clock (Chicago); each commit a run from its own time to when it reached STG and PROD (the lineage's reached[]). "main" is the commit's own time: the lineage serves no time of reaching main. Open items with no commit in the window say why. Newest first.`],
    'needs-you': [
      ...said(ownerItems.concat(noCardItems)),
      `Waiting on you (Needs you, and the on you count): only what is open on the platform now: items whose request (approval:<n> or question:<n>) the ledger reads open, items whose named card is pending and not expired (${CARDS_PATH}), and the cards and questions the line's session has open. A card already executed, rejected, expired or withdrawn is not on you: its item stays in In progress with the card's state. An item that says it waits on the Owner with no card the platform shows (no number, not among its newest cards, or cards not read) is listed apart and not counted.${noCard.length ? ` ${noCard.length} such.` : ''}${seatSession == null ? ' The line sits no session in the roster: its own cards and questions are not matched.' : ''}${asksRead ? '' : ' Cards or questions not read here.'}${cards && !cards.ok ? ` Cards not read: ${cards.reason}.` : ''}`,
    ],
    'in-progress': [
      ...(stuck ? [`Where the open work waits: each in-progress item at its furthest-behind commit (the ledger's evidence: not on main, or on main and not on PROD), placed on STG when an STG deliverable runs it or a newer commit of main (${'GET /api/v1/delivery/released'}, ${'/delivery/unreleased'}), with how long it has waited there; a release stage names the release window (GET /api/v1/delivery/release-window). A commit no release carries (the ledger reads a bifrost-trade-infra commit of governance files only: agent-config/, scripts/, docs/) is placed by each host's shared checkout instead (GET /api/v1/agent/sessions/manifests), never on STG or PROD; one whose files were not read is not placed. Moved: an item written, changed or with a commit in the last 24h.`] : []),
      ...said(started.filter(e => !ownerItems.includes(e) && !noCardItems.includes(e))),
      ...(liveAsked ? [`Activity under each item: who is on it (the session of its newest commit whose Work trailer names its key, else the receiver of its open task letter) and its newest sign. Doing, waiting and not moving are the ledger's flow for the item (GET /api/v1/agentrt/ledger/lines/<line>, items[].flow); the doer's awake or asleep is the map's (GET /api/v1/catalog/workforce). An item with no commit in the last two days and no task letter says not measured, and which record is missing. The page asks again every ${LIVE_REFRESH_MS / 1000} seconds while open and in front.`] : []),
      `Changed: when the item's newest version was written, else its first write.${lastWrite ? ` The ledger was last written for this line ${agoText(lastWrite, now)} ago.` : ''}${words ? '' : ' Where each item stands, in the line\'s own words: add words=1.'}`,
    ],
    'now': !round3 ? [] : [`Now: no reply yet, from the records: task letters the line sent not read, delivered and not judged, read then quiet (the task read's stall); asks with no letter back in the last 48 hours (GET /api/v1/agentrt/letters, kind ask). What the round going on still lacks: its open items, each with where it stands. The line's note is the line's own words.`],
    'happening': !round3 ? [] : [`Happening now: the newest records on the line (the same records as Recent), newest first; nothing new, nothing added. Each item's own line is under In progress.`],
    'idle': !round3 ? [] : [`Who is idle and why: each side session of the line's team with its reason as GET /api/v1/agentrt/team-idle gives it, not judged again here. Waiting on CI and on the release window are not measured until that read serves them.`],
    'push': !round3 ? [] : [`Not moving: the round's open items and the line's task letters grouped by what holds them: a task letter read then quiet, another line the ledger names, nobody on it, no Work key; each group with where to start. Waiting on something that is moving (a release, a verdict) is listed apart.`],
    'recent': [`Recent: the last ${RECENT_HOURS} hours on the line, newest first, said by the system from the records: commits whose Work trailer names one of its items, with the session that stamped them, and when they reached STG and PROD (GET /api/v1/lineage, cached on the platform up to five minutes); its task letters and its sub-lines' sent, read, delivered and judged (GET /api/v1/agentrt/tasks); ledger items written. Summaries and titles are their writers' words. A delivery's unverified part is its deliverer's own words (the task read's unverified), shown beside the delivery and on its item.`],
    'not-started': [
      ...said(notStarted),
    ],
    'done': [
      ...said(done),
    ],
    'depends': [`Depends on: open items whose wait names another item of this line or another line's seat, items other lines deliver, and items handed in, from the ledger's own fields.`],
    'handed-out': [`Handed out: ${HANDOFF_WINDOW} Work keys match the task's work: context entry to ledger items; otherwise not tied to an item.`],
    'debt': [
      debt.reason ? `Debt: ${debt.reason}.` : `Debt: the entries of the register in the line's domains (GET /api/v1/agentrt/ledger/debt; ${debt.source ?? 'source not said'}), worst priority first; titles and fixes are the register's words. ${debt.oldest ?? 'No entries, so no oldest'} (oldest_id and oldest_days as the read gives them).`,
    ],
    'decisions': [
      ...said(l.decided ?? []),
    ],
    'changed': [
      changed.note,
      ...(days.length ? [daysText(days)] : []),
    ],
  }
  const sections = PLAN_SECTIONS.filter(id => part == null || part.includes(id)).map(id => ({
    id, rows: sectionRows[id] ?? [], notes: sectionNotes[id], ...(id === 'tiles' ? { lead } : {}),
  }))
  return {
    ...base, sections, rows: sections.flatMap(s => s.rows),
    ...(part == null || part.includes('tiles') ? { lead } : {}),
    plan: { kind: 'line', part, line, lastWrite, verifications: Array.isArray(read.data.verifications) ? read.data.verifications.map(x => ({ id: x.id.startsWith(`${line}/`) ? x.id.slice(line.length + 1) : x.id, title: x.title, verifies: (x.verifies ?? []).map(short), how: x.how ?? null, after: x.after ?? null, verifier: x.check?.verifier ?? x.owner ?? null, state: x.check?.state ?? null, due: x.check?.due ?? null, shortOf: (x.check?.short_of ?? []).map(short), waitingOn: (x.check?.waiting_on_delivery ?? []).map(short), implicit: !!x.implicit })) : null, goal: theGoal?.title ?? l.goal ?? null, goals: goalList, goalShown: goalId ? { id: short(goalId), all: `#brief?b=line-plan&line=${encodeURIComponent(line)}` } : null, scope: scopeView, round, standards: standardList, tiles, bar, measured, needsYou, noCard, inProgress, inProgressParts, stuck: stuck?.text ?? null, lineNote, notStarted: { noCommit: noCommitItems, noKey: noKeyItems }, done: { items: doneItems, total: doneTotal }, handedOut, recent, ...(round3 ? { now: { noReply, closing }, idle, push } : {}), rounds, verifying, observations, waits, stages, rhythm, debt, decisions: (l.decided ?? []).map(d => ({ title: d.title, when: d.since ? day(d.since) : null })), changed, measures: planMeasures, goalRows, composition, deps, handedItems, backlog, scorecard },
    notes: sections.flatMap(s => s.notes),
  }
}

/** The rounds as text-face rows: one per round (its state, main number, dates, what it handed on), then the picked
 *  round's items: done in it, then open in it with where each went or came from. */
function roundRows(r: PlanRounds): Cell[][] {
  const out: Cell[][] = [[{ text: `— Rounds (${r.cards.length} · showing ${r.picked})`, span: 5 }]]
  r.cards.forEach((c, i) => {
    out.push([{ text: c.title, sub: c.tag }, { text: c.main ? `${c.main.value} ${c.main.label}` : '–' }, { text: c.lines.join(' · ') || '–' }, c.dates ? { text: c.dates } : muted('–'), muted(i < r.links.length && r.links[i] ? `hands on ${r.links[i]}` : '–')])
  })
  if (r.pickedView) for (const g of r.pickedView.groups) {
    out.push([{ text: `  ${g.name}`, span: 5 }])
    for (const it of g.items) out.push([{ text: `    ${it.title}`, sub: it.id }, { text: it.status ?? '–' }, { text: it.note ?? '–' }, muted('–'), muted('–')])
  }
  return out
}

/** The stages as text-face rows: each stage's share and counts, why it falls short, the done share apart, and what the
 *  counts leave out. */
function stageRows(st: PlanStages, donePercent: number | null, donePair: RegExpExecArray | null): Cell[][] {
  // Each stage as its counts only: no share is worked out here (I41).
  const pct = (a: number, b: number) => (b ? `${a} of ${b}` : '–')
  const row = (name: string, c: PlanStages['main'], what: string): Cell[] => [
    { text: name }, { text: pct(c.items, c.of) }, { text: `${c.items} of ${c.of} items`, sub: what },
    muted(`${c.commits} of ${c.commitsOf} commits`), c.short.length ? { text: `short: ${c.short.join(', ')}`, tone: 'muted' as const } : muted('–'),
  ]
  const apart = (n: string[], what: string): Cell[][] => (n.length ? [[{ text: `${n.length} ${what}: ${n.join(', ')}`, span: 5, tone: 'muted' as const }]] : [])
  const out: Cell[][] = [
    [{ text: `— How far it got (${st.main.of ? `main ${pct(st.main.items, st.main.of)} · STG ${pct(st.stg.items, st.stg.of)} · PROD ${pct(st.prod.items, st.prod.of)}` : 'no item has a commit'})`, span: 5 }],
    ...(st.main.of ? [] : [...apart(st.noCommit, 'have no commits (measured by the line\'s word; in no stage)'), ...apart(st.notStarted, 'not started (in no stage)')]),
  ]
  if (!st.main.of) return out
  return [
    out[0],
    row('At main', st.main, 'items with commits'),
    row('At STG', st.stg, st.stg.lineageRead ? 'items whose commits release' : 'items whose commits release · STG beyond PROD not read'),
    row('At PROD', st.prod, 'items whose commits release'),
    [{ text: 'Done' }, { text: donePercent == null ? '–' : `${donePercent}%` }, { text: donePair ? `${donePair[1]} of ${donePair[2]} items` : '–', sub: "the ledger's rule: all of it on PROD and no more to come" }, muted('–'), muted('–')],
    ...apart(st.noRelease, 'release nothing (main is their end; counted at main, not in STG or PROD)'),
    ...apart(st.stepNotRead, 'not judged at STG or PROD: a commit\'s release step was not read (counted at main only)'),
    ...apart(st.noCommit, 'have no commits (measured by the line\'s word; in no stage)'),
    ...apart(st.notStarted, 'not started (in no stage)'),
  ]
}

/** Now's groups of what the round lacks, in the order that wants someone first (task m_01M943ZF6F). */
export const NOW_GROUPS = [
  { key: 'you', name: 'Waiting on you' },
  { key: 'idle', name: 'Nobody moving' },
  { key: 'waiting', name: 'Waiting on someone else' },
  { key: 'doing', name: 'Being done' },
  { key: 'not-started', name: 'Not started' },
] as const
export type NowGroupKey = (typeof NOW_GROUPS)[number]['key']
function nowGroupOf(i: PlanItem, onYou: boolean): NowGroupKey {
  if (onYou) return 'you'
  if (i.flow) return i.flow.kind === 'idle' ? 'idle' : i.flow.kind
  if (i.state === 'not started') return 'not-started'
  return i.state === 'waiting' ? 'waiting' : 'doing'
}
/** How long an ago text ("18h", "2d", "45m", "30s") is, in minutes; none reads 0 (sorted last). */
export function agoMinutes(ago: string | null | undefined): number {
  const m = /^(\d+(?:\.\d+)?)\s*(s|m|min|h|d)/.exec(ago ?? '')
  if (!m) return 0
  const n = Number(m[1])
  return m[2] === 's' ? n / 60 : m[2] === 'h' ? n * 60 : m[2] === 'd' ? n * 1440 : n
}

/** The line's plan block as line-plan draws it; the owed page reads its observations from the same view. */
// The two owed blocks read the same view; it is worked out once per set of reads (LAW-7).
const planBySources = new WeakMap<BriefSources, Block>()
export function linePlanOf(spec: BriefSpec, src: BriefSources): Block {
  const kept = planBySources.get(src)
  if (kept && kept.plan?.kind === 'line' && kept.plan.line === spec.line) return kept
  const b = linePlanBuilt(spec, src)
  planBySources.set(src, b)
  return b
}
function linePlanBuilt(spec: BriefSpec, src: BriefSources): Block {
  const b = linePlanFrom(spec, src)
  // plan-conclusion is worked out from this block's view, not from the reads: the Interface line rides on the view.
  if (b.plan?.kind !== 'line' || !spec.line) return { ...b, card: { id: 'line-plan', name: "A line's plan and progress", tab: 'Line plan', scope: spec.line ?? 'no line', at: null, every: '60 s', href: '#brief?b=line-plan', source: 'system', main: { value: '–', unit: '' }, say: spec.line ? (b.empty ?? 'the ledger was not read') : 'name a line: line=<seat id>', state: 'unmeasured', exceptions: [], chart: null, size: 's' } }
  const plan = { ...b.plan, iface: interfaceLine(src.capabilities, spec.line).text }
  // The block's own card (ADDING-A-BLOCK v2.0 step 4) is the plan's conclusion card, which says the same of the same
  // view: one place works it out. Its links stay on this line's plan page.
  const line = spec.line
  const page = `#brief?b=line-plan&line=${encodeURIComponent(line)}`
  const [conclusion] = planCards(plan, ['plan-conclusion'], { line, now: Date.now(), order: spec.order, full: () => page })
  return { ...b, plan, ...(conclusion ? { card: { ...conclusion, id: 'line-plan', name: "A line's plan and progress", tab: 'Line plan', href: page } } : {}) }
}

function linePlanFrom(spec: BriefSpec, src: BriefSources): Block {
  const seat = spec.line && src.seats?.ok ? src.seats.data.find(e => e.seat === spec.line) : undefined
  return linePlanBlock(spec.line, src.ledger, Date.now(), spec.words, src.cards, seat?.thread ? seat.thread.replace(/^thread:/, '') : null, ownerAsksOf(src), spec.goal, { ...(src.reach ? { reach: src.reach } : {}), ...(src.releaseWindow ? { window: src.releaseWindow } : {}), ...(src.lineNote ? { note: src.lineNote } : {}), ...(src.sessionManifests ? { sessions: src.sessionManifests } : {}), ...(src.lineage ? { lineage: src.lineage } : {}), ...(src.debt ? { debt: src.debt } : {}), ...(src.teamIdle ? { teamIdle: src.teamIdle } : {}), ...(src.unanswered ? { unanswered: src.unanswered } : {}), ...(src.workforce ? { workforce: src.workforce } : {}), ...(src.ledgerLines ? { lines: src.ledgerLines } : {}) }, src.tasks ?? (src.seats?.ok ? undefined : { ok: false, reason: src.seats && !src.seats.ok ? `roster: ${src.seats.reason}` : 'roster has not been read' }), spec.part, spec.round)
}

/** One line's plan page (Brief spec 3b). */
export const LINE_PLAN = blockModule({ ids: LINE_PLAN_BLOCKS, readings: noReadings(LINE_PLAN_BLOCKS), build: (_id, spec, src) => linePlanBuilt(spec, src), card: true })
