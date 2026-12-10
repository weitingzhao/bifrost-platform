import type { LedgerDelivery, LedgerFlow, LedgerScoreRow, LedgerVerification } from './lineBlocks'
import type { PlanWaits } from './waitGraph'
import type { NoReplyPart } from './noReply'
import type { IdleView } from './teamIdle'
import type { NotMoving } from './notMoving'
/*
 * The plan blocks' own drawing (line-plan, lines-plan), laid out by the progress-page standard (UI chief of staff,
 * 2026-12-04, v1): the same sections in the same order for every line, a section with nothing in it kept and saying
 * none or not measured. Every number is the system's (the ledger's rollup, each item's progress, the platform's cards
 * and questions); the line's own words are marked as such. This file holds the shapes and the bar; the blocks fill them.
 */

import type { HandedOut } from './handedOut'
import type { ItemActivity, ItemFlow, RecentRow } from './liveActivity'
import type { DebtView } from './lineDebt'
import type { ItemReach, PlanRhythm, PlanStages } from './deliveryStages'
import type { PlanRounds } from './planRounds'
import { sectionInfo } from './blockRegistry'

/** The five state words a plan says, in the order a person reads them. The ledger's unknown (no commit found) and an
 *  item with no Work key read "not started", with why beside them; failed reads "in progress", red. */
export const SEG_ORDER = ['ok', 'pending', 'boundary', 'warn', 'unknown'] as const
export type SegState = (typeof SEG_ORDER)[number]
export const SEG_LABEL: Record<SegState, string> = { ok: 'done', pending: 'in progress', boundary: 'waiting', warn: 'overdue', unknown: 'not started' }

export type PlanSeg = { state: SegState; label: string; count: number }

/** One bar: the items by state, the ledger's done share and what it counts, and the commits on PROD beside it. */
export type PlanBar = {
  segs: PlanSeg[]
  /** The ledger's percent_done (items done of items with evidence), null when it serves none. */
  percent: number | null
  /** What the percent counts, said once: "4 of 21 items with evidence". */
  percentOf: string
  commits: { done: number; total: number } | null
  /** Items whose state the ledger could not read yet (items-v3): no percent while any is. */
  unread?: number
  /** The rollup's delivery (I37): items_delivered of items_total, percent_delivered, left_ids; null: not served. */
  delivered?: { n: number; of: number; pct: number | null; left: string[]; /** Each left id with its title and delivery as served (null title: not found). */ items?: LeftItem[] } | null
}

/** What a bar says in place of its percent while items are not read yet. */
export const unreadText = (n: number): string => `${n} item${n === 1 ? '' : 's'} not read yet`

/** One row of a section. Text the line wrote is marked where it is drawn (where, blocked); the rest is the system's. */
export type PlanItem = {
  id: string
  /** The standards (S ids, short) the item says it moves. */
  standards?: string[]
  title: string
  work: string[]
  /** Other lines' items that deliver this one, by line; its state and progress are theirs. */
  deliveredBy: { line: string; items: string[] }[]
  /** One of the five state words. */
  state: string
  /** Why the state reads so, when it needs saying ("no commit found", "no Work key", "failed: …"). */
  stateWhy: string | null
  /** Commits on PROD of the item's commits, when the ledger serves them. */
  progress: { done: number; total: number } | null
  /** Where it stands, in the line's own words (the item's text). */
  where: string | null
  /** What it waits on (the line's words), and the card's platform state under it. */
  blocked: string | null
  blockedSub: string | null
  /** Red: waits on the Owner with the card pending or unread, overdue, or failed. */
  red: boolean
  due: string | null
  overdue: boolean
  /** When its wait or due date runs out (ISO, untilOf), and what it waits on in the line's words; null: not written. */
  until?: string | null
  waitingOn?: string | null
  /** Whom the wait names as ids (the ledger's wait.on: seat ids, or <line>/I<n>); absent: the line wrote none. */
  waitOn?: string[]
  /** Verification verifying: delivered, a reading short before its verify_due; not one of the round's items to push. */
  shipped?: boolean
  verifyDue?: string | null
  /** Delivered, and its reading still short past verify_due (verification overdue): it needs a push again. */
  verifyOverdue?: boolean
  /** When the audit accepted it (the ledger's accepted_at); null: not accepted yet; absent: not served. */
  acceptedAt?: string | null
  /** The ledger's own state word (ok, pending, warn, fail, ...), for the marks that follow it. */
  ledgerStatus?: string
  /** Who wrote its wait as it stands, and when (the ledger's wait_said); absent: not served. */
  waitSaid?: { at: string; by: string | null }
  /** "11h ago": its newest version, else its first write; the dates on hover. */
  changed: string | null
  changedTitle: string | null
  /** What says this item landed (the ledger's measured_by): a standard's reading, its commits reaching PROD, only the
   *  line's own word, or nothing. */
  /** Where its commits wait (ready / main / STG) and for how long, from the delivery reads; late past a day. */
  stage: { text: string; late: boolean; title?: string } | null
  /** The round it came over from, while it is in the round it was carried to ("from R1"). */
  fromRound?: { text: string; title: string } | null
  measure: 'reading' | 'commits' | 'items' | 'self' | 'none'
  /** The ledger's measured_by as served (measure above infers one for a ledger that serves none). */
  measuredBy?: 'reading' | 'commits' | 'items' | 'self' | 'none'
  /** The ledger's delivery and verification as served (I37); absent: a ledger before them. */
  delivery?: LedgerDelivery
  verification?: LedgerVerification
  /** Who is on it and when it last moved (started items only); null for the rest. */
  activity: ItemActivity | null
  /** Doing, waiting on something named, or not moving (started items, live reads only). */
  flow: ItemFlow | null
  /** The ledger's flow as served: what holds the item and why it wants someone today; absent: not served. */
  ledgerFlow?: LedgerFlow
  /** What deliveries of its task letters left unverified, each in its deliverer's own words. */
  unverified: { task: string; by: string; text: string }[]
  /** Its commits through main, STG and PROD (null: no commit names it). */
  reach?: ItemReach | null
}

/** One thing waiting on the Owner: what, which card or question and its state on the platform, how long. */
export type PlanAsk = { what: string; ref: string; state: string; waited: string | null; red: boolean }

export type PlanStandard = { id: string; title: string; text: string; status: string | null }

/** One day of the ledger's daily[] (Chicago date): commits that first reached PROD, items finished, versions written. */
export type PlanDay = { day: string; commits: number; done: number; written: number }

export type LedgerDay = { day: string; commits_reached_prod?: number; items_done?: number; entries_written?: number }

export const daysOf = (d: LedgerDay[] | undefined): PlanDay[] =>
  (d ?? []).map(x => ({ day: x.day, commits: x.commits_reached_prod ?? 0, done: x.items_done ?? 0, written: x.entries_written ?? 0 }))

/** The numbers on the first screen: the scope, then in progress (overdue among them), waiting (on the Owner among
 *  them; null when the platform's cards and questions were not read) and not started. Standards sit below. */
export type PlanTiles = { scope: number; inProgress: number; overdue: number; waiting: number; waitingOnYou: number | null; notStarted: number; standards: number }

/** One of the line's goals, with how many items sit under it and the address that shows only those. */
export type PlanGoal = { id: string; title: string; /** Its short name beside its id in the goal switch. */ short: string; items: number; href: string; /** The round it is in now ("R2 now"), or "not run in rounds" on a line that runs rounds. */ round?: string; /** The ledger reads it closed or archived: it goes under Earlier, never judged by the page. */ closed?: boolean; /** The audit's newest conclusion on it (its evidence of kind audit, 8-4-cadence/I8): the verdict word as the audit writes it (达到, 部分, 没达到, 没核), when, the conclusion's artifact; absent: never audited. */ audit?: { verdict: string; at: string | null; ref: string | null } }

/** Addressable sections, always in the progress-page standard's order. */
export const PLAN_SECTIONS = ['rounds', 'goal', 'now', 'tiles', 'stages', 'rhythm', 'happening', 'idle', 'push', 'needs-you', 'in-progress', 'recent', 'not-started', 'candidates', 'backlog', 'scorecard', 'verifying', 'done', 'handed-out', 'depends', 'debt', 'decisions', 'changed'] as const
export type PlanSectionId = (typeof PLAN_SECTIONS)[number]

/** One of the eight measures a plan is read by (UI chief of staff's plan-page layout, 2026-12-04 §一): a main number,
 *  a second one, and how it is measured (shown behind the tile's i, never in the body). value "–" with the sub saying
 *  what is not read or not measured. */
export type PlanMeasureId = 'scope' | 'done' | 'time' | 'flow' | 'deps' | 'owner' | 'trust' | 'cost'
/** fill: the share drawn on the tile's bottom bar (0–1); null draws an empty track, and a value of '–' a dashed line (not measured). */
export type PlanMeasure = { id: PlanMeasureId; label: string; value: string; sub: string; tone?: 'down'; note: string; fill?: number | null }

/** A goal as the plan's next layer (§六): its share of the plan's items, its own bar and landed commits, how many of
 *  its open items are stuck (waiting, overdue, failed) and how many wait on the Owner. The row of items under no goal
 *  has id "no goal" and no address. */
export type PlanGoalRow = { id: string; title: string; href: string | null; items: number; share: number; bar: PlanBar; /** The goal rollup's boundary, warn and fail; null: no rollup served. */ stuck: number | null; onOwner: number; round?: string; closed?: boolean }

/** What the plan depends on and what depends on it (§六 3), from the ledger's own fields. */
export type PlanDeps = {
  /** Open items whose wait names another item or goal of this line. */
  within: { item: string; on: string }[]
  /** Open items that wait on another line's seat, or that other lines' items deliver. */
  outward: { item: string; on: string }[]
  /** Other lines' items handed to this line. */
  inward: { item: string; from: string }[]
  /** The goal above the plan, or why none. */
  up: string
}

export type LinePlanView = {
  kind: 'line'
  /** The conclusion format v1's Interface line for this line (capabilityBlocks.interfaceLine), set where the block is built from its reads. */
  iface?: string
  /** null or absent keeps every section; an empty list keeps none. */
  part?: PlanSectionId[] | null
  line: string
  /** When the ledger was last written for this line (its newest version), else null. */
  lastWrite: string | null
  goal: string | null
  /** The line's goals (G1, G2…) to show one at a time; the one shown, when the address named one (goal=G2). */
  goals: PlanGoal[]
  goalShown: { id: string; all: string } | null
  /** What the page counts, said in words ("G2 · R2, the round going on · 11 items"); null on a line with no rounds. */
  /** The one line that says what the page counts ("Showing G2 › R2 · the round going on · 12 items"). */
  scope?: { label: string; /** G2 › R2, Whole line: what the cards name as their scope. */ where?: string } | null
  /** The address's round= (R1, all, next), kept on every link the page makes; null: the default round. */
  round?: string | null
  standards: PlanStandard[]
  tiles: PlanTiles
  bar: PlanBar
  /** The open items by what measures their landing: the system (a reading, commits), the line's word, nothing. */
  measured: { reading: number; commits: number; items: number; self: number; none: number }
  /** Only what is open on the platform now; its length is tiles.waitingOnYou. */
  needsYou: PlanAsk[]
  /** Items that say they wait on the Owner with no card the platform shows: apart, not counted as on him. */
  noCard: PlanAsk[]
  /** Started items not in Needs you or noCard, and how many of them are in progress (overdue, failed) and waiting. */
  inProgress: PlanItem[]
  inProgressParts: { inProgress: number; waiting: number; flow: { doing: number; waiting: number; idle: number } | null }
  /** One line on top: what moved in the last day and what of the open work waits on landing or release, by stage; null when the delivery reads were not asked. */
  stuck: string | null
  /** The line's newest note on top (its byline, words, stale once the ledger changed after it), why none, or null when not read. */
  lineNote: { byline: string; text: string; /** When it was written. */ at?: string; stale: boolean; caveat: string } | { missing: string } | null
  /** Not started, apart: a Work key no commit names yet, and no Work key at all. */
  notStarted: { noCommit: PlanItem[]; noKey: PlanItem[] }
  done: { items: PlanItem[]; total: number }
  /** Work the line sent to others, grouped by the ledger items its Work keys name. */
  handedOut: HandedOut
  /** The line's tech debt from the register, or why it is not shown. */
  debt: DebtView
  decisions: { title: string; when: string | null }[]
  /** Each day's moves as the ledger serves them (days empty when it serves none), and what they count or why not. */
  changed: { days: PlanDay[]; note: string }
  /** The eight measures, in the layout's order. */
  measures: PlanMeasure[]
  /** The goals with their share and progress, on the whole-line page of a line with goals; empty otherwise. */
  goalRows: PlanGoalRow[]
  /** How the whole plan's done share is made of its goals' ("6 of 18 = G1 1 of 8 + G2 5 of 10"), or null. */
  composition: string | null
  deps: PlanDeps
  /** The line's items handed to other lines (the ledger's handed_out). */
  handedItems: { id: string; title: string; to: string; at: string | null }[]
  /** The last day on the line, newest first, and why part of it is not read. */
  recent: { rows: RecentRow[]; reason: string | null }
  /** Round 3 (LANE-FACE3-NOW): what was sent and got no reply, and what the round going on still lacks (its open items). */
  now?: { noReply: NoReplyPart[]; closing: {
    round: string | null; items: PlanItem[]; conditions: PlanCondition[]
    /** The round's expected close (the line's word in the ledger), and whether the ledger serves items' stage. */
    expectedClose?: string | null; stageServed?: boolean
    /** A past round picked: its standards as they stand now and when it closed; Closes when reads it (impl-brief §8). */
    past?: { id: string; started?: string | null; ended: string | null; conditions: PlanCondition[]
      /** The round's items that move none of its standards, each with how it left the round. */
      items?: MovingFacts[]; ledger?: RoundDelivery | null } | null
    /** The round going on as the ledger counts its delivery (I37); null: no round, or not served. */
    ledger?: RoundDelivery | null
    /** When the round going on started (its timeline's left end). */
    started?: string | null
    /** What the round lacks, by state (lineBlocks NOW_GROUPS order), longest stopped first; empty groups left out. */
    groups: { key: string; name: string; items: PlanItem[] }[]
    /** When the page worked this out, and how often it does again while open (null: not live). */
    at: string; everySeconds: number | null
  } }
  /** Who of the line's team is idle and why, as the coordination read says. */
  idle?: IdleView
  /** What is not moving, grouped by what holds it. */
  push?: NotMoving
  /** How far the work got through main, STG and PROD, by item; and when each commit passed them. */
  /** The line's rounds; null for a line that writes none (its page is as before). */
  rounds: PlanRounds | null
  /** Shipped items waiting on a reading, by verify_due, the goal's whatever round is picked; null: not served yet. */
  verifying?: PlanVerifying[] | null
  /** The line's verifications as the ledger serves them (null: not served): written while planning, checked after delivery. */
  verifications?: PlanVerification[] | null
  /** Every standard the goal's (or line's) rounds name, each as its latest round reads it now and the round it is named
   *  in: the Observations card; the same whatever round the page shows. null: no rounds. */
  observations?: (PlanCondition & { round: string })[] | null
  /** This line's part of the wait graph; null while the all-lines ledger was not read. */
  waits?: PlanWaits | null
  stages: PlanStages
  rhythm: PlanRhythm
  /** The line's Backlog as the ledger serves it (count, its items as rows, ids not among the open items read); null: not served. */
  backlog?: { count: number; items: PlanItem[]; unread: string[] } | null
  /** The line's scorecard as the ledger serves it, ids short; null: not served. */
  scorecard?: LedgerScoreRow[] | null
}

/** Each section's name and what it answers: the head of a section shown alone and its "only this" link. Kept in the
 *  block registry (console/ui-blocks.json, product plan), which the skill catalog reads too. The sections that are no
 *  longer blocks of their own (plan page step 6: drawn now as the full forms of the cards' blocks) keep theirs here. */
const PART_INFO: Partial<Record<PlanSectionId, { name: string; answers: string }>> = {
  'now': { name: 'Now', answers: "What was sent and is still open, what got no answer, how the round closes, and the line's note" },
  'push': { name: 'Not moving', answers: 'What is not moving, grouped by what holds it, where to start, and a letter to send from the page' },
  'tiles': { name: 'At a glance', answers: "How far the plan is, by the ledger's rule, and the eight measures" },
  'stages': { name: 'How far it got', answers: 'Of the items with commits, how many have all of them on main, on STG and on PROD' },
  'in-progress': { name: 'In progress', answers: 'What is being done, who is on it and when it last moved' },
  'recent': { name: 'Recent', answers: 'What happened on the line in the last 24 hours' },
  'not-started': { name: 'Not started', answers: 'Items no commit names yet, and items with no Work key' },
  'done': { name: 'Done', answers: 'Items the system reads done' },
  'backlog': { name: 'Backlog', answers: "The line's open items in no round, not delivered and not dropped, as the ledger serves them" },
  'scorecard': { name: 'Scorecard', answers: "The line's standards, each score against its target and whether the ledger judges it met" },
}
const REGISTERED = sectionInfo('plan', PLAN_SECTIONS)
export const SECTION_INFO = Object.fromEntries(PLAN_SECTIONS.map(s => [s, REGISTERED[s].answers ? REGISTERED[s] : PART_INFO[s] ?? REGISTERED[s]])) as typeof REGISTERED

export type LinesPlanRow = { id: string; goal: string | null; bar: PlanBar; waiting: number | null; overdue: number; lastWrite: string | null; href: string }

export type LinesPlanView = { kind: 'lines'; goal: string | null; total: PlanBar; lines: LinesPlanRow[]; changed?: { days: PlanDay[]; note: string } }

export type PlanView = LinePlanView | LinesPlanView

/** One close condition of the round going on: a standard it names, with its state now from its reading. */
/** One item that moves a standard, as the ledger serves it (the line's own, or another line's from the standard's items):
 *  what the punch list and the observations read, whatever round the page shows. */
export type MovingFacts = {
  id: string; line: string | null; title: string; status: string
  /** On PROD: done, or its verification verifying or overdue. */
  shipped: boolean; verifyDue: string | null; overdue: boolean
  /** When the audit accepted it (accepted_at); null: not yet; absent: the ledger does not serve it. */
  acceptedAt?: string | null
  /** The ledger's measured_by as served (never inferred here); absent: not served. */
  measuredBy?: 'reading' | 'commits' | 'items' | 'self' | 'none'
  /** The ledger's delivery as served (I37): the Delivered card ticks and counts by it alone; absent: not served. */
  delivery?: LedgerDelivery
  until: string | null; waitingOn: string | null; progress: { done: number; total: number } | null
  /** Every commit so far is on PROD and the line says more is to come (the ledger's status_reason "(more)"): what is
   *  still owed, from its wait or text. Absent: not that case. */
  more?: string
  /** Every commit of its own is on PROD and it waits on items other lines deliver (the ledger's delivered_by, status
   *  not ok): those items' ids. Absent: not that case. */
  waitsOn?: string[]
  /** Whom its wait names as ids (the ledger's wait.on). */
  waitOn?: string[]
  /** The items not done yet that deliver it (the ledger's delivered_by), whatever its own commits read. */
  by?: string[]
  /** The audit concluded it short of reached, and where its conclusion is. Absent: no such conclusion. */
  audit?: { verdict: 'partly' | 'not met'; ref: string | null }
  /** A past round's item: how it left that round (its stay's outcome, and the round it was carried to). null: the
   *  ledger serves no stay of it in that round. Absent: not a past round's item. */
  left?: { outcome: string; to: string | null } | null
}
/** An item the rollup leaves undelivered (left_ids), with what the ledger serves of it; null: not served. */
export type LeftItem = { id: string; title: string | null; delivery: { delivered: boolean; delivered_at?: string; why?: string } | null; until: string | null; waitingOn: string | null; /** Its first commit; null: none. */ begun?: string | null; /** When it was written. */ since?: string | null; progress?: { done: number; total: number } | null }
/** A round's delivery as the ledger counts it (I37): items_delivered of items_total, percent_delivered, the ids not
 *  delivered (left_ids, full ids), ready_to_close, the items not read yet (items_unread: while any is, the page says
 *  reading, I41), and every item in it now with its delivery; null numbers: the rollup does not serve them. */
export type RoundDelivery = { delivered: number | null; total: number | null; pct?: number | null; unread?: number; left: string[]; ready: boolean | null; members: MovingFacts[] }
export type PlanCondition = { id: string; title: string | null; status: string; reason: string; value: number | null; target: number | null; /** Each item in movedBy, as served. */ facts?: MovingFacts[]; /** Items whose standards name it, open first. */ movedBy?: string[]; /** Of those, the ones the ledger reads closed. */ closedBy?: string[]; /** The standard's expected date and the round it was put off to (the ledger's, when written). */ expectedBy?: string | null; deferredTo?: string | null }
/** A verification: what it checks (items), how (reading, audit or self), how long after delivery, who checks, and its state
 *  as the ledger computes it (waiting_delivery, not_due, verifying, passed, short, overdue). */
export type PlanVerification = { id: string; title: string; verifies: string[]; how: string | null; after: string | null; verifier: string | null; state: string | null; due: string | null; shortOf: string[]; waitingOn: string[]; implicit: boolean }

export type PlanVerifying = { id: string; title: string; round: string | null; shippedAt: string | null; verifyDue: string | null; reason: string; standards: string[]; /** Past verify_due with its standard unmet: the ledger's verification reads overdue. */ warn: boolean }

export type Rollup = {
  items_done?: number
  items_open?: number
  items_unknown?: number
  /** Items whose state was not read on this page yet (the lineage not built after a release): neither done nor open, and no percent_done while any is (items-v3). */
  items_unread?: number
  /** Items read delivered while their commits were not all read: their status is not this read's. */
  items_counts_unread?: number
  /** Unknown items that name what measures them: not started, counted as 0 done (items-v2). */
  items_not_started?: number
  /** What percent_done is counted of: done, open and not started. */
  items_counted?: number
  /** Every item the rollup sums, unmeasured ones included (items-v2). */
  items_total?: number
  by_state?: Partial<Record<string, number>>
  /** Items delivered (commits alone) of items_total, and the ones not delivered: what the plan page counts (I37). */
  items_delivered?: number
  percent_delivered?: number | null
  left_ids?: string[]
  commits_done?: number
  commits_total?: number
  percent_done?: number
  rule?: string
}

/** The ledger's states folded into the five words: failed counts as in progress; no commit found and no Work key
 *  (nokey, counted by the block) as not started. */
export function foldStates(by: Partial<Record<string, number>>): Record<SegState, number> {
  const n = (k: string) => by[k] ?? 0
  return { ok: n('ok'), pending: n('pending') + n('fail'), boundary: n('boundary'), warn: n('warn'), unknown: n('unknown') + n('nokey') }
}

/** A bar from the ledger's rollup; when it serves no by_state, the block's own counts. */
export function barOf(r: Rollup | undefined, counted: Partial<Record<string, number>> = {}): PlanBar {
  const by = foldStates(r?.by_state ?? counted)
  const segs = SEG_ORDER.map(state => ({ state, label: SEG_LABEL[state], count: by[state] })).filter(s => s.count > 0)
  const done = r?.items_done ?? by.ok
  const evidenced = done + (r?.items_open ?? 0)
  // The percent's denominator is items_counted; the items nothing measures are the rest
  // of items_total, said apart. Writing items_total as the denominator read "7 of 20" beside 38.9% (7 of 18), 2026-12-05.
  const total = typeof r?.items_total === 'number' && r.items_total > 0 ? r.items_total : null
  const countedOf = r?.items_counted ?? null
  const unread = r?.items_unread ?? 0
  const delivered = typeof r?.items_delivered === 'number' && typeof r?.items_total === 'number'
    ? { n: r.items_delivered, of: r.items_total, pct: typeof r.percent_delivered === 'number' ? r.percent_delivered : null, left: r.left_ids ?? [] } : null
  if (unread > 0) return { segs, percent: null, percentOf: unreadText(unread), commits: null, unread, delivered }
  return {
    segs, delivered,
    percent: typeof r?.percent_done === 'number' ? r.percent_done : null,
    percentOf: countedOf != null && total != null ? `${done} of ${countedOf} counted${total > countedOf ? ` · ${total - countedOf} not counted` : ''}` : total != null ? `${done} of ${total} items` : `${done} of ${evidenced} items with evidence`,
    commits: typeof r?.commits_done === 'number' && typeof r?.commits_total === 'number' && r.commits_total > 0 ? { done: r.commits_done, total: r.commits_total } : null,
  }
}

/** A bar said in one line for the text face: "19% done (4 of 21 items with evidence) · done 4 · in progress 13 …". */
export function barText(b: PlanBar): string {
  const pct = b.unread ? `done share pending: ${b.percentOf}` : b.percent == null ? 'done share not served' : `${b.percent}% done (${b.percentOf})`
  const segs = b.segs.map(s => `${s.label} ${s.count}`).join(' · ')
  const commits = b.commits ? ` · ${b.commits.done} of ${b.commits.total} commits on PROD` : ''
  return `${pct}${segs ? ` · ${segs}` : ''}${commits}`
}

/** The days said in one line for the text face. */
export const daysText = (days: PlanDay[]): string =>
  `By day (commits reached PROD / items done / versions written): ${days.map(d => `${d.day.slice(5)} ${d.commits}/${d.done}/${d.written}`).join(' · ')}`


