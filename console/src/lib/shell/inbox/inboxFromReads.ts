import type { ApprovalItem } from '@/api/approvals'
import type { TelemetryAlertEntry } from '@/api/clusterTypes'
import type { Question } from '@/api/questions'
import type { SeatStatus } from '@/api/seatStatus'
import type { Workforce } from '@/api/workforce'
import { approvalHref, questionHref } from '@/lib/shell/consoleRoutes'
import type { InboxItem, Scope } from './inboxModel'

/*
 * The reads the Console already makes, turned into the shell's live items (LANE-UIDESIGN shell v5): approval cards,
 * questions, firing alerts and each line's own report. Releases and plan items join when their reads are measured
 * (the plan has no Console read yet). Pure: one function per read, merged by inboxItems.
 */

const DAY = 86_400_000
/** Finished things older than this drop off the list. */
export const DONE_WINDOW_MS = 3 * DAY

const RELEASE_ACTIONS = /pipeline|gitops|release|deliver|rollout/

/** A card's scope: a change of law is Laws, a release is Work, the rest is the Platform it acts on. */
export function cardScope(a: Pick<ApprovalItem, 'track' | 'action'>): Scope {
  if (a.track === 'law') return 'laws'
  if (RELEASE_ACTIONS.test(a.action)) return 'work'
  return 'platform'
}

export function fromApprovals(xs: readonly ApprovalItem[], now: number): InboxItem[] {
  return xs.flatMap((a): InboxItem[] => {
    if (a.drill) return []
    const pending = a.status === 'pending'
    const at = pending ? a.created_at : a.decided_at || a.created_at
    if (!pending && now - Date.parse(at) > DONE_WINDOW_MS) return []
    const failed = /fail|error/.test(a.status)
    return [{
      id: `card:${a.id}`, kind: 'card', scope: cardScope(a), stage: pending ? 'need' : 'done',
      title: a.summary?.trim() || a.action,
      sub: pending ? `Tier ${a.tier} · ${a.requester}` : `${a.status[0]?.toUpperCase() ?? ''}${a.status.slice(1)} · ${a.requester}`,
      at, tone: pending ? (a.owner_class || a.track === 'law' ? 'fail' : 'warn') : failed ? 'fail' : 'ok', href: approvalHref(a.id),
    }]
  })
}

export function fromQuestions(xs: readonly Question[], now: number): InboxItem[] {
  return xs.flatMap((q): InboxItem[] => {
    const open = q.status === 'open'
    const at = open ? q.created_at : q.answer?.at || q.withdrawal?.at || q.created_at
    if (!open && now - Date.parse(at) > DONE_WINDOW_MS) return []
    return [{
      id: `question:${q.id}`, kind: 'question', scope: q.owner_duty === 'rule' ? 'laws' : 'plan', stage: open ? 'need' : 'done',
      title: q.title, sub: open ? `${q.requester} asks you` : `${q.status[0].toUpperCase()}${q.status.slice(1)} · ${q.requester}`,
      at, tone: open ? (q.urgency === 'high' ? 'fail' : 'warn') : 'ok', href: questionHref(q.id),
    }]
  })
}

const TRADE_NAMESPACE = /^bifrost-(dev|stg|prod)$/

export function fromAlerts(xs: readonly TelemetryAlertEntry[], readAt: string): InboxItem[] {
  return xs.flatMap((x): InboxItem[] => {
    if (x.state !== 'firing' && x.state !== 'pending') return []
    const name = x.labels.alertname ?? 'Alert'
    const ns = x.labels.namespace ?? ''
    const critical = x.labels.severity === 'critical'
    return [{
      id: `alert:${name}:${ns}:${x.labels.pod ?? x.labels.instance ?? ''}`, kind: 'alert',
      scope: TRADE_NAMESPACE.test(ns) ? 'payload' : 'platform',
      stage: x.state === 'firing' ? 'need' : 'moving',
      title: x.annotations.summary?.trim() || name,
      sub: [ns || x.labels.instance, x.state === 'pending' ? 'Pending' : x.labels.severity].filter(Boolean).join(' · '),
      at: x.active_at || readAt, tone: x.state === 'firing' ? (critical ? 'fail' : 'warn') : 'run',
    }]
  })
}

const initials = (s: string) => s.split(/[\s/·_-]+/).filter(w => /[a-z]/i.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('') || s.slice(0, 2).toUpperCase()

/** Each line's own report: moving while fresh, asleep once past the platform's stale cut. */
export function fromSeats(xs: readonly SeatStatus[]): InboxItem[] {
  return xs.map((s): InboxItem => ({
    id: `line:${s.seat}`, kind: 'line', scope: 'crew', stage: s.stale ? 'asleep' : 'moving',
    title: s.seat,
    sub: s.stale ? `Quiet · ${s.doing || s.goal}` : s.waiting_on ? `${s.doing} · waiting on ${s.waiting_on}` : `${s.doing}${s.percent ? ` · ${s.percent}%` : ''}`,
    at: s.at, tone: s.stale ? '' : s.waiting_on ? 'warn' : 'run', initials: initials(s.seat),
    href: crewHref(s.seat),
  }))
}

/** A person's desk on the Crew page; with no seat, everyone. */
export const crewHref = (seat?: string | null): string => `#crew?section=people${seat ? `&who=${encodeURIComponent(seat)}` : ''}`

/** Everyone on the roster who has sent no report of their own: listed by the roster's word on whether they are awake. */
export function fromWorkforce(wf: Workforce, reported: ReadonlySet<string>): InboxItem[] {
  return wf.domains.flatMap(d => d.members.filter(m => !reported.has(m.seat)).map((m): InboxItem => {
    const awake = m.awake.value === 'awake'
    const waits = (m.waits_owner?.cards ?? 0) + (m.waits_owner?.questions ?? 0)
    const what = m.doing?.title ?? m.job ?? (awake ? 'Awake' : m.awake.value === 'asleep' ? 'Asleep' : 'Not known')
    return {
      id: `line:${m.seat}`, kind: 'line', scope: 'crew', stage: awake ? 'recent' : 'asleep',
      title: m.seat, sub: `${d.name ?? d.domain} · ${what}`,
      at: m.awake.last_beat || m.awake.at || wf.read_at, tone: waits ? 'warn' : awake ? 'ok' : '', initials: initials(m.seat),
      href: crewHref(m.seat),
    }
  }))
}

export type InboxReads = { approvals?: readonly ApprovalItem[]; questions?: readonly Question[]; alerts?: { alerts: readonly TelemetryAlertEntry[]; generated_at: string }; seats?: readonly SeatStatus[]; workforce?: Workforce }

/** Every read that answered, merged; a read that has not answered adds nothing (the shell says which are missing). */
export function inboxItems(r: InboxReads, now: number): InboxItem[] {
  return [
    ...(r.approvals ? fromApprovals(r.approvals, now) : []),
    ...(r.questions ? fromQuestions(r.questions, now) : []),
    ...(r.alerts ? fromAlerts(r.alerts.alerts, r.alerts.generated_at) : []),
    ...(r.seats ? fromSeats(r.seats) : []),
    ...(r.workforce ? fromWorkforce(r.workforce, new Set((r.seats ?? []).map(x => x.seat))) : []),
  ]
}
