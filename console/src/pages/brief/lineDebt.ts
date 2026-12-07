import type { Read } from './briefCells'

/*
 * A line's technical debt (10-cockpit/I16): GET /api/v1/agentrt/ledger/debt?line=<seat id> serves the entries of
 * agent-config/TECH_DEBT.md whose domain is one the line's seat sits, with where the file was read. A file it could
 * not read comes back measured false with why: that is said, never a 0. The register keeps no date per entry, so
 * how old the oldest is is not measured.
 */

export const debtPath = (line: string) => `/api/v1/agentrt/ledger/debt?line=${encodeURIComponent(line)}`
/** Every line's debt, counted per domain (the owed page without a line). */
export const DEBT_ALL_PATH = '/api/v1/agentrt/ledger/debt'

export type DebtEntry = { id: string; priority?: string; title: string; state?: string; domain?: string; evidence?: string; fix?: string; ratchet?: string; /** The commit that added it, from the map's walk of the file's history. */ first_seen?: { commit?: string; at?: string } }
export type LineDebt = {
  line?: string
  measured: boolean
  why?: string
  count?: number
  domains?: string[]
  entries?: DebtEntry[]
  source?: { repo?: string; path?: string; commit?: string; at?: string; ages_measured?: boolean }
  /** The oldest dated entry and its whole days since first seen; null while no entry is dated. Absent on an older platform. */
  oldest_id?: string | null
  oldest_days?: number | null
  /** Without line: the count per domain, and the entries that name no domain. */
  by_domain?: Record<string, number>
  no_domain?: string[]
}

/** The debt read out of the platform's answer; a malformed one is unread data, never an empty one. */
export function lineDebtOf(body: unknown): LineDebt {
  const o = body as LineDebt | null
  if (!o || typeof o.measured !== 'boolean' || (o.entries != null && !Array.isArray(o.entries))) throw new Error('debt: unexpected answer')
  return { ...o, entries: (o.entries ?? []).filter(e => e && typeof e.id === 'string' && typeof e.title === 'string') }
}

/** The age of the oldest entry, as the read says it (oldest_id, oldest_days); the page never works it out itself. */
export const DEBT_AGE_NOT_MEASURED = 'oldest: not measured — the debt read serves no age'
export const DEBT_AGE_WALKING = 'oldest: not measured yet — the map has not finished walking TECH_DEBT.md\'s history'
export const DEBT_AGE_UNDATED = 'oldest: not measured — no entry of the line is dated'
export function debtOldestText(d: LineDebt): string {
  if (typeof d.oldest_days === 'number' && d.oldest_id) return `oldest: ${d.oldest_id}, ${d.oldest_days} day${d.oldest_days === 1 ? '' : 's'}`
  if (d.source?.ages_measured === false) return DEBT_AGE_WALKING
  if (!('oldest_days' in d)) return DEBT_AGE_NOT_MEASURED
  return DEBT_AGE_UNDATED
}

const RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 }

/** The debt section as the page and the text say it: the count and the entries, worst priority first, or why not. */
export type DebtView = { count: number | null; entries: DebtEntry[]; reason: string | null; source: string | null; oldest: string | null }
export function debtView(read: Read<LineDebt> | undefined): DebtView {
  if (!read) return { count: null, entries: [], reason: 'not read: the debt was not asked for', source: null, oldest: null }
  if (!read.ok) return { count: null, entries: [], reason: `not read (${read.reason})`, source: null, oldest: null }
  const d = read.data
  if (!d.measured) return { count: null, entries: [], reason: `not measured: ${d.why ?? 'the platform did not say why'}`, source: null, oldest: null }
  const entries = [...(d.entries ?? [])].sort((a, b) => (RANK[a.priority ?? ''] ?? 9) - (RANK[b.priority ?? ''] ?? 9) || a.id.localeCompare(b.id))
  const s = d.source
  const source = s ? `${s.path ?? 'TECH_DEBT.md'}${s.commit ? ` at ${s.repo ?? ''}@${s.commit.slice(0, 9)}` : ''}${d.domains?.length ? `, domain ${d.domains.join(', ')}` : ''}` : null
  const count = d.count ?? entries.length
  return { count, entries, reason: null, source, oldest: count ? debtOldestText(d) : null }
}
