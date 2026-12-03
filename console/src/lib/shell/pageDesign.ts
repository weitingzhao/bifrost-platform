import type { ShellRouteId } from './consoleRoutes'

/**
 * A Console page as a delivery (ZONE-1 s3, s7, s9): the business question it answers, whether it was newly made or
 * largely remade, and the three-width review (390 / 820 / 1440) it passed — when and by whom. A page counts as
 * delivered only when its business (data, actions and entries kept) and its design (the shared design system, the
 * three-width review) both pass. A small fix to a fault does not wait for a design review and is not listed here.
 *
 * `review: null` on a new or remade page is owed: it is shown, not hidden.
 */
export type PageChange = 'new' | 'remade'

export type PageReview = {
  /** Chicago date the three widths were reviewed. */
  at: string
  /** Who reviewed them: the UI owner seat. */
  by: string
  /** Set when the Owner also looked at it, with the date. */
  ownerSeen?: string
}

export type PageDesign = {
  route: ShellRouteId
  /** The section within the route, when the page is one; absent for the route's own page. */
  section?: string
  question: string
  change: PageChange
  review: PageReview | null
}

export const PAGE_DESIGN: readonly PageDesign[] = [
  {
    route: 'command',
    question: 'What waits on me across the loop, and where do I act on it?',
    change: 'remade',
    review: null,
  },
  {
    route: 'status',
    question: 'Is everything okay right now, and which check is not?',
    change: 'remade',
    review: { at: '2026-12-02', by: '10-cockpit' },
  },
  {
    route: 'work',
    section: 'activity',
    question: 'Which lines and sessions are working, which are silent, and what waits on whom?',
    change: 'remade',
    review: { at: '2026-12-02', by: '10-cockpit' },
  },
  {
    route: 'work',
    section: 'ci',
    question: 'Is CI passing, how long does a run take, and where is delivery waiting?',
    change: 'remade',
    review: { at: '2026-12-02', by: '10-cockpit' },
  },
  {
    route: 'releases',
    question: 'What is delivering, what finished, and what needs approval?',
    change: 'remade',
    review: { at: '2026-12-02', by: '10-cockpit' },
  },
  {
    route: 'infrastructure',
    section: 'hosts',
    question: 'Which hosts run which parts, and which probes answer?',
    change: 'remade',
    review: { at: '2026-12-02', by: '10-cockpit' },
  },
]

/** The pages still owed a three-width review. */
export function reviewsOwed(pages: readonly PageDesign[] = PAGE_DESIGN): PageDesign[] {
  return pages.filter(p => p.review === null)
}
