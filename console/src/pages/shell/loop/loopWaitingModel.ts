import type { ApprovalItem } from '@/api/approvals'
import type { Question } from '@/api/questions'
import { approvalHref, questionHref } from '@/lib/shell/consoleRoutes'
import type { HandledRow } from '@/pages/shell/needs-you/needsYouGroups'
import type { StatusWord } from '@bifrost/ui'
import { waitTone, type NeedsYouCount, type WaitTone } from '@/pages/shell/needs-you/needsYouModel'
import { ago } from '@/pages/shell/progress/attemptActionWords'
import type { WaitingItem } from '@/pages/shell/needs-you/mergedNeedsYou'
import { approvalKind, questionKind } from '@/pages/shell/needs-you/ticketKind'
import { openQuestionItem } from '@/pages/shell/needs-you/mergedNeedsYou'
import type { OwnerRow } from '@/pages/shell/owner/ownerModel'
import type { OwnerConsoleData } from '@/pages/shell/owner/useOwnerConsole'

/*
 * Everything waiting on the Owner, in one list, grouped by the segment of the loop it comes from, each row with the
 * tags that say what kind it is. The groups
 * and tags come from fields the records already carry: track and action (a change of law or a daily action),
 * owner_class (one of the six that stay the Owner's, hardware, no way back), tier, environment, drill.
 */

export type WaitingSegment = 'laws' | 'plan' | 'work' | 'platform' | 'hands'

/** The groups always shown, in the loop's order, zero included, so the Owner knows where each kind will appear. */
export const SEGMENT_ORDER: readonly WaitingSegment[] = ['laws', 'plan', 'work', 'platform', 'hands']

/** What appears in each group, and how it is done. */
export const SEGMENT_WHAT: Record<WaitingSegment, string> = {
  laws: 'Changes of law: open one to approve or reject it.',
  plan: 'Questions to answer and agent cards: open one to act on it.',
  work: 'Releases and syncs to approve: open one to approve or reject it.',
  platform: 'Cluster, machine and command cards to approve: open one to approve or reject it.',
  hands: 'What only you can do, outside the system.',
}

export const SEGMENT_TITLE: Record<WaitingSegment, string> = {
  laws: 'Laws',
  plan: 'Plan',
  work: 'Release',
  platform: 'Platform',
  hands: 'Your hands',
}

export type WaitingTagTone = 'owner' | 'level' | 'env' | 'how' | 'muted'
export type WaitingTag = { text: string; tone: WaitingTagTone; title?: string }
/** action: the one thing to press, as a verb (Approve or reject, Answer…); tags only describe. */
export type WaitingRow = { id: string; segment: WaitingSegment; title: string; href: string; action: string; tags: WaitingTag[]; since?: string; note?: string }

/** The six classes that stay the Owner's (OWNER_LAW H1-H6), and the two other kinds a card may claim. */
export const OWNER_CLASS: Record<string, string> = {
  H1: 'Money', H2: 'Secrets', H3: 'Data change', H4: 'Trade PROD', H5: 'Trust root', H6: 'Auto mode',
  HW: 'Hardware', NR: 'No way back',
}

/**
 * A card's segment: a law card goes to Laws; an action the delivery domain owns (the actions catalogue's domain:
 * build, ship, roll back) goes to Work; the rest to Platform. With the catalogue unread, every non-law card is Platform.
 */
export function approvalSegment(item: Pick<ApprovalItem, 'action' | 'track'>, domains?: ReadonlyMap<string, string> | null): WaitingSegment {
  if (approvalKind(item) === 'law') return 'laws'
  if (domains?.get(item.action) === 'delivery') return 'work'
  return 'platform'
}

const HOW: Record<'decide' | 'terminal' | 'check', string> = { decide: 'Approve or reject', terminal: 'Run it', check: 'Check the result' }

export function approvalTags(item: ApprovalItem): WaitingTag[] {
  const tags: WaitingTag[] = []
  const cls = item.owner_class?.trim()
  if (cls) tags.push({ text: OWNER_CLASS[cls] ?? cls, tone: 'owner', title: `Owner class ${cls}` })
  if (item.track === 'law') tags.push({ text: 'Change of law', tone: 'owner' })
  if (item.tier) tags.push({ text: `Level ${item.tier}`, tone: 'level' })
  if (item.env) tags.push({ text: item.env.toUpperCase(), tone: 'env' })
  if (item.drill) tags.push({ text: 'Drill', tone: 'muted' })
  return tags
}

export function questionRow(q: Question): WaitingRow {
  const item = openQuestionItem(q)
  const { kind } = questionKind(q)
  return { id: q.id, segment: kind === 'law' ? 'laws' : 'plan', title: item.title, href: item.href, action: 'Answer',
    tags: [{ text: 'Question', tone: 'level' }, ...(kind === 'law' ? [{ text: 'Change of law', tone: 'owner' as const }] : [])],
    note: item.instruction }
}

/** Runtime items are the plan's agent cards. */
export function runtimeRow(item: WaitingItem): WaitingRow {
  return { id: item.id, segment: 'plan', title: item.title, href: item.href, since: item.since, action: 'Open',
    tags: [{ text: 'Agent card', tone: 'level' }], note: item.instruction }
}

export function handsRow(row: OwnerRow): WaitingRow {
  return { id: row.id, segment: 'hands', title: row.title, href: row.href ?? '#command', since: row.since, action: row.action ?? 'Open',
    tags: [{ text: 'Only you can do it', tone: 'owner' }], note: row.detail }
}

export type WaitingInput = {
  decide: readonly ApprovalItem[]
  terminal: readonly ApprovalItem[]
  check: readonly ApprovalItem[]
  openQuestions: readonly Question[]
  runtimeItems: readonly WaitingItem[]
  hands: readonly OwnerRow[]
  /** Each action's owning domain from the actions catalogue; null while unread. */
  domains?: ReadonlyMap<string, string> | null
}

export function waitingRows(input: WaitingInput): WaitingRow[] {
  const approvals = (['decide', 'terminal', 'check'] as const).flatMap(how => input[how].map(item => ({
    id: item.id, segment: approvalSegment(item, input.domains), title: item.summary || item.action, href: approvalHref(item.id), action: HOW[how],
    since: item.created_at, tags: approvalTags(item), note: item.reason || undefined,
  }) satisfies WaitingRow))
  return [...approvals, ...input.openQuestions.map(questionRow), ...input.runtimeItems.map(runtimeRow), ...input.hands.map(handsRow)]
}

/** The rows by segment, in the loop's order; every group is there, empty ones too. */
export function groupWaiting(rows: readonly WaitingRow[]): { segment: WaitingSegment; rows: WaitingRow[] }[] {
  return SEGMENT_ORDER.map(segment => ({ segment, rows: rows.filter(r => r.segment === segment) }))
}

/** The figure's segments: Results stands for platform and runs; your hands are on no segment. */
const FIGURE: Partial<Record<WaitingSegment, string>> = { laws: 'laws', plan: 'plan', work: 'work', platform: 'payload' }

export function loopCounts(rows: readonly WaitingRow[]): Partial<Record<string, number>> {
  const out: Partial<Record<string, number>> = {}
  for (const r of rows) { const at = FIGURE[r.segment]; if (at) out[at] = (out[at] ?? 0) + 1 }
  return out
}

/** Every row waiting on the Owner, from the Console's reads. */
export function loopWaitingRows(data: OwnerConsoleData): WaitingRow[] {
  const { needsYou, alerts } = data
  return waitingRows({
    decide: needsYou.decide, terminal: needsYou.terminal, check: needsYou.check,
    openQuestions: needsYou.openQuestions, runtimeItems: needsYou.runtimeItems,
    // Threads gone quiet are not the Owner's to do (the coordinator checks them): they show under For your info,
    // so nothing here counts them and the figure's Crew and Audit carry no number.
    hands: alerts?.yours ?? [], domains: data.actionDomains,
  })
}



/** What the Owner decided recently, by the same segments (agent threads are not his decisions). */
export type DecidedRow = { id: string; segment: WaitingSegment; title: string; line: string; href: string; at: number }

export function decidedRows(recent: readonly HandledRow[], domains?: ReadonlyMap<string, string> | null): DecidedRow[] {
  return recent.flatMap((r): DecidedRow[] => r.kind === 'approval'
    ? [{ id: r.item.id, segment: approvalSegment(r.item, domains), title: r.item.summary || r.item.action, line: r.line, href: approvalHref(r.item.id), at: r.at }]
    : r.kind === 'question' ? [{ id: r.id, segment: 'plan', title: r.line, line: '', href: questionHref(r.id), at: r.at }] : [])
}

/** The worst wait in a group: an item waiting long turns the group's number amber, then red. */
export function groupTone(rows: readonly WaitingRow[], now: number): WaitTone {
  let worst: WaitTone = 'normal'
  for (const r of rows) {
    const t = r.since ? waitTone(r.since, now) : 'normal'
    if (t === 'red') return 'red'
    if (t === 'yellow') worst = 'yellow'
  }
  return worst
}

/** A count's colour: anything waiting is amber; two weeks old, red. Nothing waiting shows no number. */
export const COUNT_COLOR: Record<WaitTone, string> = { normal: 'var(--color-warning)', yellow: 'var(--color-warning)', red: 'var(--color-danger)' }

/** The figure's colour per segment, from the oldest item waiting there. */
export function loopColors(rows: readonly WaitingRow[], now: number): Partial<Record<string, string>> {
  const out: Partial<Record<string, string>> = {}
  for (const seg of SEGMENT_ORDER) {
    const at = FIGURE[seg]
    const mine = rows.filter(r => r.segment === seg)
    if (at && mine.length > 0) out[at] = COUNT_COLOR[groupTone(mine, now)]
  }
  return out
}

/** A group's wait in the four status words: anything waiting is degraded; two weeks old, failing. */
export const WAIT_WORD: Record<WaitTone, StatusWord> = { normal: 'degraded', yellow: 'degraded', red: 'failing' }

export type OverviewCause = { key: string; status: StatusWord; text: string }
export type OverviewAnswer = { answer: string; status: StatusWord; loading: boolean; causes: OverviewCause[] }

/**
 * Overview's one answer (layout rules v0): how much waits on the Owner, worst group first in loop order. A short or
 * failed read is a cause and keeps the answer from ok: nothing read is not nothing waiting.
 */
export function overviewAnswer(rows: readonly WaitingRow[], count: NeedsYouCount, alertsError: string | null, now: number): OverviewAnswer {
  const causes: OverviewCause[] = groupWaiting(rows).filter(g => g.rows.length > 0).map(g => {
    const oldest = g.rows.map(r => r.since).filter((s): s is string => !!s).sort()[0]
    return { key: g.segment, status: WAIT_WORD[groupTone(g.rows, now)], text: `${SEGMENT_TITLE[g.segment]}: ${g.rows.length}${oldest ? ` · oldest waiting ${ago(oldest, now)}` : ''}` }
  })
  const short = count.state === 'unknown' ? count.reason : null
  if (short) causes.push({ key: 'short', status: 'unknown', text: `These lists may be short: ${short}` })
  if (alertsError) causes.push({ key: 'hands', status: 'unknown', text: `What needs your hands could not be read: ${alertsError}` })
  const n = rows.length
  if (count.state === 'loading' && n === 0) return { answer: '', status: 'unknown', loading: true, causes }
  if (n > 0) {
    const status: StatusWord = causes.some(c => c.status === 'failing') ? 'failing' : 'degraded'
    return { answer: `${short ? 'At least ' : ''}${n} ${n === 1 ? 'thing waits' : 'things wait'} on you`, status, loading: false, causes }
  }
  if (short || alertsError) return { answer: 'Not everything that waits on you could be read', status: 'unknown', loading: false, causes }
  return { answer: 'Nothing waits on you', status: 'ok', loading: false, causes }
}
