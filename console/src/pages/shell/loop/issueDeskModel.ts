import type { OwnerIssue } from '@/api/ownerIssues'

/*
 * Laws · Issues as a desk of tickets. An issue is something the Owner kept saying; it is solved when a law answers it
 * and he stops saying it. Its stage is the platform's (owner-issues `stage`): the page sorts by it and never judges
 * it again. An issue without a stage (an older platform) is counted apart as unknown.
 */

export type IssueTab = 'open' | 'watching' | 'solved' | 'dropped'
export const TABS: IssueTab[] = ['open', 'watching', 'solved', 'dropped']

/** The issue's tab as the platform gave it, or null when it gave none this page knows. */
export const tabOf = (i: Pick<OwnerIssue, 'stage'>): IssueTab | null => (TABS as string[]).includes(i.stage ?? '') ? i.stage as IssueTab : null

export const TAB_TITLE: Record<IssueTab, string> = { open: 'Open', watching: 'Watching', solved: 'Solved', dropped: 'Dropped' }
export const TAB_WHAT: Record<IssueTab, string> = {
  open: 'No law answers it yet, its law is not carried out, or he kept saying it after its law.',
  watching: 'A law answers it; too early to say whether he stopped.',
  solved: 'A law answers it and he has not said it again.',
  dropped: 'Decided not to act on.',
}

/** Why an open issue is open, from its own fields; the other tabs say their tab. */
export function openReason(i: Pick<OwnerIssue, 'laws' | 'said_after_law'>): 'came-back' | 'no-law' | 'not-carried-out' {
  if ((i.said_after_law ?? 0) > 0) return 'came-back'
  if (!i.laws || i.laws.length === 0) return 'no-law'
  return 'not-carried-out'
}

/** The issues of a tab, the ones most in need first: came back most, then said most. */
export function issuesIn(tab: IssueTab, issues: readonly OwnerIssue[]): OwnerIssue[] {
  return issues.filter(i => tabOf(i) === tab)
    .sort((a, b) => (b.said_after_law ?? 0) - (a.said_after_law ?? 0) || b.times - a.times)
}

export function tabCounts(issues: readonly OwnerIssue[]): Record<IssueTab, number> & { unknown: number } {
  const out = { open: 0, watching: 0, solved: 0, dropped: 0, unknown: 0 }
  for (const i of issues) out[tabOf(i) ?? 'unknown'] += 1
  return out
}
