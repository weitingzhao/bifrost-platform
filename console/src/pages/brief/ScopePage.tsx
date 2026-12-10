import { useEffect, useMemo, useState } from 'react'
import { UndoToast } from '@bifrost/ui'
import { serverFetch } from '@/api/serverContact'
import { isSignedOutError } from '@/components/layout/consoleLayoutV0Model'
import { widgetsOf as orderedIds } from './arrangement'
import { CLASS_BY_ID, CLASS_IDS, type BandKind } from './blockRegistry'
import { BriefHead } from './BriefHead'
import { briefViewHeader, parseBriefHash } from './briefSpec'
import { KindIcon } from './cards/KindMark'
import { ProposalBar } from './ProposalBar'
import { type Scope, asText, proposalIn, scopeAddress, scopeOf, stepOf, textAddress } from './scope'
import { DomainBoard } from './DomainBoard'
import { boardOf, classesShown, everyView, scopeText } from './scopeBoard'
import type { Laid } from './scopeArrange'
import { useScopeData } from './scopeData'
import { ScopeStage } from './scopeStage'
import { type Counted, type Widgets, domainLine, numberOf, pageOf, textOf, widgetsOf } from './scopeWidgets'
import { PageTools } from './SummaryEditor'
import { type UserPages, useBriefPages } from './useBriefPages'
import type { ScopeData } from './widgets/widget'
import { ScopeFrame } from './ScopeFrame'
import { type Way, useWay } from './ways'
import { PickRow } from './PickRow'
import { TrustTop } from './TrustMark'
import { trustIn } from './trustPage'
import { guestHomes, inOrder, keptOrder, sparesOn, useKeptPage, useScopeArrange } from './useScopeArrange'
import { useBriefHead } from './useBriefHead'
import './widgetModules'
import './brief.css'

/*
 * One page, the lobby, and two rows that choose what it shows: whose (every domain or one) and what (every class or one).
 * A click on one leaves the other. The rows, the verdict and the three slots beside stand at the same place and size
 * whatever is chosen; only the middle changes, and its widgets are the registry's, picked by class and domain.
 */

const orderOf = (l: Laid) => orderedIds(l.a)
const sumSaid = (n: Counted) => `${n.total || !n.reading ? textOf(n.total) : ''}${n.reading ? '…' : ''}`
/** A page with the widgets picked alone on it. */
const narrowed = (l: Laid, ids: readonly string[] | null): Laid => (ids ? { ...l, a: { ...l.a, order: [...ids], groups: {} } } : l)

/** One class of a domain under all its classes: its number and its widgets, in the order kept for its own page. */
function ClassSection({ way, kind, dom, only, all, data, user }: { way: Way; kind: BandKind; dom: string; only: readonly string[] | undefined; all: Widgets; data: ScopeData; user: UserPages }) {
  const scope: Scope = { kind, dom, ...(only ? { only } : {}) }
  const page = useKeptPage(scope, all, user), view = pageOf(all, scope, data, orderOf(page.laid)), { ws: own, total: t } = numberOf(all, kind, dom, only)
  const ids = only ? inOrder(page.laid).filter(id => only.includes(id)) : []
  return (
    <section className="lf-sect" data-class={kind}>
      <h2><a href={scopeAddress({ kind, dom })}><KindIcon kind={kind} />{CLASS_BY_ID[kind].name}</a>{t ? <b {...(t.tone ? { 'data-tone': t.tone } : {})}>{textOf(t)}</b> : null}<span>{t ? t.what : view.reading ? 'reading' : own.length ? '' : 'no widget yet'}</span></h2>
      {own.length || page.widgets.size ? <ScopeStage scope={scope} view={view} laid={narrowed(page.laid, ids.length ? ids : null)} lone={ids.length === 1} widgets={page.widgets} sizes={page.sizes} editing={null} way={way} from={{ kind, dom, every: true }} /> : null}
    </section>
  )
}

/** The scope the address opens, followed as it changes. */
export function useScope(): Scope | null {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => { const on = () => setHash(window.location.hash); window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on) }, [])
  return useMemo(() => scopeOf(hash), [hash])
}

/** Left and right change the class, Escape leaves a widget; neither while the page is being edited. */
function useKeys(scope: Scope, text: boolean, done: (() => void) | null) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [role=menu], details[open], .lf-drop')) return
      if (done) { if (e.key === 'Escape') done(); return }
      const to = e.key === 'ArrowRight' ? stepOf(scope, 1) : e.key === 'ArrowLeft' ? stepOf(scope, -1) : e.key === 'Escape' && scope.only ? { ...scope, only: [] } : null
      if (to) window.location.hash = text ? textAddress(to) : scopeAddress(to)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [scope, text, done])
}

/** The map answers whoever is signed in. */
const isSignedOut = (d: ScopeData): boolean => d.map?.ok === false && isSignedOutError(d.map.reason)

/** The class pages a scope draws: its own, or each of them. */
const pagesOf = (s: Scope): Scope[] => (s.every ? CLASS_IDS.map(kind => ({ kind, dom: s.dom })) : [s])

export function ScopePage({ scope }: { scope: Scope }) {
  const { kind, dom, only, every } = scope
  const user = useBriefPages()
  const on = pagesOf(scope)
  const { data, readers, at, refresh } = useScopeData(dom, [...new Set(on.flatMap(s => guestHomes(user, s)))], on.flatMap(s => sparesOn(user, s)))
  const all = useMemo(() => widgetsOf(data), [data])
  const trust = useMemo(() => trustIn(all, scope), [all, scope])
  const hash = window.location.hash, hex = only || every ? null : proposalIn(hash), text = asText(hash)
  const page = useScopeArrange(scope, all, user, hex)
  const view = every ? everyView(all, dom, data, only) : pageOf(all, scope, data, orderOf(page.laid))
  const shown = every ? (dom == null ? [] : pagesOf({ kind, dom, every }).flatMap(s => keptOrder(s, all, user))) : inOrder(page.laid).flatMap(id => page.widgets.get(id) ?? [])
  const picked = only && shown.some(w => only.includes(w.id)) ? shown.filter(w => only.includes(w.id)) : null
  const one = picked?.length === 1 ? picked[0] : undefined
  // Widgets picked that the page does not have: an address from elsewhere. It is all of the page, and its address says so.
  const stale = !!only && !picked && !view.reading && !view.partial
  useEffect(() => { if (stale && !text) window.location.replace(scopeAddress({ ...scope, only: [] })) }, [stale, text, scope])
  useKeys(scope, text, page.editing?.done ?? null)
  // A widget just found says where the page stands instead.
  const found = page.spot != null
  // eslint-disable-next-line react-hooks/exhaustive-deps -- on entering a page, not when a found widget has been shown
  useEffect(() => { if (!found) window.scrollTo?.(0, 0) }, [dom])
  // One read per opening says the page was viewed, on which address (brief-use). A failure costs the page nothing.
  const seen = briefViewHeader(parseBriefHash(hash))
  useEffect(() => { serverFetch('/health', { cache: 'no-store', headers: { 'X-Bifrost-View': seen } }, { observe: false }).catch(() => undefined) }, [seen])
  const of = useBriefHead({ kind: one ? { level: 'widget', name: one.name, up: { name: 'Lobby', href: scopeAddress({ ...scope, only: [] }) } } : { level: 'lobby', name: 'Lobby' }, line: dom ? domainLine(dom) : null })
  const [way, setWay] = useWay(only?.length === 1)
  // A widget alone is no Summary: to choose it is to leave the widget.
  const choose = (w: Way) => { setWay(w); if (w === 'summary' && only?.length === 1) window.location.hash = scopeAddress({ ...scope, only: [] }) }
  const leave = () => { window.location.hash = scopeAddress(scope) }
  const stage = () => {
    if (text) return <pre className="brief-text" data-testid="brief-text">{view.reading ? 'reading the system…' : scopeText(all, scope, view, at)}</pre>
    // A Summary's tiles are its widgets: only those picked out of them have to be told. Balanced keeps the line with nothing to pick, so that what is under it does not move.
    const picks = shown.length > 1 && !page.editing && (way === 'balanced' || (way === 'summary' && picked)) ? <PickRow key={`${kind}/${dom}/${every}`} scope={scope} widgets={shown} picked={picked ?? []} lines={way === 'balanced' ? 1 : 2} sum={every ? '' : sumSaid(numberOf(all, kind, dom))} /> : way === 'balanced' ? <div className="lf-pickrow" /> : null
    if (every && dom == null) return <>{picks}<DomainBoard rows={boardOf(all)} reading={view.reading} /></>
    if (every) return <>{picks}{classesShown(all, scope).map(k => <ClassSection key={`${k}/${dom}`} way={way} kind={k} dom={dom!} only={picked ? only : undefined} all={all} data={data} user={user} />)}</>
    if (only && !picked && view.reading) return <>{picks}<p className="lf-wait">Reading the system.</p></>
    return <>{picks}<ScopeStage key={`${kind}/${dom}`} scope={scope} view={view} laid={narrowed(page.laid, picked?.map(w => w.id) ?? null)} lone={!!one} widgets={page.widgets} sizes={page.sizes} editing={page.editing} way={way} spot={page.spot}
      bar={page.proposal ? <ProposalBar proposal={page.proposal.read} name={page.proposal.name} onKeep={() => { page.proposal!.keep(); leave() }} onDismiss={leave} /> : null} /></>
  }
  return (
    <main className="brief brief-scope" data-testid="brief-scope" data-wide="">
      <BriefHead title="Lobby" of={of} trust={trust ? <TrustTop trust={trust} /> : null} tools={<PageTools on={page.tools} />} read={at} oldest onRefresh={refresh} as={text ? 'text' : 'page'} page={scopeAddress(scope)} text={textAddress(scope)} />
      {readers}
      {page.undo ? <UndoToast key={page.undo.n} open message={page.undo.said} onAction={page.undo.run} onClose={page.undo.forget} /> : null}
      <ScopeFrame scope={scope} all={all} view={view} user={user} text={text} signIn={isSignedOut(data)} way={way} choose={choose} shown={shown} picked={picked}>{stage()}</ScopeFrame>
    </main>
  )
}
