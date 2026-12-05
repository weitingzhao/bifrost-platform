import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { engineQueryKey } from '@/api/engine'
import { useEngineLive } from '@/api/engineLive'
import { ENGINE_LAWS_PATH, ENGINE_LAWS_QUERY, engineLawsOn, fetchLawsAnswer } from '@/api/lawRegister'
import { fetchMapSearch, mapSearchText } from '@/api/catalogSearch'
import { useNamespaceGroups } from '@/lib/cluster/useNamespaceGroups'
import { LOOP_MENU } from '@/lib/shell/loopFrame'
import { formatShellHash } from '@/lib/shell/consoleRoutes'
import { lawHref, lawName } from '@/pages/shell/owner/lawRegisterModel'
import { useOwnerIssues } from '@/pages/shell/owner/OwnerIssues'
import { lawTitle } from './lawBookModel'
import { fromMap, type Hit } from './searchModel'

/** The Console's own part of the index (its menus, the laws, the Owner's issues, the namespaces) from reads the page
 *  already makes (shared caches), and which of them could not be read. Domains and seats are the map's (useMapSearch). */
export function useSearchIndex(): { hits: Hit[]; unread: string[] } {
  const engineLive = useEngineLive()
  const lawsViaEngine = engineLawsOn(engineLive.data)
  const laws = useQuery({
    queryKey: lawsViaEngine ? engineQueryKey(ENGINE_LAWS_PATH, { ...ENGINE_LAWS_QUERY }) : ['agentrt', 'laws', 'answer'],
    queryFn: ({ signal }) => fetchLawsAnswer(lawsViaEngine, signal), enabled: !engineLive.isLoading, staleTime: 60_000, retry: false,
  })
  const issues = useOwnerIssues().q
  const groups = useNamespaceGroups()
  return useMemo(() => {
    const hits: Hit[] = []
    for (const menu of LOOP_MENU) for (const tab of menu.tabs) hits.push({ kind: 'page', id: `${menu.id}/${tab.label}`, title: `${menu.label} · ${tab.label}`, detail: menu.segment, href: tab.href })
    for (const l of laws.data?.laws ?? []) hits.push({ kind: 'law', id: lawName(l), title: `${lawName(l)} ${lawTitle(l.text)}`, detail: l.where, href: lawHref(l.law) })
    for (const i of issues.data?.issues ?? []) hits.push({ kind: 'issue', id: i.issue, title: `${i.issue} ${i.title}`, detail: [i.stage, i.to].filter(Boolean).join(' · '), href: formatShellHash('command', new URLSearchParams({ section: 'issues', stage: i.stage ?? 'open' }).toString()) })
    for (const [domain, names] of groups) for (const n of names) hits.push({ kind: 'namespace', id: n, title: n, detail: `owned by ${domain}`, href: formatShellHash('infrastructure', 'section=cluster') })
    const unread = [laws.isError && 'laws', issues.isError && 'issues'].filter((x): x is string => !!x)
    return { hits, unread }
  }, [laws.data, laws.isError, issues.data, issues.isError, groups])
}

/** A domain's place on the map. */
export const domainOnMap = (id: string): string => formatShellHash('loop-map', new URLSearchParams({ domain: id }).toString())

/** The map's hits for `text`, asked once typing pauses (250 ms); total and note as the map gives them. */
export function useMapSearch(text: string): { hits: Hit[]; total: number; note?: string; loading: boolean; error: string | null } {
  const [q, setQ] = useState(mapSearchText(text))
  useEffect(() => {
    const t = setTimeout(() => setQ(mapSearchText(text)), 250)
    return () => clearTimeout(t)
  }, [text])
  const r = useQuery({
    queryKey: engineQueryKey('/engine/v1/catalog', { read: 'search', q }), queryFn: ({ signal }) => fetchMapSearch(q, 50, signal),
    enabled: q !== '', staleTime: 60_000, retry: false,
  })
  return useMemo(() => ({
    hits: (r.data?.hits ?? []).map(h => fromMap(h, domainOnMap)), total: r.data?.total ?? 0,
    ...(r.data?.note ? { note: r.data.note } : {}),
    loading: q !== '' && r.isLoading, error: r.isError ? (r.error instanceof Error ? r.error.message : String(r.error)) : null,
  }), [r.data, r.isLoading, r.isError, r.error, q])
}
