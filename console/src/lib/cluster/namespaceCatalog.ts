/**
 * Workload explorer tabs: one per domain that owns namespaces in the map's ownership table (its "workloads" rows, read
 * through GET /catalog/domain), the storage service view, and All. Which namespace belongs where is the map's word;
 * nothing here lists namespaces by hand. A namespace no domain claims is under All only.
 */
export type NsFilterType = string

/** Namespaces by owning domain, from the map; empty while it is read. */
export type NamespaceGroups = ReadonlyMap<string, readonly string[]>
export const NO_GROUPS: NamespaceGroups = new Map()

/** Kubernetes' own namespaces that hold nothing of ours to look at. */
export const DEPRECATED_NAMESPACES = new Set(['default', 'kube-node-lease', 'kube-public'])

export function nsFilterForNamespace(k8sName: string, groups: NamespaceGroups): NsFilterType {
  for (const [domain, names] of groups) if (names.includes(k8sName)) return domain
  return 'all'
}

export function allowedNamespaceNames(filter: NsFilterType, groups: NamespaceGroups): string[] | null {
  if (filter === 'all' || filter === 'storage') return null
  return [...(groups.get(filter) ?? [])]
}

/** The whole-namespace rows of each domain's workloads (a "<namespace>/<name>" row is one workload, not a namespace). */
export function namespaceGroupsOf(pages: readonly { domain: string; workloads: readonly unknown[] }[]): NamespaceGroups {
  const out = new Map<string, string[]>()
  for (const p of pages) {
    const names = p.workloads
      .map(r => (r && typeof r === 'object' && typeof (r as { path?: unknown }).path === 'string' ? (r as { path: string }).path : ''))
      .filter(path => path !== '' && !path.includes('/'))
    if (names.length > 0) out.set(p.domain, names)
  }
  return out
}
