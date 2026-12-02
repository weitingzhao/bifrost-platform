import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { engineQueryKey } from '@/api/engine'
import { useEngineLive } from '@/api/engineLive'
import { ENGINE_LAWS_PATH, ENGINE_LAWS_QUERY, engineLawsOn, fetchLawsAnswer } from '@/api/lawRegister'
import { engineSeatsOn, fetchSeatRoster, seatsQueryKey } from '@/domains/coordination/communication/seatRoster'
import { useDomainStatusObservation } from '@/domains/foundation/observation-access'
import { useNamespaceGroups } from '@/lib/cluster/useNamespaceGroups'
import { LOOP_MENU } from '@/lib/shell/loopFrame'
import { formatShellHash } from '@/lib/shell/consoleRoutes'
import { lawHref, lawName } from '@/pages/shell/owner/lawRegisterModel'
import { useOwnerIssues } from '@/pages/shell/owner/OwnerIssues'
import { lawTitle } from './lawBookModel'
import type { Hit } from './searchModel'

/** The search index from reads the Console already makes (shared caches), and which of them could not be read. */
export function useSearchIndex(): { hits: Hit[]; unread: string[] } {
  const engineLive = useEngineLive()
  const lawsViaEngine = engineLawsOn(engineLive.data)
  const laws = useQuery({
    queryKey: lawsViaEngine ? engineQueryKey(ENGINE_LAWS_PATH, { ...ENGINE_LAWS_QUERY }) : ['agentrt', 'laws', 'answer'],
    queryFn: ({ signal }) => fetchLawsAnswer(lawsViaEngine, signal), enabled: !engineLive.isLoading, staleTime: 60_000, retry: false,
  })
  const seatsViaEngine = engineSeatsOn(engineLive.data)
  const seats = useQuery({ queryKey: seatsQueryKey(seatsViaEngine), queryFn: ({ signal }) => fetchSeatRoster(seatsViaEngine, signal), enabled: !engineLive.isLoading, staleTime: 300_000, retry: false })
  const issues = useOwnerIssues().q
  const domains = useDomainStatusObservation()
  const groups = useNamespaceGroups()
  return useMemo(() => {
    const hits: Hit[] = []
    for (const menu of LOOP_MENU) for (const tab of menu.tabs) hits.push({ kind: 'page', id: `${menu.id}/${tab.label}`, title: `${menu.label} · ${tab.label}`, detail: menu.segment, href: tab.href })
    for (const l of laws.data?.laws ?? []) hits.push({ kind: 'law', id: lawName(l), title: `${lawName(l)} ${lawTitle(l.text)}`, detail: l.where, href: lawHref(l.law) })
    for (const i of issues.data?.issues ?? []) hits.push({ kind: 'issue', id: i.issue, title: `${i.issue} ${i.title}`, detail: [i.stage, i.to].filter(Boolean).join(' · '), href: formatShellHash('command', new URLSearchParams({ section: 'issues', stage: i.stage ?? 'open' }).toString()) })
    for (const d of domains.data?.domains ?? []) hits.push({ kind: 'domain', id: d.id, title: d.id, detail: `overall ${d.overall}`, href: formatShellHash('loop-map', new URLSearchParams({ domain: d.id }).toString()) })
    for (const s of seats.data?.seats ?? []) if (!s.ended) hits.push({ kind: 'line', id: s.seat, title: s.name || s.seat, detail: [s.domain, s.kind].filter(Boolean).join(' · '), href: formatShellHash('work', 'section=activity') })
    for (const [domain, names] of groups) for (const n of names) hits.push({ kind: 'namespace', id: n, title: n, detail: `owned by ${domain}`, href: formatShellHash('infrastructure', 'section=cluster') })
    const unread = [laws.isError && 'laws', issues.isError && 'issues', domains.isError && 'domains', seats.isError && 'lines'].filter((x): x is string => !!x)
    return { hits, unread }
  }, [laws.data, laws.isError, issues.data, issues.isError, domains.data, domains.isError, seats.data, seats.isError, groups])
}
