import { authedFetch, parseError } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'

/** A catalog read through the engine (group catalog). */
function catalogRead(read: string, params: Record<string, string | undefined> = {}): Promise<unknown> {
  return readThroughEngine<unknown>('catalog', read, params)
}

/** One light: good, problem, bad or unknown, and the numbers it was read from. */
export type DomainLight = { value: string; why: string }

export type DomainStatusRow = {
  id: string
  overall: string
  alive: DomainLight
  interfaces: DomainLight
  boundary: DomainLight
  fresh: DomainLight
  /** Set by the route when it answers: the kept status is older than fresh_within_seconds. */
  stale?: boolean
}

/** GET /api/v1/catalog/status: the four lights per domain the workers kept after the last scan round. */
export type DomainStatusResponse = {
  version: number
  at?: string
  /** How old this answer may be and still count as fresh (three scan rounds). */
  fresh_within_seconds?: number
  /** Set by the route when it answers, from at and fresh_within_seconds. */
  stale?: boolean
  /** The scan round this status was computed after: its start, seconds in all and by repository, and the repositories whose scan failed. */
  round?: { started: string; seconds: number; repos: Record<string, number>; failed: string[] }
  commit?: string
  domains: DomainStatusRow[]
  note?: string
} & DomainStatusInventory

export const LIGHTS = [
  ['alive', 'Alive'],
  ['interfaces', 'Interfaces'],
  ['boundary', 'Boundary'],
  ['fresh', 'Fresh'],
] as const

/**
 * `parts` names the status's top-level fields to answer (the platform always adds version, at, commit, freshness and
 * note): `domains` is the lights alone, about 6.5 KB of the ~240 KB whole. A platform older than parts= answers all.
 */
export async function fetchDomainStatus(options?: { signal?: AbortSignal; parts?: string }): Promise<DomainStatusResponse> {
  const path = options?.parts ? `/api/v1/catalog/status?parts=${encodeURIComponent(options.parts)}` : '/api/v1/catalog/status'
  const r = await authedFetch('domain status', path, { signal: options?.signal })
  if (!r.ok) throw await parseError('domain status', r)
  const v = (await r.json()) as DomainStatusResponse
  if (v == null || !Array.isArray(v.domains)) throw new Error('domain status: incomplete answer; the lights are not known')
  return v
}

/** One repository's (or the platform database's, or the cluster's) equation: total = on map + off map. */
export type RepoCount = {
  repo: string
  commit: string
  measured: boolean
  whole?: boolean
  total: number
  on_map: number
  off_map: number
  gap: number
  entries: number
  /** Rows of the table that cover nothing (absent from an older platform). */
  stale_rows?: number
  /** Front-end directories only the root group covers (absent from an older platform). */
  root_group_only?: number
}

export type DomainStatusInventory = {
  inventory?: RepoCount[]
  off_map_by_domain?: Record<string, number>
  /** The JSON says null when the domain graph was not measured (read it as DomainReference[] | null); absent from an older platform. */
  references?: DomainReference[]
  references_to_base?: number
  /** Classes compared with the running system beyond the trees (absent from an older platform). */
  checks?: ClassCheck[]
}

/** One class compared with the running system: what its registry misses and what it holds that is not there. */
export type ClassCheck = { class: string; registered: number; live: number; not_registered: string[]; not_live: string[]; problems?: string[]; measured: boolean; note?: string }

/** GET /api/v1/catalog/index: each class of thing and whether the machine reconciles it with the real system. */
export type CatalogClass = { class: string; what: string; check: 'scanned' | 'registry' | 'unseen' | 'out-of-scope' | string; ruling?: string; note?: string }
export type CatalogIndexResponse = { classes: CatalogClass[]; scanned?: number; registry_only?: number; unseen?: number; out_of_scope?: number }

export async function fetchCatalogIndex(): Promise<CatalogIndexResponse> {
  const v = (await catalogRead('index')) as CatalogIndexResponse
  if (v == null || !Array.isArray(v.classes)) throw new Error('catalog index: incomplete answer')
  return v
}

/** GET /api/v1/catalog/domain?id=: what one domain owns (rows by kind) and its contract. */
export type DomainPage = {
  id: string
  packages: unknown[]
  groups: unknown[]
  paths: unknown[]
  workloads: unknown[]
  tables?: unknown[]
  note?: string
}

/** One use of a domain by another (GET /catalog/status references): Go imports (production and test) or events. */
export type DomainReference = {
  kind?: string
  from: string
  to: string
  imports: number
  prod_imports?: number
  test_imports?: number
  events?: number
  registered: number
  unregistered: number
  wrong_way: boolean
}

/** One thing the map cannot perceive in a place (GET /catalog/unperceived). */
export type PoolEntry = { path: string; kind: string; files: number; first_seen: string; review?: { verdict: string; domain?: string; reason?: string } }
export type PoolResponse = {
  repo: string
  measured: boolean
  note?: string
  entries: PoolEntry[]
  covered?: { path: string; by: string; by_namespace?: boolean }[]
  stale_rows?: string[]
  root_group_only?: string[]
}

export async function fetchPool(repo: string): Promise<PoolResponse> {
  const v = (await catalogRead('unperceived', { repo })) as PoolResponse
  if (v == null || !Array.isArray(v.entries)) throw new Error('off-map entries: incomplete answer')
  return v
}

/** Who uses one package, by kind (GET /catalog/users). */
export type UseLists = { prod: string[]; test: string[]; event: string[] }
export type PackageUsers = { package: string; domain: string; users: UseLists; user_domains: UseLists }
export type PackageUsersResponse = { commit?: string; measured: boolean; note?: string; packages: PackageUsers[] }

export async function fetchPackageUsers(): Promise<PackageUsersResponse> {
  const v = (await catalogRead('users')) as PackageUsersResponse
  if (v == null || !Array.isArray(v.packages)) throw new Error('package users: incomplete answer')
  return v
}

/** GET /catalog/overlap (through the engine): which sessions changed which domains' files in the last days. */
export type OverlapTotals = {
  commits: number
  /** Commits whose files the platform has not read yet; the counts grow until it is 0. */
  commits_unread: number
  sessions: number
  /** Sessions with no seat: their files are not judged in or out of a domain. */
  sessions_unseated: number
  sessions_crossing: number
  out_of_domain_files: number
  /** Domains more than one session changed in the window. */
  domains_shared: number
}
export type OverlapDomainUser = { session: string; seat?: string; own: boolean; files: number; first_at: string; last_at: string }
export type OverlapDomain = { domain: string; sessions: OverlapDomainUser[]; overlaps?: { a: string; b: string; from: string; to: string }[] }
export type OverlapResponse = { read_at: string; window: { from: string; to: string; days: number }; rule?: string; totals: OverlapTotals; domains: OverlapDomain[]; notes?: string[] }

export async function fetchOverlap(): Promise<OverlapResponse> {
  const v = (await catalogRead('overlap')) as OverlapResponse
  if (v == null || v.totals == null || !Array.isArray(v.domains)) throw new Error('session overlap: incomplete answer')
  return v
}
