import { type Block, type Cell, type Read, muted } from './briefCells'
import { type LedgerDay, type Rollup, type SegState, barOf, barText, daysOf, daysText } from './planView'

/*
 * lines-plan: every line's plan on one page, from the ledger's all-lines read (GET /api/v1/agentrt/ledger/lines).
 * Each row is a line's goal in its own words and the same bar line-plan draws (its items by state, the ledger's done
 * share); the top bar is the ledger's rollup over all lines. The ledger keeps no goal for the project as a whole, so
 * the block says so rather than writing one.
 */

export type LedgerLinesRow = {
  id: string
  goal?: string
  items?: number
  done?: number
  counts?: Partial<Record<string, number>>
  rollup?: Rollup
  headline?: { id?: string; title?: string; status?: string; status_reason?: string; until?: string } | null
}

/** The parts of the all-lines read this block reads. */
export type LedgerLines = { lines: LedgerLinesRow[]; rollup?: Rollup; goal?: string; daily?: LedgerDay[] }

export const LINES_PATH = '/api/v1/agentrt/ledger/lines?days=7'

export function ledgerLinesOf(body: unknown): LedgerLines {
  const o = body as (LedgerLines & { data?: LedgerLines }) | null
  const l = o && Array.isArray(o.lines) ? o : o?.data
  if (!l || !Array.isArray(l.lines)) throw new Error('ledger: the answer has no lines')
  return l
}

const STATES: SegState[] = ['ok', 'pending', 'boundary', 'warn', 'fail', 'unknown']
const countsOf = (c: LedgerLinesRow['counts']): Partial<Record<SegState, number>> => Object.fromEntries(STATES.map(s => [s, c?.[s] ?? 0]))

export const linePlanHref = (line: string) => `#brief?b=line-plan&line=${encodeURIComponent(line)}`

export function linesPlanBlock(read: Read<LedgerLines> | undefined): Block {
  const base = {
    id: 'lines-plan' as const,
    title: 'Every line\'s plan, and how far it got',
    columns: ['Line', 'Goal', 'Done', 'Leads with'],
    source: 'the ledger (GET /api/v1/agentrt/ledger/lines): each line\'s goal in its own words, its items by state and its done share (rollup.percent_done), and the rollup over all lines',
  }
  if (!read) return { ...base, rows: [], empty: 'not read' }
  if (!read.ok) return { ...base, rows: [], empty: `ledger not read: ${read.reason}` }
  const d = read.data
  const lines = d.lines.map(l => ({ l, bar: barOf(l.rollup, { ...countsOf(l.counts), ok: l.done ?? 0 }) }))
  const rows: Cell[][] = lines.map(({ l, bar }) => [
    { text: l.id },
    l.goal ? { text: l.goal, title: `the line's own words: ${l.goal}` } : muted('no goal written'),
    bar.percent == null ? muted('not served') : { text: `${bar.percent}%`, sub: barText({ ...bar, percent: null }).replace(/^done share not served · /, '') },
    l.headline?.title ? { text: l.headline.title, ...(l.headline.status_reason ? { sub: l.headline.status_reason } : {}), ...(l.headline.status === 'fail' || l.headline.status === 'warn' ? { tone: 'down' as const } : {}) } : muted('–'),
  ])
  const total = barOf(d.rollup)
  const goal = d.goal?.trim() ? d.goal : null
  const days = daysOf(d.daily)
  return {
    ...base, rows,
    ...(rows.length ? {} : { empty: 'the ledger has no line' }),
    lead: `${barText(total)} · ${lines.length} lines`,
    plan: {
      kind: 'lines', goal, total,
      lines: lines.map(({ l, bar }) => ({ id: l.id, goal: l.goal?.trim() ? l.goal : null, bar, headline: l.headline?.title ?? null, href: linePlanHref(l.id) })),
      ...(days.length ? { daily: { days, note: 'Each day (Chicago), all lines: commits that first reached PROD · items finished · ledger versions written.' } } : {}),
    },
    notes: [
      goal ? `The project's goal is the ledger's words.` : 'The project\'s goal: none — the ledger keeps a goal for each line, not for the project as a whole.',
      `Done: the ledger's done share for the line (${d.rollup?.rule ?? 'items done of items with evidence'}); the top bar is its rollup over all lines.`,
      'Leads with: the item the ledger picks as most worth a look on the line (failing, then overdue, in progress, waiting, no commit found).',
      ...(days.length ? [daysText(days)] : ['Each day\'s moves: not served on this platform yet (the ledger serves them with ?days= from its next PROD).']),
      'Open a line: its row, or b=line-plan&line=<seat id>.',
    ],
  }
}
