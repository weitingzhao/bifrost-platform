import { notServedText } from '@/api/engineGroupRead'
import { engineUnreachableText, readEngine } from '@/api/engine'
import { engineServes, type EngineLive } from '@/api/engineLive'
/**
 * GET /api/v1/agentrt/owner-issues — where the Owner's complaints, pains and needs go (lawstore ownerissue.go; LAW-1
 * 七、八): each issue drawn from what he said, how often,
 * where it goes, and — once a law answers it — whether he said it again after the law. Read-only.
 */
export type OwnerIssue = {
  issue: string
  title: string
  kinds: string[]
  action: 'law-new' | 'law-amend' | 'enforce' | 'rule' | 'drop' | 'conflict' | string
  detail: string
  to?: string
  law_ref?: string
  gap?: string
  status: string
  evidence: string[]
  quotes?: string[]
  times: number
  first_at: string
  last_at: string
  /** The codes of the laws in force that answer it; the issue names its laws, a law never names an issue. */
  laws?: string[]
  law_in_force_at?: string
  round?: number
  version: number
  by: string
  at: string
  /** How many of its messages came after the law went in force; absent while no law answers it. */
  said_after_law?: number
  /** Where the issue stands, as the platform judges it: open, watching, solved or dropped; absent on an older platform. */
  stage?: 'open' | 'watching' | 'solved' | 'dropped' | string
  stage_since?: string
  /** Solved or dropped for 30 days: left out of the default list. */
  archived?: boolean
}
/** Whether the issues a law answers eased after it went in force (lawstore LawEffects, 2026-11-25). */
export type LawEffect = {
  law: string
  issues: string[]
  times: number
  said_after: number
  per_week_before: number
  per_week_after: number
  /** How long the law has been in force; under a week the verdict is "too early". */
  days_after?: number
  verdict: 'not said again' | 'eased' | 'not eased' | 'too early' | 'no law time' | string
}
export type OwnerIssuesAnswer = {
  issues: OwnerIssue[]
  total: number
  by_action: Record<string, number>
  by_status: Record<string, number>
  came_back_after_law: number
  by_law: LawEffect[]
}

/** The engine passes /api/v1/agentrt/owner-issues through as agents?read=owner-issues. */
export const ENGINE_ISSUES_PATH = '/engine/v1/agents'
export const ENGINE_ISSUES_QUERY = { read: 'owner-issues' } as const
/** Where the issues are read through the engine: where its live answer lists agents?read=owner-issues. */
export const engineIssuesOn = (live: EngineLive | null | undefined): boolean => engineServes(live, ENGINE_ISSUES_PATH, ENGINE_ISSUES_QUERY.read)

const answerOf = (body: unknown): OwnerIssuesAnswer => {
  const b = (body ?? {}) as Partial<OwnerIssuesAnswer>
  return { issues: b.issues ?? [], total: b.total ?? 0, by_action: b.by_action ?? {}, by_status: b.by_status ?? {}, came_back_after_law: b.came_back_after_law ?? 0, by_law: b.by_law ?? [] }
}

/** Through the engine; `viaEngine` false (the engine does not list the read, or none runs) fails as not served. */
export async function fetchOwnerIssues(viaEngine: boolean, signal?: AbortSignal): Promise<OwnerIssuesAnswer> {
  if (!viaEngine) throw new Error(notServedText(ENGINE_ISSUES_QUERY.read))
  const a = await readEngine<unknown>(ENGINE_ISSUES_PATH, { query: { ...ENGINE_ISSUES_QUERY }, signal })
  if (!a.reached) throw new Error(engineUnreachableText(a))
  if (a.data == null) throw new Error('owner issues (engine): ' + (a.evidence.map(e => e.detail ?? e.outcome).join('; ') || 'no data'))
  return answerOf(a.data)
}
