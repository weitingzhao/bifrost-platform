import { useEnvironmentRegistry } from '@/api/environmentRegistry'
import { resolveTradeFrontendUrls, tradeFrontendEnvOptions } from '@/lib/tradeFrontendUrls'
import { useEffect, useState } from 'react'
import { resolveConsoleHash, type EntryRouteId } from '@/lib/shell/consoleRoutes'

const LINKS: Record<EntryRouteId, readonly [string, string][]> = {
  command: [['Inbox', '#command'], ['Decisions & questions', '#command?section=waiting'], ['Tickets', '#command?section=tickets'], ['Laws', '#command?section=laws'], ['Audit conclusions', '#command?section=audit'], ['Ledgers', '#command?section=ledgers'], ['History', '#records?tab=closed']],
  crew: [['Capability evidence', '#crew?section=capability-evidence'], ['Laws, skills & tools', '#crew?section=instruments'], ['Rules & reference', '#crew?section=references']],
  work: [['Activity', '#work?section=activity'], ['Plan', '#work?section=plan'], ['Delivery', '#work?section=delivery'], ['Releases', '#releases'], ['Delivery boundaries', '#work?section=delivery-boundaries'], ['CI', '#work?section=ci'], ['History', '#records?tab=work'], ['Commit lineage', '#work?section=commit-lineage']],
  services: [['Overview', '#services'], ['Versions', '#services?section=versions'], ['Applications', '#services?section=applications'], ['Plugins', '#data?section=plugins'], ['Market data', '#data?section=market-data'], ['IB Flex', '#data?section=flex'], ['Research', '#data?section=research'], ['IB connectivity', '#ib']],
  system: [['Overview', '#system'], ['Status', '#status'], ['Cluster', '#infrastructure?section=cluster'], ['Network', '#infrastructure?section=network'], ['Hosts', '#infrastructure?section=hosts'], ['Storage & backup', '#infrastructure?section=backup'], ['Bus', '#observation?layer=flows'], ['Audit', '#records?tab=audit'], ['Patrol', '#records?tab=patrol']],
}

export function DomainNav({ entry, vertical = false }: { entry: EntryRouteId; vertical?: boolean }) {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => { const sync = () => setHash(window.location.hash); window.addEventListener('hashchange', sync); return () => window.removeEventListener('hashchange', sync) }, [])
  const canonical = resolveConsoleHash(hash.slice(1)).canonical
  const links = LINKS[entry]
  const trade = (useEnvironmentRegistry(), resolveTradeFrontendUrls())
  const current = (href: string) => {
    if (canonical === href || (canonical === '#crew' && href === '#crew?section=capability-evidence')) return true
    const [path, query] = href.split('?')
    if (!query || canonical.split('?')[0] !== path) return false
    const params = new URLSearchParams(canonical.split('?')[1])
    return [...new URLSearchParams(query)].every(([key, value]) => params.get(key) === value)
  }
  return <nav aria-label={`${entry[0].toUpperCase()}${entry.slice(1)} navigation`} className={vertical ? 'flex min-w-0 flex-col gap-1 px-3 pb-3' : 'flex min-w-0 flex-wrap gap-1 border-b border-[var(--table-rule)] px-3 py-2'}>
    {entry === 'services' && tradeFrontendEnvOptions().map(({ id: env }) => <a key={env} href={trade[env]} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center px-2 text-sm">Trade · {env} ↗</a>)}
    {links.map(([label, href]) => <a key={href} href={href} aria-current={current(href) ? 'page' : undefined}
      className="inline-flex min-h-11 items-center rounded px-2 py-2 text-sm text-foreground no-underline hover:bg-secondary aria-[current=page]:bg-secondary">{label}</a>)}
  </nav>
}
