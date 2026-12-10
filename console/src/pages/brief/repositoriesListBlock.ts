/*
 * Repositories (#brief?b=repositories-list; line 0-foundation-decouple): which repositories we manage, what each is for,
 * and whether each is in place. In place is in the list (bifrost-trade-infra k8s/cicd/repositories.yaml) and in Gitea;
 * the Map joins the two (GET /api/v1/catalog/repositories, engine catalog · repositories) and says which each is.
 * One in the list and not made yet is being made, and one retired is retired: neither is counted. One in Gitea that the
 * list does not have is what falls short.
 */

import { defineBlocks } from './blockRegistry'
import type { Cell } from './briefCells'
import { muted } from './briefCells'
import { blockSource } from './blockSource'
import type { CardSummary } from './cards/cardTypes'
import { ctDate } from './ctDate'
import { DOMAINS } from './scopeDomains'
import { type CardFace, type Face, answerObject, sourceBlock } from './sourceBlock'

export const REPOSITORIES_LIST_BLOCKS = defineBlocks('repositories-list')

const STATES = ['in_use', 'not_built', 'not_registered', 'retired'] as const
export type RepoRow = {
  name: string; state: (typeof STATES)[number]; purpose?: string; tier?: string; domain?: string
  public: boolean | null; last_commit: string | null; used_by: { repo: string; version?: string }[]
}
export type RepositoriesListAnswer = { rows: RepoRow[]; uses_not_read: string[] }

/** The answer checked, or it throws: one the Map could not measure is a reason, never an empty list. */
export function repositoriesListOf(body: unknown): RepositoriesListAnswer {
  answerObject(body, 'Repositories')
  const a = body as { measured?: unknown; note?: unknown; rows?: unknown; uses_not_read?: unknown }
  if (a.measured !== true) throw new Error(typeof a.note === 'string' && a.note ? a.note : 'the Map has not measured the repositories')
  if (!Array.isArray(a.rows)) throw new Error('repositories: unexpected answer: no rows')
  for (const r of a.rows as Partial<RepoRow>[]) if (typeof r?.name !== 'string' || !STATES.includes(r.state as RepoRow['state'])) throw new Error('repositories: unexpected answer: a row without a name or a known state')
  return { rows: (a.rows as RepoRow[]).map(r => ({ ...r, used_by: r.used_by ?? [] })), uses_not_read: Array.isArray(a.uses_not_read) ? (a.uses_not_read as string[]) : [] }
}

export const REPOSITORIES_LIST_SOURCE = blockSource<RepositoriesListAnswer>({
  name: 'repositories-list', label: 'repositories', engine: { group: 'catalog', name: 'repositories', params: {} },
  parse: repositoriesListOf, page: { staleTime: 60_000, retry: false },
})

/** The groups they stand in: what a mistake in one would cost. */
const GROUPS: { name: string; about: string; has: (r: RepoRow) => boolean }[] = [
  { name: 'Not in the list', about: 'in Gitea, and nobody put it in the list', has: r => r.state === 'not_registered' },
  { name: 'Base', about: 'a mistake here stops everything', has: r => r.tier === 'foundation' },
  { name: 'Shared', about: 'others are built on it', has: r => r.tier === 'shared' },
  { name: 'Applications', about: 'each stands by itself', has: r => r.tier === 'payload' },
  { name: 'Experiments', about: 'for a while', has: r => r.tier === 'experiment' },
  { name: 'Other', about: 'the list gives it a place of its own', has: () => true },
]
const RETIRED = { name: 'Retired', about: 'kept, read only' }
export type RepoGroup = { name: string; about: string; rows: RepoRow[] }
export function groupsOf(rows: readonly RepoRow[]): RepoGroup[] {
  const of = GROUPS.map(g => ({ name: g.name, about: g.about, rows: [] as RepoRow[] })), gone: RepoRow[] = []
  for (const r of rows) (r.state === 'retired' ? gone : of[GROUPS.findIndex(g => g.has(r))]!.rows).push(r)
  return [...of, { ...RETIRED, rows: gone }].filter(g => g.rows.length)
}

/** Its domain as the pages name it; the list names the map's. */
const keeper = (r: RepoRow) => (r.domain ? DOMAINS.find(d => d.id === r.domain || d.map?.includes(r.domain!))?.name ?? r.domain : null)
const DAY = 86_400_000
/** When its main last moved, as a person says it: Today, Yesterday, 4 days ago, Aug 21. */
export function lastChange(at: string | null, now: number): string | null {
  const t = at ? Date.parse(at) : NaN
  if (Number.isNaN(t)) return null
  const days = Math.round((Date.parse(ctDate(now)) - Date.parse(ctDate(t))) / DAY)
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 30 ? `${days} days ago` : new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', ...(days > 300 ? { year: 'numeric' } : {}) })
}

function rowOf(r: RepoRow, now: number): Cell[] {
  const kept = keeper(r), change = lastChange(r.last_commit, now), uses = r.used_by.map(u => u.repo.replace(/^bifrost-/, '')).join(', ')
  return [
    { text: r.name, sub: r.state === 'not_registered' ? 'In Gitea and not in the list' : `${r.state === 'not_built' ? 'Being made. ' : ''}${r.purpose ?? ''}`, ...(r.state === 'not_registered' ? { tone: 'down' as const } : {}) },
    kept ? { text: kept } : muted('Nobody'),
    uses ? { text: uses } : muted('–'),
    r.public == null ? muted('Not read') : { text: r.public ? 'Public' : 'Private' },
    r.state === 'not_built' ? { text: 'Being made' } : change ? { text: change } : muted('Not read'),
  ]
}

function table(a: RepositoriesListAnswer, now: number): Face {
  return {
    rows: groupsOf(a.rows).flatMap(g => [[{ text: `${g.name}, ${g.rows.length}`, sub: g.about, head: true }] as Cell[], ...g.rows.map(r => rowOf(r, now))]),
    ...(a.uses_not_read.length ? { notes: [`Not read for what they use: ${a.uses_not_read.join(', ')}; Used by may lack them.`] } : {}),
  }
}

/** How many are in place, of all that should be. */
export const inPlace = (rows: readonly RepoRow[]) => ({ good: rows.filter(r => r.state === 'in_use').length, of: rows.filter(r => r.state === 'in_use' || r.state === 'not_registered').length })
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
export function saysOf(rows: readonly RepoRow[]): string {
  const is = (s: RepoRow['state']) => rows.filter(r => r.state === s), live = [...is('in_use'), ...is('not_registered')], off = is('not_registered'), shut = live.filter(r => r.public === false).length, open = live.filter(r => r.public === true).length, unread = live.length - open - shut, making = is('not_built').length, gone = is('retired').length
  const seen = [open ? `${open} public` : '', shut ? `${shut} private` : '', unread ? `${unread} not read` : ''].filter(Boolean).join(', ')
  return [
    off.length ? `${count(live.length, 'repository', 'repositories')}, ${off.length} of them not in the list: ${off.map(r => r.name).join(', ')}.` : `${count(live.length, 'repository', 'repositories')}, each where the list says.`,
    seen ? `${seen}.` : '', gone ? `${gone} retired.` : '', making ? `${making} being made.` : '',
  ].filter(Boolean).join(' ')
}

/** The card carries the rows its widget draws, so they are the ones its number was counted from. */
export type RepoCard = CardSummary & { repositories?: RepoRow[] }
function card(a: RepositoriesListAnswer): CardFace & Pick<RepoCard, 'repositories'> {
  const { good, of } = inPlace(a.rows), off = a.rows.filter(r => r.state === 'not_registered')
  return {
    main: { value: String(good), unit: 'in place' }, gauge: { good, of, what: 'repositories in place' }, say: saysOf(a.rows), state: off.length ? 'watch' : 'clear', repositories: a.rows,
    exceptions: off.slice(0, 3).map(r => ({ key: 'idle' as const, text: r.name, aside: 'not in the list', href: '#brief?b=repositories-list' })),
  }
}

export const REPOSITORIES_LIST = sourceBlock({
  ids: REPOSITORIES_LIST_BLOCKS, source: REPOSITORIES_LIST_SOURCE, scope: 'every repository we keep', unit: 'in place',
  frame: {
    columns: ['Repository', 'Kept by', 'Used by', 'Seen by', 'Last change'],
    cols: [{ width: '46%', narrow: '66%', wrap: 'any' }, { narrow: '34%', role: 'text', wrap: 'word', narrowWrap: 'normal' }, { role: 'text', wrap: 'any', hideNarrow: true }, { role: 'text', hideNarrow: true }, { role: 'text', hideNarrow: true }],
  },
  table, card,
})
export const repositoriesListBlock = REPOSITORIES_LIST.build
