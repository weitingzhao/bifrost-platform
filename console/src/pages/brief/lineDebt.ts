import type { Read } from './briefCells'

/*
 * A line's technical debt (10-cockpit/I16): GET /api/v1/agentrt/ledger/debt?line=<seat id> serves the entries of
 * agent-config/TECH_DEBT.md whose domain is one the line's seat sits, with where the file was read. A file it could
 * not read comes back measured false with why: that is said, never a 0. The register keeps no date per entry, so
 * how old the oldest is is not measured.
 */

export const debtPath = (line: string) => `/api/v1/agentrt/ledger/debt?line=${encodeURIComponent(line)}`

export type DebtEntry = { id: string; priority?: string; title: string; state?: string; domain?: string; evidence?: string; fix?: string; ratchet?: string }
export type LineDebt = {
  line?: string
  measured: boolean
  why?: string
  count?: number
  domains?: string[]
  entries?: DebtEntry[]
  source?: { repo?: string; path?: string; commit?: string; at?: string }
}

/** The debt read out of the platform's answer; a malformed one is unread data, never an empty one. */
export function lineDebtOf(body: unknown): LineDebt {
  const o = body as LineDebt | null
  if (!o || typeof o.measured !== 'boolean' || (o.entries != null && !Array.isArray(o.entries))) throw new Error('debt: unexpected answer')
  return { ...o, entries: (o.entries ?? []).filter(e => e && typeof e.id === 'string' && typeof e.title === 'string') }
}

/** What the register keeps no record of: the age of an entry. */
export const DEBT_AGE_NOT_MEASURED = 'oldest: not measured — TECH_DEBT.md keeps no date per entry (its git history does; no read serves it)'

const RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 }

/** The debt section as the page and the text say it: the count and the entries, worst priority first, or why not. */
export type DebtView = { count: number | null; entries: DebtEntry[]; reason: string | null; source: string | null }
export function debtView(read: Read<LineDebt> | undefined): DebtView {
  if (!read) return { count: null, entries: [], reason: 'not read: the debt was not asked for', source: null }
  if (!read.ok) return { count: null, entries: [], reason: `not read (${read.reason})`, source: null }
  const d = read.data
  if (!d.measured) return { count: null, entries: [], reason: `not measured: ${d.why ?? 'the platform did not say why'}`, source: null }
  const entries = [...(d.entries ?? [])].sort((a, b) => (RANK[a.priority ?? ''] ?? 9) - (RANK[b.priority ?? ''] ?? 9) || a.id.localeCompare(b.id))
  const s = d.source
  const source = s ? `${s.path ?? 'TECH_DEBT.md'}${s.commit ? ` at ${s.repo ?? ''}@${s.commit.slice(0, 9)}` : ''}${d.domains?.length ? `, domain ${d.domains.join(', ')}` : ''}` : null
  return { count: d.count ?? entries.length, entries, reason: null, source }
}
