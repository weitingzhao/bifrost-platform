import { useMemo } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useEngineLive } from '@/api/engineLive'
import { domainHoldingsQuery, domainLampsQuery, engineDistrictOn } from '@/domains/foundation/catalog/api/domainHoldings'
import { namespaceGroupsOf, NO_GROUPS, type NamespaceGroups } from './namespaceCatalog'

/**
 * Namespaces by owning domain, as the map's ownership table says, kept five minutes. Which domains there are comes
 * from the lights-only status read (parts=domains); what each owns from its holdings read, under the key City's
 * districts use, so on City it costs nothing more. Both go through the engine where it serves them, else the platform.
 * `enabled: false` reads nothing (a reader that needs the groups only sometimes).
 */
export function useNamespaceGroups(options: { enabled?: boolean } = {}): NamespaceGroups {
  const engineLive = useEngineLive()
  const on = (options.enabled ?? true) && !engineLive.isLoading
  const status = useQuery({ ...domainLampsQuery(engineLive.data), enabled: on, staleTime: 300_000, retry: false })
  const ids = useMemo(() => (status.data?.domains ?? []).map(d => d.id), [status.data])
  const viaEngine = engineDistrictOn(engineLive.data)
  const pages = useQueries({ queries: ids.map(id => ({ ...domainHoldingsQuery(id, viaEngine), enabled: on, staleTime: 300_000, retry: false })) })
  const key = pages.map(p => p.dataUpdatedAt).join(',')
  return useMemo(() => {
    const read = ids.flatMap((id, i) => (pages[i]?.data ? [{ domain: id, workloads: pages[i].data!.workloads ?? [] }] : []))
    return read.length > 0 ? namespaceGroupsOf(read) : NO_GROUPS
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, key])
}
