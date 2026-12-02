import { useMemo } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { fetchDomainPage, fetchDomainStatus } from '@/domains/foundation/catalog/api/domainStatus'
import { namespaceGroupsOf, NO_GROUPS, type NamespaceGroups } from './namespaceCatalog'

/** Namespaces by owning domain, as the map's ownership table says (one domain page per domain, kept five minutes). */
export function useNamespaceGroups(): NamespaceGroups {
  const status = useQuery({ queryKey: ['cluster', 'catalog-status-ids'], queryFn: ({ signal }) => fetchDomainStatus({ signal }), staleTime: 300_000, retry: false })
  const ids = useMemo(() => (status.data?.domains ?? []).map(d => d.id), [status.data])
  const pages = useQueries({ queries: ids.map(id => ({ queryKey: ['catalog', 'domain', id], queryFn: () => fetchDomainPage(id), staleTime: 300_000, retry: false })) })
  const key = pages.map(p => p.dataUpdatedAt).join(',')
  return useMemo(() => {
    const read = ids.flatMap((id, i) => (pages[i]?.data ? [{ domain: id, workloads: pages[i].data!.workloads ?? [] }] : []))
    return read.length > 0 ? namespaceGroupsOf(read) : NO_GROUPS
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, key])
}
