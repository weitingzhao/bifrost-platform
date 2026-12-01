import type { OwnerIssue } from '@/api/ownerIssues'

/*
 * Laws · Issues as a desk of tickets (design log 2026-12-01). An issue is something the Owner kept saying; it is
 * solved when a law answers it and he stops saying it. Its stage comes from the fields it already carries (laws,
 * when they went in force, how often it was said after, where it goes), so the open ones stand apart from the
 * solved and the dropped. Archiving the solved ones is the legislation line's record; the page only sorts them.
 */

export type IssueStage = 'no-law' | 'came-back' | 'watching' | 'solved' | 'dropped'

/** A law gets a week before its effect is judged (the platform's own "too early" window). */
const WATCH_DAYS = 7

export function issueStage(i: Pick<OwnerIssue, 'action' | 'laws' | 'law_in_force_at' | 'said_after_law'>, now: number): IssueStage {
  if (i.action === 'drop') return 'dropped'
  if (!i.laws || i.laws.length === 0) return 'no-law'
  if ((i.said_after_law ?? 0) > 0) return 'came-back'
  const since = i.law_in_force_at ? (now - Date.parse(i.law_in_force_at)) / 86_400_000 : NaN
  if (i.said_after_law == null || !Number.isFinite(since) || since < WATCH_DAYS) return 'watching'
  return 'solved'
}

export type IssueTab = 'open' | 'watching' | 'solved' | 'dropped'

/** Open is what still needs work: no law yet, or a law that did not stop it. */
export const TAB_OF: Record<IssueStage, IssueTab> = { 'no-law': 'open', 'came-back': 'open', watching: 'watching', solved: 'solved', dropped: 'dropped' }

export const TAB_TITLE: Record<IssueTab, string> = { open: 'Open', watching: 'Watching', solved: 'Solved', dropped: 'Dropped' }
export const TAB_WHAT: Record<IssueTab, string> = {
  open: 'No law answers it yet, or he kept saying it after its law.',
  watching: 'A law answers it; under a week in force, too early to say.',
  solved: 'A law answers it and he has not said it again for a week or more.',
  dropped: 'Decided not to act on.',
}

/** The issues of a tab, the ones most in need first: came back most, then said most. */
export function issuesIn(tab: IssueTab, issues: readonly OwnerIssue[], now: number): OwnerIssue[] {
  return issues.filter(i => TAB_OF[issueStage(i, now)] === tab)
    .sort((a, b) => (b.said_after_law ?? 0) - (a.said_after_law ?? 0) || b.times - a.times)
}

export function tabCounts(issues: readonly OwnerIssue[], now: number): Record<IssueTab, number> {
  const out: Record<IssueTab, number> = { open: 0, watching: 0, solved: 0, dropped: 0 }
  for (const i of issues) out[TAB_OF[issueStage(i, now)]] += 1
  return out
}
