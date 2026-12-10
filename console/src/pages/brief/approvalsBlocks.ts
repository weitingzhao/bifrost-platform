/*
 * The approval readings (#brief?b=approvals-readings; the approvals line, 5-approvals): what approval cards were
 * asked, by day and by who asked, how many were approved and how fast, and what the approved ones came to. The same
 * read and the same rows as Work > CI > Approval history (GET /api/v1/readings/approvals, get_approval_readings).
 *
 * Every number is the route's: the rows and the day totals come from the CI page's model (approvalReadingsModel), which
 * counts the request numbers the route lists, each once. This file only picks and lays them out. A read that failed
 * says why, never 0 (LAW-8); a store that keeps no record says that, with how many it keeps.
 */

import type { ApprovalReadings } from '@/api/readings'
import { APPROVAL_COLUMNS, APPROVALS_UNREAD_TEXT, NO_APPROVAL_RECORD_TEXT, approvalDays, approvalsDescription, approvalsView, type ApprovalDay, type ApprovalRow, type NumbersCell } from '../shell/ci/approvalReadingsModel'
import { isApprovalReadings } from '../../api/approvalReadingsShape'
import { defineBlocks, BLOCK_NAME } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Read, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule } from './blockModule'
import { addressOf } from './engineReads'

export const APPROVALS_BLOCKS = defineBlocks('approvals-readings')
export type ApprovalsBlockId = (typeof APPROVALS_BLOCKS)[number]
/** Not evaluation readings: the approval readings are their own route. */
export const APPROVALS_READINGS: Record<ApprovalsBlockId, string[]> = { 'approvals-readings': [] }

export const APPROVALS_PATH = addressOf({ group: 'agents', name: 'approval-readings', params: {} })
/** The route's answer, checked as the CI page checks it: one the rows cannot use is a failed read, never an empty
 *  table. */
export function approvalReadingsOf(body: unknown): ApprovalReadings {
  if (!isApprovalReadings(body)) throw new Error('approval readings: unexpected answer')
  return body
}

const HREF = '#brief?b=approvals-readings'
/** The days the card's chart shows, newest of them last. */
const CHART_DAYS = 14

/** What the block draws, assembled once for both faces: the rows and day totals, or why there are none. */
type Assembled =
  | { kind: 'unread'; reason: string }
  | { kind: 'none'; data: ApprovalReadings }
  | { kind: 'rows'; data: ApprovalReadings; rows: ApprovalRow[]; days: ApprovalDay[] }

function assemble(src: Read<ApprovalReadings> | undefined): Assembled {
  if (!src) return { kind: 'unread', reason: 'approval readings not read' }
  if (!src.ok) return { kind: 'unread', reason: src.reason }
  const view = approvalsView(src.data)
  return view.state === 'none' ? { kind: 'none', data: src.data } : { kind: 'rows', data: src.data, rows: view.rows, days: approvalDays(src.data) }
}

const numbers = (c: NumbersCell): Cell =>
  c.count === 0
    ? muted('0')
    : { text: `${c.count} · ${c.shown.map(n => `#${n}`).join(' ')}${c.more > 0 ? ` +${c.more} more` : ''}`, ...(c.title ? { title: c.title } : {}) }

/** The full form (XL, as=page, as=text): one row per day and requester, the CI page's columns. */
function approvalsTable(id: ApprovalsBlockId, a: Assembled): Block {
  const base = {
    id, title: BLOCK_NAME.get(id) ?? id, columns: [...APPROVAL_COLUMNS], wide: true,
    source: `approval readings (GET ${APPROVALS_PATH}); each count lists the request numbers behind it`,
  }
  if (a.kind === 'unread') {
    const { text, raw } = plainReason(a.reason)
    return { ...base, rows: [], empty: `approval records not read: ${text}. ${APPROVALS_UNREAD_TEXT}`, ...(raw ? { details: [raw] } : {}) }
  }
  const notes = [approvalsDescription(a.data), 'Each request on Work > CI > Approval history links to its card.']
  if (a.kind === 'none') return { ...base, rows: [], empty: NO_APPROVAL_RECORD_TEXT, notes }
  return {
    ...base,
    notes,
    rows: a.rows.map(r => [
      { text: r.day },
      { text: r.label, title: r.requester, ...(r.workIds ? { sub: r.workIds } : {}) },
      numbers(r.requests), numbers(r.approved), r.timeToApprove === '—' ? muted('—', 'nothing approved') : { text: r.timeToApprove },
      numbers(r.done), r.boughtNothing.count ? { ...numbers(r.boughtNothing), tone: 'down' as const } : numbers(r.boughtNothing),
      numbers(r.notApproved), numbers(r.open), numbers(r.drills),
    ]),
  }
}

/** The card (S): the newest day's requests, what became of them, and who of that day wants a look. */
function approvalsCard(id: ApprovalsBlockId, a: Assembled, now: number): CardSummary {
  const base = { id, name: BLOCK_NAME.get(id) ?? id, scope: 'every requester', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const }
  if (a.kind === 'unread') {
    const { text } = plainReason(a.reason)
    return { ...base, at: new Date(now).toISOString(), main: { value: '–', unit: 'requests' }, say: `${READ_MISS_TEXT[failKind(a.reason)]}: ${text}`, state: 'unmeasured', exceptions: [], chart: null, notMeasured: [APPROVALS_UNREAD_TEXT] }
  }
  const kept = `${a.data.retained} ${a.data.retained === 1 ? 'record' : 'records'} kept · days in ${a.data.zone}`
  if (a.kind === 'none') {
    return { ...base, at: a.data.as_of, main: { value: String(a.data.retained), unit: 'records kept' }, say: NO_APPROVAL_RECORD_TEXT, state: 'clear', exceptions: [], chart: null, side: [kept] }
  }
  const day = a.days[0]!
  const ofDay = a.rows.filter(r => r.day === day.day)
  const exceptions: CardException[] = [
    ...ofDay.filter(r => r.boughtNothing.count > 0).map(r => ({ key: 'you' as const, text: r.label, aside: `${r.boughtNothing.count} bought nothing`, href: HREF, title: r.boughtNothing.shown.map(n => `#${n}`).join(' ') })),
    ...ofDay.filter(r => r.open.count > 0).map(r => ({ key: 'waiting' as const, text: r.label, aside: `${r.open.count} open`, href: HREF, title: r.open.shown.map(n => `#${n}`).join(' ') })),
  ].slice(0, 3)
  return {
    ...base,
    at: a.data.as_of,
    main: { value: String(day.requests.count), unit: `request${day.requests.count === 1 ? '' : 's'}`, aside: day.day }, met: { good: day.done.count, of: day.done.count + day.boughtNothing.count },
    say: `${day.approved.count} approved, ${day.done.count} done, ${day.boughtNothing.count} bought nothing, ${day.open.count} open`,
    state: exceptions.length ? 'watch' : 'clear',
    exceptions,
    chart: { kind: 'days', parts: a.days.slice(0, CHART_DAYS).reverse().map(d => ({ label: d.day.slice(5), value: d.requests.count, title: `${d.day}: ${d.requests.count} requests, ${d.approved.count} approved, ${d.boughtNothing.count} bought nothing` })) },
    side: [kept],
  }
}

export function approvalsBlock(id: ApprovalsBlockId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  const a = assemble(src.approvalReadings)
  return { ...approvalsTable(id, a), card: approvalsCard(id, a, now) }
}

/** The approvals block (Brief spec 3b). */
export const APPROVALS = blockModule({ ids: APPROVALS_BLOCKS, readings: APPROVALS_READINGS, build: approvalsBlock, card: true })
