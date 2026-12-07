import { loopFrameOn } from '@/lib/shell/loopFrame'
import { useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SectionBand, ViewState, StatusChip } from '@bifrost/ui'
import { readQuality } from '@bifrost/ui/city/observation'
import { ActionLink, GroupFold, Lamp, StateRow } from '@/components/layout/consoleLayoutV0'
import { healthOf, isSignedOutError, type Health } from '@/components/layout/consoleLayoutV0Model'
import { useDomainStatusObservation } from '@/domains/foundation/observation-access'
import { useNowMs } from '@/hooks/useNowMs'
import { DomainName } from '@/components/shell/DomainName'
import { scrollAfterShell, useHashParam } from '@/lib/shell/useHashSection'
import {
  fetchCatalogIndex,
  fetchOverlap,
  fetchPackageUsers,
  fetchPool,
  LIGHTS,
  type ClassCheck,
  type DomainStatusResponse,
  type DomainReference,
  type DomainStatusRow,
  type RepoCount,
} from '@/domains/foundation/catalog/api/domainStatus'
import { domainHoldingsQuery } from '@/domains/foundation/catalog/api/domainHoldings'
import { operatorTime } from '@/lib/shell/operatorClock'

/*
 * Status → Domains: each domain's four lights from GET /catalog/status (map line, segment 4, 2026-11-20). The page
 * shows what was kept; a light that was not measured says unknown, never good. Worst first; a row opens to the
 * numbers each light was read from.
 */

const RANK: Record<string, number> = { bad: 3, problem: 2, unknown: 1, good: 0 }
/**
 * A light in the four status words, for the map's own good / problem / bad: good is ok, problem degraded, bad
 * failing, anything else unknown (never guessed into ok). Unknown stays a hollow lamp.
 */
const word = (value: string): Health => healthOf(value)

function Dot({ value, label, size = 'sm' }: { value: string; label: string; size?: 'sm' | 'md' }) {
  return <Lamp health={word(value)} size={size} label={`${label}: ${word(value)}`} data-light={value} />
}

/** What the domain owns (GET /catalog/domain, through the engine's district read) once the row is opened. */
function Owns({ id }: { id: string }) {
  const q = useQuery({ ...domainHoldingsQuery(id, true), retry: false, staleTime: 60_000 })
  if (q.isLoading) return <ViewState kind="loading" title="Reading what it owns…" rows={1} cols={3} />
  if (q.isError || q.data == null) return <StateRow kind="notwired" title="What it owns could not be read: unknown." />
  const p = q.data
  const parts = [
    ['Go packages', p.packages.length],
    ['console groups', p.groups.length],
    ['paths', p.paths.length],
    ['workloads', p.workloads.length],
    ['tables', (p.tables ?? []).length],
  ] as const
  return <p className="m-0 text-xs" data-owns={id}>Owns: {parts.map(([k, n]) => `${n} ${k}`).join(' · ')}</p>
}

/** The domain's district in City: the address World reads (`#city?at=<id>`, World ↔ Console 2026-11-23). */
const cityDistrictHref = (id: string) => `#city?at=${encodeURIComponent(id)}`

function Row({ d, picked }: { d: DomainStatusRow; picked: boolean }) {
  const [open, setOpen] = useState(false)
  const health = word(d.overall)
  return (
    <li
      className={`v0-panel list-none px-3 py-2 ${picked ? 'outline outline-2 -outline-offset-1 outline-[var(--primary)]' : ''}`}
      data-domain={d.id}
      data-picked={picked || undefined}
      aria-current={picked ? 'true' : undefined}
    >
      <details className="group/row" onToggle={e => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary className="flex cursor-pointer list-none flex-col gap-1 [&::-webkit-details-marker]:hidden">
          <span className="flex min-h-10 min-w-0 items-center gap-2">
            <span aria-hidden className="inline-block w-3 shrink-0 text-[12px] text-muted-foreground transition-transform group-open/row:rotate-90">▸</span>
            <DomainName id={d.id} className="text-[13px] font-semibold text-foreground" />
            <span className="inline-flex shrink-0" data-light={d.overall} aria-label={`Overall: ${health}`} title={`Overall: ${health} (${d.overall})`}><StatusChip status={health} /></span>
            <ActionLink href={cityDistrictHref(d.id)} className="ml-auto shrink-0" onClick={e => e.stopPropagation()}>
              Open in City
            </ActionLink>
          </span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-1 pl-5 text-[12px] text-muted-foreground">
            {LIGHTS.map(([k, label]) => (
              <span key={k} className="inline-flex items-center gap-1"><Dot value={d[k].value} label={label} />{label}</span>
            ))}
          </span>
        </summary>
        <div className="flex flex-col gap-2 border-t border-[var(--table-rule)] pb-1 pt-2">
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            {LIGHTS.map(([k, label]) => (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{label} · {word(d[k].value)}</dt>
                <dd className="m-0 break-words">{d[k].why}</dd>
              </div>
            ))}
          </dl>
          {open ? <Owns id={d.id} /> : null}
        </div>
      </details>
    </li>
  )
}

/** One place's equation; opened, its off-map entries and, for the cluster and the database, what a whole namespace row covers. */
function PlaceRow({ c }: { c: RepoCount }) {
  const [open, setOpen] = useState(false)
  const canOpen = c.entries > 0 || (c.stale_rows ?? 0) > 0 || (c.root_group_only ?? 0) > 0 || c.repo === 'cluster' || c.repo === 'platform-db'
  return (
    <>
      <tr data-repo={c.repo} className="border-t border-[var(--table-rule)]">
        <td className="break-all" data-label="Place">
          {canOpen ? (
            <button type="button" className="min-h-10 cursor-pointer text-left underline decoration-dotted" aria-expanded={open} onClick={() => setOpen(!open)}>{c.repo}</button>
          ) : c.repo}
          {c.whole ? ' (tenant: inside not looked at)' : ''}{c.measured ? '' : ' (not measured)'}
        </td>
        {/* On a phone On map and Off map fold into Total's cell (World's 390 walk, 2026-11-25): nothing is dropped. */}
        <td className="text-right" data-label="Total">{c.total}<span className="block text-[11px] text-muted-foreground sm:hidden">{`${c.on_map} on · ${c.off_map} off`}</span></td>
        <td className="hidden text-right sm:table-cell" data-label="On map">{c.on_map}</td>
        <td className="hidden text-right sm:table-cell" data-label="Off map">{c.off_map}</td>
        <td className={`text-right ${c.gap !== 0 ? 'text-destructive' : ''}`} data-gap={c.gap} data-label="Gap">{c.gap}</td>
        <td className="text-right" data-stale={c.stale_rows ?? ''} data-label="Rows covering nothing">{c.stale_rows ?? ''}</td>
      </tr>
      {open ? <tr><td colSpan={6}><PoolEntries repo={c.repo} /></td></tr> : null}
    </>
  )
}

function PoolEntries({ repo }: { repo: string }) {
  const q = useQuery({ queryKey: ['status', 'pool', repo], queryFn: () => fetchPool(repo), retry: false, staleTime: 60_000 })
  if (q.isLoading) return <ViewState kind="loading" title="Reading the off-map entries…" rows={2} cols={4} />
  if (q.isError || q.data == null) return <StateRow kind="notwired" title="The off-map entries could not be read: unknown." />
  const p = q.data
  const byNs = (p.covered ?? []).filter(x => x.by_namespace).length
  return (
    <div className="py-1" data-pool={repo}>
      {(p.root_group_only ?? []).length > 0 ? <p className="m-0 break-all" data-root-group-only={p.root_group_only!.length}>Covered only by the front end&apos;s root group: {p.root_group_only!.join(', ')}</p> : null}
      {(p.stale_rows ?? []).length > 0 ? <p className="m-0 break-all" data-stale-rows={p.stale_rows!.length}>Rows covering nothing: {p.stale_rows!.join(', ')}</p> : null}
      {p.covered ? <p className="m-0" data-by-namespace={byNs}>On the map only by a whole namespace&apos;s row: {byNs} of {p.covered.length}</p> : null}
      {p.entries.length === 0 ? <p className="m-0 text-muted-foreground">No off-map entry.</p> : (
        <table className="w-full tabular-nums" data-phone="cards">
          <thead><tr className="text-left text-muted-foreground"><th className="font-normal">Entry</th><th className="font-normal">Kind</th><th className="text-right font-normal">Files</th><th className="font-normal">First seen</th><th className="font-normal">Review</th></tr></thead>
          <tbody>
            {p.entries.map(e => (
              <tr key={e.path} data-entry={e.path} className="border-t border-[var(--table-rule)]">
                <td className="break-all" data-label="Entry">{e.path}</td>
                <td data-label="Kind">{e.kind}</td>
                <td className="text-right" data-label="Files">{e.files}</td>
                <td data-label="First seen">{e.first_seen ? new Date(e.first_seen).toLocaleDateString() : ''}</td>
                <td data-label="Review">{e.review ? `${e.review.verdict}${e.review.domain ? ` ${e.review.domain}` : ''}` : 'not reviewed'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

/** Who uses whom across domains: Go imports (production, test) and events, from the status the workers kept. */
function References({ s }: { s: DomainStatusResponse }) {
  const raw = s.references as DomainReference[] | null | undefined
  if (raw === undefined) return null
  const refs = raw ?? []
  return (
    <div className="flex flex-col gap-2" aria-label="Cross-domain uses">
      <h4 className="m-0 text-[13px] font-semibold text-foreground">Cross-domain uses</h4>
      {raw === null ? <p className="m-0 text-xs text-muted-foreground">The domain graph was not measured: unknown.</p> : (
        <table className="w-full text-xs tabular-nums" data-phone="cards">
          <thead>
            <tr className="text-left text-muted-foreground"><th className="font-normal">From → to</th><th className="font-normal">Kind</th><th className="text-right font-normal">Prod imports</th><th className="text-right font-normal">Test imports</th><th className="text-right font-normal">Events</th><th className="text-right font-normal">Unregistered</th><th className="font-normal">Wrong way</th></tr>
          </thead>
          <tbody>
            {refs.map(r => (
              <tr key={`${r.kind ?? 'import'} ${r.from} ${r.to}`} data-reference={`${r.kind ?? 'import'}:${r.from}>${r.to}`} className="border-t border-[var(--table-rule)]">
                <td data-label="From → to"><span className="inline-flex flex-wrap items-center gap-1"><DomainName id={r.from} /> → <DomainName id={r.to} /><span className="font-normal text-muted-foreground sm:hidden">· {r.kind ?? 'import'}</span></span></td>
                <td className="hidden sm:table-cell" data-label="Kind">{r.kind ?? 'import'}</td>
                <td className="text-right" data-label="Prod imports">{r.prod_imports ?? r.imports}</td>
                <td className="text-right" data-label="Test imports">{r.test_imports ?? ''}</td>
                <td className="text-right" data-label="Events">{r.events ?? ''}</td>
                <td className="text-right" data-label="Unregistered">{(r.kind ?? 'import') === 'import' ? r.unregistered : ''}</td>
                <td data-label="Wrong way">{r.wrong_way ? 'yes' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {s.references_to_base != null ? <p className="m-0 text-xs text-muted-foreground">Production imports of the base: {s.references_to_base}</p> : null}
    </div>
  )
}

/** Who uses each Go package (GET /catalog/users), read when opened; packages used by most other domains first. */
function PackageUsersBlock() {
  const [open, setOpen] = useState(false)
  const q = useQuery({ queryKey: ['status', 'package-users'], queryFn: fetchPackageUsers, retry: false, staleTime: 300_000, enabled: open })
  const rows = (q.data?.packages ?? []).map(p => {
    const others = new Set([...p.user_domains.prod, ...p.user_domains.test, ...p.user_domains.event].filter(d => d !== p.domain))
    return { p, others: [...others].sort() }
  }).sort((a, b) => b.others.length - a.others.length || a.p.package.localeCompare(b.p.package))
  return (
    <details className="text-xs" onToggle={e => setOpen((e.currentTarget as HTMLDetailsElement).open)} aria-label="Package users">
      <summary className="flex min-h-10 cursor-pointer items-center text-[13px] font-semibold text-foreground">Package users</summary>
      {!open ? null : q.isLoading ? <ViewState kind="loading" title="Reading who uses each package…" rows={3} cols={4} />
        : q.isError || q.data == null ? <StateRow kind="notwired" title="Package users could not be read: unknown." />
        : !q.data.measured ? <StateRow kind="notwired" title={q.data.note ?? 'Not measured: unknown.'} />
        : (
          <table className="w-full tabular-nums" data-phone="cards">
            <thead><tr className="text-left text-muted-foreground"><th className="font-normal">Package</th><th className="font-normal">Domain</th><th className="text-right font-normal">Prod</th><th className="text-right font-normal">Test</th><th className="text-right font-normal">Event</th><th className="font-normal">Other domains using it</th></tr></thead>
            <tbody>
              {rows.map(({ p, others }) => (
                <tr key={p.package} data-package={p.package} className="border-t border-[var(--table-rule)]">
                  <td className="break-all" data-label="Package">{p.package}</td>
                  <td data-label="Domain"><DomainName id={p.domain} /></td>
                  <td className="text-right" data-label="Prod">{p.users.prod.length}</td>
                  <td className="text-right" data-label="Test">{p.users.test.length}</td>
                  <td className="text-right" data-label="Event">{p.users.event.length}</td>
                  <td data-label="Other domains using it">{others.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
    </details>
  )
}

/**
 * Sessions against domains (GET /catalog/overlap, 8-4-cadence task 2026-12-07): how many sessions changed another
 * domain's files in the last days and which domains several sessions changed, read when opened (the page's first
 * reads stay status and index). Record only: nothing here blocks a commit.
 */
function SessionOverlapBlock() {
  const [open, setOpen] = useState(false)
  const q = useQuery({ queryKey: ['status', 'overlap'], queryFn: fetchOverlap, retry: false, staleTime: 300_000, enabled: open })
  const o = q.data
  const shared = (o?.domains ?? []).filter(d => d.sessions.length > 1).sort((a, b) => b.sessions.length - a.sessions.length || a.domain.localeCompare(b.domain))
  return (
    <details className="text-xs" onToggle={e => setOpen((e.currentTarget as HTMLDetailsElement).open)} aria-label="Session overlap">
      <summary className="flex min-h-10 cursor-pointer items-center text-[13px] font-semibold text-foreground">Session overlap</summary>
      {!open ? null : q.isLoading ? <ViewState kind="loading" title="Reading which sessions changed which domains…" rows={2} cols={4} />
        : q.isError || o == null ? <StateRow kind="notwired" title="Session overlap could not be read: unknown." />
        : (
          <div className="flex flex-col gap-2" data-overlap-days={o.window.days}>
            <p className="m-0" data-overlap-totals>
              Last {o.window.days} days: {o.totals.sessions} sessions · {o.totals.sessions_crossing} changed another domain&apos;s files ({o.totals.out_of_domain_files} files) · {o.totals.domains_shared} domains changed by more than one session
              {o.totals.sessions_unseated > 0 ? ` · ${o.totals.sessions_unseated} sessions with no seat not judged` : ''}
              {o.totals.commits_unread > 0 ? ` · ${o.totals.commits_unread} of ${o.totals.commits} commits not read yet: the counts are still growing` : ''}
            </p>
            {shared.length > 0 ? (
              <table className="w-full tabular-nums" data-phone="cards">
                <thead><tr className="text-left text-muted-foreground"><th className="font-normal">Domain</th><th className="text-right font-normal">Sessions</th><th className="text-right font-normal">From outside</th><th className="text-right font-normal">Overlapping in time</th></tr></thead>
                <tbody>
                  {shared.map(d => (
                    <tr key={d.domain} data-overlap-domain={d.domain} className="border-t border-[var(--table-rule)]">
                      <td data-label="Domain"><DomainName id={d.domain} /></td>
                      <td className="text-right" data-label="Sessions">{d.sessions.length}</td>
                      <td className="text-right" data-label="From outside">{d.sessions.filter(u => !u.own).length}</td>
                      <td className="text-right" data-label="Overlapping in time">{(d.overlaps ?? []).length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </div>
        )}
    </details>
  )
}

const gapOf = (c: ClassCheck) => (c.measured ? c.not_registered.length + c.not_live.length + (c.problems ?? []).length : -1)

function Names({ label, names }: { label: string; names: readonly string[] }) {
  if (names.length === 0) return <span className="text-muted-foreground">0</span>
  return <details className="inline-block align-top"><summary className="cursor-pointer font-semibold text-foreground underline decoration-[var(--color-lamp-yellow)] decoration-2 underline-offset-2">{names.length}</summary>
    <p className="m-0 mt-1 max-w-[40rem] break-words font-normal text-foreground" aria-label={label}>{names.join(', ')}</p></details>
}

/**
 * Each registry the map compares with the running system (GET /catalog/status checks[]): what the system has that
 * the registry misses, and what the registry holds that is not running. The widest gaps first; names open on a click.
 */
function RegistryChecks({ checks }: { checks: readonly ClassCheck[] }) {
  if (checks.length === 0) return null
  const rows = [...checks].sort((a, b) => gapOf(b) - gapOf(a) || a.class.localeCompare(b.class))
  return (
    <div className="flex flex-col gap-2" aria-label="Registries against the running system">
      <h4 className="m-0 text-[13px] font-semibold text-foreground">Registries against the running system</h4>
      <div className="overflow-x-auto" role="region" aria-label="Registry checks table" tabIndex={0}>
      <table data-phone="cards" className="w-full text-xs tabular-nums [&_th]:px-2 [&_td]:px-2 [&_th]:py-2 [&_td]:py-2 [&_td]:align-top">
        <thead>
          <tr className="text-left text-muted-foreground"><th className="font-normal">Class</th><th className="text-right font-normal">Registered</th><th className="text-right font-normal">Live</th><th className="font-normal">Running, not registered</th><th className="font-normal">Registered, not running</th></tr>
        </thead>
        <tbody>
          {rows.map(c => (
            <tr key={c.class} data-check={c.class} className="border-t border-[var(--table-rule)]">
              <td className="font-mono" data-label="Class">{c.class}</td>
              {c.measured ? <>
                <td className="text-right" data-label="Registered">{c.registered}</td>
                <td className="text-right" data-label="Live">{c.live}</td>
                <td data-label="Running, not registered"><Names label={`${c.class} running, not registered`} names={c.not_registered} /></td>
                <td data-label="Registered, not running"><span className="flex flex-col items-end sm:items-start"><Names label={`${c.class} registered, not running`} names={c.not_live} />{(c.problems ?? []).length ? <span className="mt-1 inline-flex flex-wrap items-center gap-2 break-words text-foreground"><StatusChip status="degraded" />Breaks its own rules: {c.problems!.join('; ')}</span> : null}</span></td>
              </> : <td colSpan={4} className="text-muted-foreground" data-label="Compared">Not compared: {c.note ?? 'unknown'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  )
}

/** Total = on map + off map for every repository, the platform database and the cluster (perceive first, 2026-11-20). */
function Coverage({ s }: { s: DomainStatusResponse }) {
  const inv = s.inventory ?? []
  const ix = useQuery({ queryKey: ['status', 'catalog-index'], queryFn: fetchCatalogIndex, retry: false, staleTime: 300_000 })
  if (inv.length === 0) return null
  const by = Object.entries(s.off_map_by_domain ?? {}).sort((a, b) => b[1] - a[1])
  const notReconciled = (ix.data?.classes ?? []).filter(c => c.check !== 'scanned')
  return (
    <div className="flex flex-col gap-2" aria-label="Map coverage">
      <h4 className="m-0 text-[13px] font-semibold text-foreground">Map coverage</h4>
      <div className="overflow-x-auto" role="region" aria-label="Coverage table" tabIndex={0}>
      <table data-phone="cards" className="w-full text-xs tabular-nums sm:min-w-[36rem] [&_th]:px-2 [&_td]:px-2 [&_th]:py-2 [&_td]:py-2">
        <thead>
          <tr className="text-left text-muted-foreground"><th className="font-normal">Place</th><th className="text-right font-normal">Total</th><th className="hidden text-right font-normal sm:table-cell">On map</th><th className="hidden text-right font-normal sm:table-cell">Off map</th><th className="text-right font-normal">Gap</th><th className="text-right font-normal"><span className="sm:hidden">Stale rows</span><span className="hidden sm:inline">Rows covering nothing</span></th></tr>
        </thead>
        <tbody>
          {inv.map(c => <PlaceRow key={c.repo} c={c} />)}
        </tbody>
      </table>
      </div>
      {by.length > 0 ? <p className="m-0 text-xs text-muted-foreground">Off-map entries by claimed domain: {by.map(([d, n]) => `${d} ${n}`).join(' · ')}</p> : null}
      {ix.isError ? <p className="m-0 text-xs text-muted-foreground">Which classes are reconciled could not be read: unknown.</p> : null}
      <RegistryChecks checks={s.checks ?? []} />
      {notReconciled.length > 0 ? (
        <p className="m-0 text-xs text-muted-foreground" data-not-reconciled={notReconciled.length}>
          Not reconciled with the real system ({notReconciled.length} of {ix.data!.classes.length} classes; the map cannot see what is missing from them): {notReconciled.map(c => `${c.class} (${c.check})`).join(', ')}
        </p>
      ) : null}
    </div>
  )
}

export function DomainStatusSummary() {
  const q = useDomainStatusObservation()
  const at = new Date(useNowMs()).toISOString()
  return <DomainStatusContent query={q} evidence={q.evidence && !loopFrameOn() ? (
    <p className="m-0 text-xs text-muted-foreground" aria-label="Domain read evidence">
      Read quality: {readQuality([q.evidence], at)} · Source: {q.evidence.source}
      {' · Source time: '}{q.evidence.evaluatedAt ?? 'Unknown'}
      {' · Received: '}{q.evidence.receivedAt}
      {' · Refresh deadline: '}{q.evidence.expiresAt ?? 'Unknown'}
    </p>
  ) : null} />
}

/** The Domains section's header: a band that folds the section. */
const band = (meta?: ReactNode) => <SectionBand id="domains" title="Domains" meta={meta} persistKey="console#status" />

/** Preserve the backend response and state; shared reads can replace the caller independently. */
export function DomainStatusContent({ query: q, evidence }: { query: {
  data?: DomainStatusResponse
  isLoading: boolean
  isError: boolean
  error: unknown
}; evidence?: ReactNode }) {
  let body: ReactNode
  let meta: ReactNode
  if (q.isLoading) {
    body = <ViewState kind="loading" title="Loading domain status…" rows={4} cols={4} />
  } else if (q.isError || q.data == null) {
    const message = q.error instanceof Error ? q.error.message : 'domain status request failed'
    body = isSignedOutError(q.error)
      ? <StateRow kind="signedout" title="Sign in to read domain status" detail={`Domain status could not be read: ${message}. Each domain's state is unknown.`} />
      : <StateRow kind="failed" title="Domain status could not be read" detail={`${message}. Each domain's state is unknown.`} />
  } else {
    meta = `${q.data.domains.length} domains`
    body = <DomainRows s={q.data} />
  }
  return (
    <section aria-label="Domain status" className="flex w-full min-w-0 flex-col gap-3">
      {band(meta)}
      <div className="flex min-w-0 flex-col gap-3">
        {evidence}
        {body}
      </div>
    </section>
  )
}

/**
 * The rows, with the address's domain picked (`#status?domain=<id>`): the page scrolls to that row and marks it
 * selected (the selection mark, not a state colour). An id the table does not hold is said, and nothing is
 * scrolled or marked.
 */
function DomainRows({ s }: { s: DomainStatusResponse }) {
  const asked = useHashParam('domain')
  const picked = asked != null && s.domains.some(d => d.id === asked) ? asked : null
  useEffect(() => {
    if (picked == null) return
    return scrollAfterShell(() => [...document.querySelectorAll('li[data-domain]')].find(e => e.getAttribute('data-domain') === picked), { block: 'center' })
  }, [picked])
  const rows = [...s.domains].sort((a, b) => (RANK[b.overall] ?? 1) - (RANK[a.overall] ?? 1) || a.id.localeCompare(b.id))
  const counts = ['bad', 'problem', 'unknown', 'good'].map(v => [v, rows.filter(r => r.overall === v).length] as const).filter(([, n]) => n > 0)
  const detail = <><Coverage s={s} /><References s={s} /><PackageUsersBlock /><SessionOverlapBlock /></>
  return (
    <>
      {asked != null && picked == null ? <StateRow kind="empty" title={`domain ${asked} is not on the map`} /> : null}
      {rows.length === 0 ? (
        <StateRow kind="empty" title={s.note ?? 'No domain status kept yet.'} />
      ) : (
        <>
          <p className="m-0 text-[13px] text-muted-foreground">
            {rows.length} domains · {counts.map(([v, n]) => `${n} ${word(v)}`).join(' · ')}
            {s.at ? ` · computed ${operatorTime(s.at, { seconds: true })}` : ''}
            {s.commit ? ` · table ${s.commit.slice(0, 8)}` : ''}
          </p>
          <ul className="m-0 grid grid-cols-1 items-start gap-2 p-0 lg:grid-cols-2 2xl:grid-cols-3">{rows.map(d => <Row key={d.id} d={d} picked={d.id === picked} />)}</ul>
          {/* Map coverage and who uses whom are the map's detail: folded in the Loop frame. */}
          {loopFrameOn() ? <GroupFold title="Map coverage and who uses whom">{detail}</GroupFold> : <div className="flex min-w-0 flex-col gap-3">{detail}</div>}
        </>
      )}
      <GroupFold title="How to read the four lights">
        <p className="m-0 max-w-[72ch] text-xs leading-5 text-muted-foreground">Four lights per domain, dots in this order: alive (ready replicas of its workloads on the map), interfaces (requests and 5xx to its contract routes in the last hour, or the last day when the hour has under 20; under 20 in a day is too few to judge), boundary (imports against the tiers in or out of it), fresh (the table and the cluster were scanned in the last three rounds). Overall is the worst light. Hollow is unknown: not measured, never counted as good. Map coverage: for every repository, the platform database and the cluster, total (counted from the tree) = on map (a row covers it) + off map (in the pool of what the map cannot perceive); a gap that is not 0 means the scan missed something and turns every fresh light bad. A tenant&apos;s repository is one entry: its inside is not looked at this round. Covered only by the front end&apos;s root group: directories no narrower group names, owned only because the root group catches everything (a new directory lands there). A compared class (node) lists what its registry misses (live, not registered) and what it holds that is not live. Rows covering nothing: rows of the place&apos;s table whose directory, file, workload or table is no longer there (removed but still registered). A place opens to its off-map entries (and, for the cluster and the database, how many are on the map only by a whole namespace&apos;s row). Cross-domain uses: who uses whom above the base; import rows count pairs of packages by production and by test code, unregistered the production pairs the used domain&apos;s contract does not name; event rows count the event types one domain publishes that the other consumes. Package users: for each Go package, the packages that use it by production imports, test imports and events (event stays empty while the bus registry names components, not packages). Session overlap: for the last days, the sessions whose commits changed files of a domain their seat does not own, and per domain the sessions that changed it (from outside: not its owner&apos;s seat; overlapping in time: pairs whose first-to-last change spans cross); a session with no seat is not judged.</p>
      </GroupFold>
    </>
  )
}
