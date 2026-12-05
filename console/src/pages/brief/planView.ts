/*
 * The plan blocks' own drawing (line-plan, lines-plan): what a person reads first is the goal, one bar of the items by
 * state with the system's done share beside it, and the items grouped by state; the table rows stay for the text
 * face. Every number here is the ledger's (its rollup and each item's progress); this file only lays them out.
 */

/** The states a plan bar shows, in the order a person reads them: what is done, then what is moving, then what is stuck. */
export const SEG_ORDER = ['ok', 'pending', 'boundary', 'warn', 'fail', 'unknown'] as const
export type SegState = (typeof SEG_ORDER)[number]
export const SEG_LABEL: Record<SegState, string> = { ok: 'done', pending: 'in progress', boundary: 'waiting', warn: 'overdue', fail: 'failed', unknown: 'no commit found' }

export type PlanSeg = { state: SegState; label: string; count: number }

/** One bar: the items by state, the ledger's done share and what it counts, and the commits on PROD beside it. */
export type PlanBar = {
  segs: PlanSeg[]
  /** The ledger's percent_done (items done of items with evidence), null when it serves none. */
  percent: number | null
  /** What the percent counts, said once: "4 of 21 items with evidence". */
  percentOf: string
  commits: { done: number; total: number } | null
}

export type PlanItem = {
  id: string
  title: string
  work: string[]
  /** The state in words, as the table's State cell says it. */
  stateText: string
  /** Commits on PROD of the item's commits, when the ledger serves them. */
  progress: { done: number; total: number } | null
  /** What a waiting item waits on (the line's words), and the card's platform state under it. */
  wait: string | null
  waitSub: string | null
  red: boolean
  /** "changed 11h ago" (its newest version, else its first write), with the dates on hover. */
  changed: string | null
  changedTitle: string | null
}

/** One day of the ledger's daily[] (Chicago date): commits that first reached PROD, items finished, versions written. */
export type PlanDay = { day: string; commits: number; done: number; written: number }

export type LedgerDay = { day: string; commits_reached_prod?: number; items_done?: number; entries_written?: number }

export const daysOf = (d: LedgerDay[] | undefined): PlanDay[] =>
  (d ?? []).map(x => ({ day: x.day, commits: x.commits_reached_prod ?? 0, done: x.items_done ?? 0, written: x.entries_written ?? 0 }))

export type PlanGroup = { key: string; label: string; items: PlanItem[] }

export type PlanStandard = { id: string; title: string; text: string; status: string | null }

export type LinePlanView = {
  kind: 'line'
  goal: string | null
  standards: PlanStandard[]
  bar: PlanBar
  /** Each day's moves as the ledger serves them (days empty when it serves none), and what they count or why not. */
  daily: { days: PlanDay[]; note: string }
  groups: PlanGroup[]
}

export type LinesPlanRow = { id: string; goal: string | null; bar: PlanBar; headline: string | null; href: string }

export type LinesPlanView = { kind: 'lines'; goal: string | null; total: PlanBar; lines: LinesPlanRow[]; daily?: { days: PlanDay[]; note: string } }

export type PlanView = LinePlanView | LinesPlanView

export type Rollup = {
  items_done?: number
  items_open?: number
  items_unknown?: number
  by_state?: Partial<Record<SegState, number>>
  commits_done?: number
  commits_total?: number
  percent_done?: number
  rule?: string
}

/** A bar from the ledger's rollup; counts it leaves out are taken from what the block counted itself. */
export function barOf(r: Rollup | undefined, counted: Partial<Record<SegState, number>> = {}): PlanBar {
  const by = { ...counted, ...(r?.by_state ?? {}) }
  const segs = SEG_ORDER.map(state => ({ state, label: SEG_LABEL[state], count: by[state] ?? 0 })).filter(s => s.count > 0)
  const done = r?.items_done ?? by.ok ?? 0
  const evidenced = done + (r?.items_open ?? 0)
  return {
    segs,
    percent: typeof r?.percent_done === 'number' ? r.percent_done : null,
    percentOf: `${done} of ${evidenced} items with evidence`,
    commits: typeof r?.commits_done === 'number' && typeof r?.commits_total === 'number' && r.commits_total > 0 ? { done: r.commits_done, total: r.commits_total } : null,
  }
}

/** A bar said in one line for the text face: "19% done (4 of 21 items with evidence) · done 4 · in progress 13 …". */
export function barText(b: PlanBar): string {
  const pct = b.percent == null ? 'done share not served' : `${b.percent}% done (${b.percentOf})`
  const segs = b.segs.map(s => `${s.label} ${s.count}`).join(' · ')
  const commits = b.commits ? ` · ${b.commits.done} of ${b.commits.total} commits on PROD` : ''
  return `${pct}${segs ? ` · ${segs}` : ''}${commits}`
}

/** The days said in one line for the text face: "By day (commits on PROD / items done / versions written): 11-28 3/0/1 · …". */
export const daysText = (days: PlanDay[]): string =>
  `By day (commits reached PROD / items done / versions written): ${days.map(d => `${d.day.slice(5)} ${d.commits}/${d.done}/${d.written}`).join(' · ')}`
