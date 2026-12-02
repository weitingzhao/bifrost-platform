const INFRASTRUCTURE_CATEGORIES = [
  'nodes',
  'workloads',
  'governance',
  'observability',
] as const

export type InfrastructureCategory = (typeof INFRASTRUCTURE_CATEGORIES)[number]

/** Known application-stack domain ids from platform-api service readiness. */
const APPLICATION_DOMAIN_IDS = [
  'database',
  'redis',
  'gpu',
  'warehouse',
  'workers',
  'applications',
  'cicd',
] as const

export type ApplicationDomainCategory = (typeof APPLICATION_DOMAIN_IDS)[number]

/** Facility / placement constraint categories (former Rocket → Placement page). */
export const FACILITY_CATEGORIES = ['node_pools', 'policy_matrix', 'ci_readiness'] as const

export type FacilityCategory = (typeof FACILITY_CATEGORIES)[number]

export type ClusterCategory =
  | InfrastructureCategory
  | ApplicationDomainCategory
  | FacilityCategory
  | string

export type ClusterDimension = 'application' | 'infrastructure' | 'facility'

const CLUSTER_CATEGORY_PARAM = 'category'

export const INFRASTRUCTURE_CATEGORY_LABELS: Record<InfrastructureCategory, string> = {
  nodes: 'Nodes',
  workloads: 'Workloads',
  governance: 'Governance',
  observability: 'Observability',
}

export const FACILITY_CATEGORY_LABELS: Record<FacilityCategory, string> = {
  node_pools: 'Node pools',
  policy_matrix: 'Policy matrix',
  ci_readiness: 'CI readiness',
}

/** A domain card's headline: the platform's own summary (service readiness), never a purpose written here. */
export function applicationDomainHeadline(domain: {
  id: string
  summary: string
}): { headline: string; detail?: string } {
  return { headline: domain.summary.trim() || domain.id }
}

export function isInfrastructureCategory(value: string): value is InfrastructureCategory {
  return (INFRASTRUCTURE_CATEGORIES as readonly string[]).includes(value)
}

export function isApplicationDomainCategory(value: string): value is ApplicationDomainCategory {
  return (APPLICATION_DOMAIN_IDS as readonly string[]).includes(value)
}

export function isFacilityCategory(value: string): value is FacilityCategory {
  return (FACILITY_CATEGORIES as readonly string[]).includes(value)
}

function isClusterCategory(value: string | null | undefined): value is ClusterCategory {
  if (value == null || value === '') return false
  return (
    isInfrastructureCategory(value) ||
    isApplicationDomainCategory(value) ||
    isFacilityCategory(value)
  )
}

export function categoryDimension(category: ClusterCategory): ClusterDimension {
  if (isInfrastructureCategory(category)) return 'infrastructure'
  if (isFacilityCategory(category)) return 'facility'
  return 'application'
}

export function parseCategoryFromUrl(url: URL = new URL(window.location.href)): ClusterCategory | null {
  const raw = url.searchParams.get(CLUSTER_CATEGORY_PARAM)
  return isClusterCategory(raw) ? raw : null
}

export function writeCategoryToUrl(category: ClusterCategory | null): void {
  const url = new URL(window.location.href)
  if (category == null) {
    url.searchParams.delete(CLUSTER_CATEGORY_PARAM)
  } else {
    url.searchParams.set(CLUSTER_CATEGORY_PARAM, category)
  }
  window.history.pushState({}, '', url)
}
