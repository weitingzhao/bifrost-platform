import type { ApprovalItem } from '@/api/approvals'
import type { Question } from '@/api/questions'

/*
 * Laws and actions apart (ISSUE-3): a change of law or of
 * direction and a piece of executive work do not share one queue. The kind comes from the data, never from a title:
 * - a request's track, as the platform sets it (approvals.TrackOf): law for a change of law or one of his decisions,
 *   daily for executive work;
 * - a question's owner_duty: goal and rule set direction and law; irreversible is executive. A question without one
 *   is filed under actions and says "kind not declared" until its source declares it.
 */

export type TicketKind = 'law' | 'action'

const LAW_DUTIES: ReadonlySet<string> = new Set(['goal', 'rule'])
const ACTION_DUTIES: ReadonlySet<string> = new Set(['irreversible'])

export const KIND_NOT_DECLARED = 'kind not declared'

export function approvalKind(item: Pick<ApprovalItem, 'track'>): TicketKind {
  return item.track === 'law' ? 'law' : 'action'
}

/** A question's kind and whether its source declared it (owner_duty set to a known duty). */
export function questionKind(q: Pick<Question, 'owner_duty'>): { kind: TicketKind; declared: boolean } {
  const duty = q.owner_duty?.trim().toLowerCase() ?? ''
  if (LAW_DUTIES.has(duty)) return { kind: 'law', declared: true }
  return { kind: 'action', declared: ACTION_DUTIES.has(duty) }
}

export function splitApprovals<T extends Pick<ApprovalItem, 'track'>>(items: readonly T[]): { laws: T[]; actions: T[] } {
  const laws: T[] = []
  const actions: T[] = []
  for (const item of items) (approvalKind(item) === 'law' ? laws : actions).push(item)
  return { laws, actions }
}

export function splitQuestions<T extends Pick<Question, 'owner_duty'>>(items: readonly T[]): { laws: T[]; actions: T[] } {
  const laws: T[] = []
  const actions: T[] = []
  for (const q of items) (questionKind(q).kind === 'law' ? laws : actions).push(q)
  return { laws, actions }
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/**
 * "2 laws · 5 actions · 6 sign-offs waiting"; a count that could not be read says "?", never 0. Sign-offs are their own
 * kind: the Owner accepting what others delivered is neither a change of law nor executive work.
 */
export function kindSummary(laws: number | null, actions: number | null, signoffs?: number | null): string {
  const part = (n: number | null, one: string) => (n == null ? `? ${one}s` : plural(n, one))
  const parts = [part(laws, 'law'), part(actions, 'action')]
  if (signoffs !== undefined) parts.push(part(signoffs, 'sign-off'))
  return `${parts.join(' · ')} waiting`
}

/**
 * Laws and actions waiting, from Needs you's lists (the page and the frame read the same numbers). null when a list it
 * needs could not be read: approvals and questions for laws; those and the agent runtime for actions. Drills are never
 * counted.
 */
export function waitingKinds(input: {
  approvalsKnown: boolean
  questionsKnown: boolean
  runtimeCount: number | null
  decide: readonly Pick<ApprovalItem, 'track'>[]
  terminal: readonly Pick<ApprovalItem, 'track'>[]
  check: readonly Pick<ApprovalItem, 'track'>[]
  openQuestions: readonly Pick<Question, 'owner_duty'>[]
}): { laws: number | null; actions: number | null } {
  if (!input.approvalsKnown || !input.questionsKnown) return { laws: null, actions: null }
  const approvals = [...input.decide, ...input.terminal, ...input.check]
  const a = splitApprovals(approvals)
  const q = splitQuestions(input.openQuestions)
  return {
    laws: a.laws.length + q.laws.length,
    actions: input.runtimeCount == null ? null : a.actions.length + q.actions.length + input.runtimeCount,
  }
}
