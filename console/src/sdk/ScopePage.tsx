import { useEffect, useMemo, useState } from 'react'
import { widgetsOf as orderedIds } from './arrangement'
import { type BandKind, CLASS_BY_ID, CLASS_IDS } from './classes'
import { PAGE, type UserPages } from './page'
import { PageTools } from './PageTools'
import { KindIcon } from './KindMark'
import { PluginsPage } from './PluginsPage'
import { ProposalBar } from './ProposalBar'
import { type Scope, asText, proposalIn, scopeAddress, scopeOf, stepOf, textAddress } from './scope'
import { DomainBoard } from './DomainBoard'
import { boardOf, classesShown, everyView, ownView, scopeText } from './scopeBoard'
import type { Laid } from './scopeArrange'
import { ScopeStage } from './scopeStage'
import { type Counted, type Widgets, numberOf, pageOf, textOf, widgetsOf, within } from './scopeWidgets'
import type { Data } from './widget'
import { ScopeFrame } from './ScopeFrame'
import { type Way, useWay } from './ways'
import { PickRow } from './PickRow'
import { useWearTheme } from './themes'
import { TrustTop } from './TrustMark'
import { trustIn } from './trustPage'
import { guestHomes, inOrder, keptOrder, sparesOn, useKeptPage, useScopeArrange } from './useScopeArrange'

/*
 * One page, the lobby, and two rows that choose what it shows: whose (every domain or one) and what (every class or one).
 * A click on one leaves the other. The rows, the verdict and the three slots beside stand at the same place and size
 * whatever is chosen; only the middle changes, and its widgets are those plugged in, picked by class and domain.
 */

const orderOf = (l: Laid) => orderedIds(l.a)
const sumSaid = (n: Counted) => `${n.total || !n.reading ? textOf(n.total) : ''}${n.reading ? '…' : ''}`
/** A page with the widgets picked alone on it. */
const narrowed = (l: Laid, ids: readonly string[] | null): Laid => (ids ? { ...l, a: { ...l.a, order: [...ids], groups: {} } } : l)

/** One class of a domain under all its classes: its number and its widgets, in the order kept for its own page. */
function ClassSection({ way, kind, dom, only, all, data, user }: { way: Way; kind: BandKind; dom: string; only: readonly string[] | undefined; all: Widgets; data: Data; user: UserPages }) {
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

/** The class pages a scope draws: its own, or each of them. */
const pagesOf = (s: Scope): Scope[] => (s.every && !s.own ? CLASS_IDS.map(kind => ({ kind, dom: s.dom })) : [s])

export const ScopePage = ({ scope }: { scope: Scope }) => (scope.plugs ? <PluginsPage scope={scope} /> : <Lobby scope={scope} />)

function Lobby({ scope }: { scope: Scope }) {
  const { kind, dom, only, own } = scope, every = scope.every && !own
  useWearTheme()
  const user = PAGE.usePages()
  const on = pagesOf(scope)
  const { data, readers, at, refresh } = PAGE.useData(dom, [...new Set(on.flatMap(s => guestHomes(user, s)))], on.flatMap(s => sparesOn(user, s)))
  const all = useMemo(() => widgetsOf(data), [data])
  const hash = window.location.hash, hex = only || scope.every ? null : proposalIn(hash), text = asText(hash)
  const page = useScopeArrange(scope, all, user, hex)
  const shown = every ? (dom == null ? [] : pagesOf({ kind, dom, every }).flatMap(s => keptOrder(s, all, user))) : inOrder(page.laid).flatMap(id => page.widgets.get(id) ?? [])
  const ids = own ? shown.map(w => w.id).join() : null, counted = useMemo(() => (ids == null ? all : within(all, ids.split(','))), [all, ids])
  const trust = useMemo(() => trustIn(counted, scope), [counted, scope])
  const title = own ? user.pages[own]?.title ?? 'A summary of your own' : ''
  const view = every ? everyView(all, dom, data, only) : own ? ownView(counted, data, title, shown) : pageOf(all, scope, data, orderOf(page.laid))
  const picked = only && shown.some(w => only.includes(w.id)) ? shown.filter(w => only.includes(w.id)) : null
  const one = picked?.length === 1 ? picked[0] : undefined
  // Widgets picked that the page does not have: an address from elsewhere. It is all of the page, and its address says so.
  const waits = data.plugging || CLASS_IDS.some(k => all[k].reading.some(x => only?.includes(x.id)))
  const stale = !!only && !picked && !waits && !view.reading && !view.partial
  useEffect(() => { if (stale && !text) window.location.replace(scopeAddress({ ...scope, only: [] })) }, [stale, text, scope])
  useKeys(scope, text, page.editing?.done ?? null)
  // A widget just found says where the page stands instead.
  const found = page.spot != null
  // eslint-disable-next-line react-hooks/exhaustive-deps -- on entering a page, not when a found widget has been shown
  useEffect(() => { if (!found) window.scrollTo?.(0, 0) }, [dom])
  PAGE.useSeen?.(hash)
  const [way, setWay] = useWay(only?.length === 1)
  // A widget alone is no Summary: to choose it is to leave the widget.
  const choose = (w: Way) => { setWay(w); if (w === 'summary' && only?.length === 1) window.location.hash = scopeAddress({ ...scope, only: [] }) }
  const leave = () => { window.location.hash = scopeAddress(scope) }
  const stage = () => {
    if (text) return <pre className="lf-text" data-testid="brief-text">{view.reading ? 'reading the system…' : scopeText(counted, scope, view, at)}</pre>
    // A Summary's tiles are its widgets: only those picked out of them have to be told. Balanced keeps the line with nothing to pick, so that what is under it does not move.
    const picks = shown.length > 1 && !page.editing && (way === 'balanced' || (way === 'summary' && picked)) ? <PickRow key={`${kind}/${dom}/${every}`} scope={scope} widgets={shown} picked={picked ?? []} lines={way === 'balanced' ? 1 : 2} sum={scope.every ? '' : sumSaid(numberOf(all, kind, dom))} /> : way === 'balanced' ? <div className="lf-pickrow" /> : null
    if (every && dom == null) return <>{picks}<DomainBoard rows={boardOf(all)} reading={view.reading} /></>
    if (every) return <>{picks}{classesShown(all, scope).map(k => <ClassSection key={`${k}/${dom}`} way={way} kind={k} dom={dom!} only={picked ? only : undefined} all={all} data={data} user={user} />)}</>
    if (only && !picked && (waits || view.reading)) return <>{picks}<p className="lf-wait">Reading the system.</p></>
    return <>{picks}<ScopeStage key={own ?? `${kind}/${dom}`} scope={scope} view={view} laid={narrowed(page.laid, picked?.map(w => w.id) ?? null)} lone={!!one} widgets={page.widgets} sizes={page.sizes} editing={page.editing} way={way} spot={page.spot}
      bar={page.proposal ? <ProposalBar proposal={page.proposal.read} name={page.proposal.name} onKeep={() => { page.proposal!.keep(); leave() }} onDismiss={leave} /> : null} /></>
  }
  const { Head, Undo } = PAGE
  const leaf = one ? { name: one.name, back: scopeAddress({ ...scope, only: [] }) } : own ? { name: title, back: scopeAddress({ kind, dom, every: true }) } : null
  return (
    <main className={['lf-page', PAGE.className].filter(Boolean).join(' ')} data-testid="brief-scope" data-wide="" data-alone={PAGE.housed ? undefined : ''}>
      <Head open={leaf} dom={dom} trust={trust ? <TrustTop trust={trust} /> : null} tools={<PageTools on={page.tools} />} read={at} onRefresh={refresh} as={text ? 'text' : 'page'} page={scopeAddress(scope)} text={textAddress(scope)} />
      {readers}
      {page.undo ? <Undo key={page.undo.n} message={page.undo.said} onAction={page.undo.run} onClose={page.undo.forget} /> : null}
      <ScopeFrame scope={scope} all={all} view={view} user={user} text={text} signIn={!!data.signedOut} way={way} choose={choose} shown={shown} picked={picked}>{stage()}</ScopeFrame>
    </main>
  )
}
