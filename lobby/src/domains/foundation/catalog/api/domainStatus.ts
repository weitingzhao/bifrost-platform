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
