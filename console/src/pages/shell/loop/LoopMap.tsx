import { useQuery } from '@tanstack/react-query'
import { type DomainReference } from '@/domains/foundation/catalog/api/domainStatus'
import { domainHoldingsQuery, engineDistrictOn } from '@/domains/foundation/catalog/api/domainHoldings'
import { useEngineLive } from '@/api/engineLive'
import { useDomainStatusObservation } from '@/domains/foundation/observation-access'
import { formatShellHash } from '@/lib/shell/consoleRoutes'
import { useHashParam } from '@/lib/shell/useHashSection'

/*
 * The map (ISSUE-114): every domain the map line keeps (GET /catalog/status), what each owns (GET /catalog/domain) and
 * the paths between them — imports and events one domain makes of another (the status read's references). On a phone
 * the list, then one domain with the way back; on a wide screen both side by side. Nothing is drawn by hand.
 */
const mapHref = (domain?: string) => formatShellHash('loop-map', domain ? new URLSearchParams({ domain }).toString() : '')
const MUTED = 'text-xs text-muted-foreground'

function paths(refs: readonly DomainReference[], id: string) {
  const out = refs.filter(r => r.from === id && r.to !== id)
  const inn = refs.filter(r => r.to === id && r.from !== id)
  const label = (r: DomainReference) => `${r.kind === 'event' ? `${r.events ?? 0} events` : r.imports === 0 ? 'registered, no use measured' : `${r.imports} imports${r.prod_imports != null ? ` (${r.prod_imports} in production code)` : ''}`}${r.wrong_way ? ' · wrong way' : ''}`
  return { out: out.map(r => ({ other: r.to, label: label(r), wrong: !!r.wrong_way })), inn: inn.map(r => ({ other: r.from, label: label(r), wrong: !!r.wrong_way })) }
}

function DomainDetail({ id, refs }: { id: string; refs: readonly DomainReference[] }) {
  const engineLive = useEngineLive()
  // The shared holdings read (through the engine's district read where it serves it), the one City and the cluster use.
  const page = useQuery({ ...domainHoldingsQuery(id, engineDistrictOn(engineLive.data)), enabled: !engineLive.isLoading, staleTime: 300_000, retry: false })
  const p = paths(refs, id)
  const owns = page.data ? [['Go packages', page.data.packages.length], ['Console groups', page.data.groups.length], ['Other paths', page.data.paths.length], ['Workloads', page.data.workloads.length], ['Tables', page.data.tables?.length ?? 0]] as const : null
  const Side = ({ title, list }: { title: string; list: { other: string; label: string; wrong: boolean }[] }) => <div className="flex flex-col gap-1">
    <p className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
    {list.length === 0 ? <p className={`m-0 ${MUTED}`}>None</p> : list.map(x => <a key={`${title}-${x.other}-${x.label}`} href={mapHref(x.other)}
      className="flex min-h-10 items-center justify-between gap-2 rounded-lg px-2 text-sm text-foreground no-underline hover:bg-secondary">
      <span className="font-semibold">{x.other}</span><span className={x.wrong ? 'text-xs text-[var(--color-warning)]' : MUTED}>{x.label}</span></a>)}
  </div>
  return <section aria-label={`Domain ${id}`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--card-fill)] p-3.5" data-map-domain={id}>
    <a href={mapHref()} className="text-sm text-foreground no-underline lg:hidden">‹ All domains</a>
    <h3 className="m-0 text-base font-semibold">{id}</h3>
    {page.isError ? <p className={`m-0 ${MUTED}`}>What it owns could not be read.</p>
      : !owns ? <p className={`m-0 ${MUTED}`}>Reading…</p>
      : <dl className="m-0 grid grid-cols-2 gap-2 sm:grid-cols-5">{owns.map(([k, v]) => <div key={k} className="flex flex-col rounded-lg border border-[var(--card-border)] px-2.5 py-1.5"><dd className="m-0 text-lg font-semibold tabular-nums">{v}</dd><dt className={MUTED}>{k}</dt></div>)}</dl>}
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Side title="Uses" list={p.out} />
      <Side title="Used by" list={p.inn} />
    </div>
    <a href={formatShellHash('status', new URLSearchParams({ domain: id }).toString())} className="text-sm">Open in Platform · Health</a>
  </section>
}

export function LoopMap() {
  const status = useDomainStatusObservation()
  const picked = useHashParam('domain')
  const domains = status.data?.domains ?? []
  const refs = status.data?.references ?? []
  if (status.isError && !status.data) return <p role="alert" className="m-0 text-sm">The map could not be read. Unknown.</p>
  if (!status.data) return <p className={`m-0 ${MUTED}`}>Reading the map…</p>
  return <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[18rem_1fr]" data-loop-map>
    <nav aria-label="Domains" className={`flex flex-col gap-1 ${picked ? 'hidden lg:flex' : ''}`}>
      <p className={`m-0 ${MUTED}`}>{`${domains.length} domains · ${refs.length} paths between them`}</p>
      {domains.map(d => {
        const p = paths(refs, d.id)
        return <a key={d.id} href={mapHref(d.id)} aria-current={picked === d.id ? 'page' : undefined}
          className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-transparent px-3 text-foreground no-underline hover:bg-secondary aria-[current=page]:border-[var(--primary)]">
          <span className="font-semibold">{d.id}</span><span className={MUTED}>{`uses ${p.out.length} · used by ${p.inn.length} · ${d.overall}`}</span></a>
      })}
    </nav>
    {picked ? <DomainDetail id={picked} refs={refs} /> : <p className={`m-0 hidden ${MUTED} lg:block`}>Pick a domain to see what it owns and the paths to the others.</p>}
  </div>
}
