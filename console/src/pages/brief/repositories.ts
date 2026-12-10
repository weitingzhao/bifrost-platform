/*
 * The repositories we keep, for the map's inventory (map-inventory): what each is for, who keeps it, what uses it and
 * when it last changed. The Map joins the list (bifrost-trade-infra k8s/cicd/repositories.yaml) and Gitea (GET
 * /api/v1/catalog/repositories, engine catalog · repositories) and says of each: in use, being made, retired, or in
 * Gitea and not in the list.
 */

import { blockSource } from './blockSource'
import { ctDate } from './ctDate'
import { DOMAINS } from './scopeDomains'
import { answerObject } from './sourceBlock'

const STATES = ['in_use', 'not_built', 'not_registered', 'retired'] as const
export type RepoRow = {
  name: string; state: (typeof STATES)[number]; purpose?: string; tier?: string; domain?: string
  public: boolean | null; last_commit: string | null; used_by: { repo: string; version?: string }[]
}
export type RepositoriesAnswer = { rows: RepoRow[]; uses_not_read: string[] }

/** The answer checked, or it throws: one the Map could not measure is a reason, never an empty list. */
export function repositoriesOf(body: unknown): RepositoriesAnswer {
  answerObject(body, 'Repositories')
  const a = body as { measured?: unknown; note?: unknown; rows?: unknown; uses_not_read?: unknown }
  if (a.measured !== true) throw new Error(typeof a.note === 'string' && a.note ? a.note : 'the Map has not measured the repositories')
  if (!Array.isArray(a.rows)) throw new Error('repositories: unexpected answer: no rows')
  for (const r of a.rows as Partial<RepoRow>[]) if (typeof r?.name !== 'string' || !STATES.includes(r.state as RepoRow['state'])) throw new Error('repositories: unexpected answer: a row without a name or a known state')
  return { rows: (a.rows as RepoRow[]).map(r => ({ ...r, used_by: r.used_by ?? [] })), uses_not_read: Array.isArray(a.uses_not_read) ? (a.uses_not_read as string[]) : [] }
}

export const REPOSITORIES = blockSource<RepositoriesAnswer>({
  name: 'repositories', label: 'repositories', engine: { group: 'catalog', name: 'repositories', params: {} },
  parse: repositoriesOf, page: { staleTime: 60_000, retry: false }, for: ['map-inventory'],
})

/** The groups they stand in: what a mistake in one would cost. */
const GROUPS: { name: string; about: string; has: (r: RepoRow) => boolean }[] = [
  { name: 'Not in the list', about: 'in Gitea, and nobody put it in the list', has: r => r.state === 'not_registered' },
  { name: 'Base', about: 'a mistake here stops everything', has: r => r.tier === 'foundation' },
  { name: 'Shared', about: 'others are built on it', has: r => r.tier === 'shared' },
  { name: 'Applications', about: 'each stands by itself', has: r => r.tier === 'payload' },
  { name: 'Trials', about: 'for a while', has: r => r.tier === 'experiment' },
  { name: 'Other', about: 'the list gives it a place of its own', has: () => true },
]
export type RepoGroup = { name: string; about: string; rows: RepoRow[] }
/** The ones kept now, in their groups; a retired one is in none. */
export function groupsOf(rows: readonly RepoRow[]): RepoGroup[] {
  const of = GROUPS.map(g => ({ name: g.name, about: g.about, rows: [] as RepoRow[] }))
  for (const r of rows) if (r.state !== 'retired') of[GROUPS.findIndex(g => g.has(r))]!.rows.push(r)
  return of.filter(g => g.rows.length)
}

/** Its domain as the pages name it; the list names the map's. */
export const keeper = (r: RepoRow): { id: string | null; name: string } | null => { const d = DOMAINS.find(x => x.id === r.domain || x.map?.includes(r.domain ?? '')); return d ? { id: d.id, name: d.name } : r.domain ? { id: null, name: r.domain } : null }
const DAY = 86_400_000
/** When its main last moved, as a person says it: Today, Yesterday, 4 days ago, Aug 21. */
export function lastChange(at: string | null, now: number): string | null {
  const t = at ? Date.parse(at) : NaN
  if (Number.isNaN(t)) return null
  const days = Math.round((Date.parse(ctDate(now)) - Date.parse(ctDate(t))) / DAY)
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 30 ? `${days} days ago` : new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', ...(days > 300 ? { year: 'numeric' } : {}) })
}

/** The bifrost- every name begins with says nothing in a list of them. */
export const usersOf = (r: RepoRow): string => r.used_by.map(u => u.repo.replace(/^bifrost-/, '')).join(', ')
