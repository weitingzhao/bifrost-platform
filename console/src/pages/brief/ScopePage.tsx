import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from 'react'
import { LayoutGrid } from 'lucide-react'
import { UndoToast } from '@bifrost/ui'
import { serverFetch } from '@/api/serverContact'
import { isSignedOutError } from '@/components/layout/consoleLayoutV0Model'
import { askToSignIn } from '@/lib/shell/signIn'
import { widgetsOf as orderedIds } from './arrangement'
import { CLASSES, CLASS_BY_ID, CLASS_IDS, type BandKind } from './blockRegistry'
import { BriefHead } from './BriefHead'
import { briefViewHeader, parseBriefHash } from './briefSpec'
import { KindIcon } from './cards/KindMark'
import { ProposalBar } from './ProposalBar'
import { type Scope, asText, proposalIn, scopeAddress, scopeOf, stepOf, textAddress } from './scope'
import { DomainBoard } from './DomainBoard'
import { boardOf, classesShown, everyView, redIn, scopeText } from './scopeBoard'
import type { Laid } from './scopeArrange'
import { useScopeData } from './scopeData'
import { ScopeStage } from './scopeStage'
import { type Counted, type PageView, type Widgets, domainLine, numberOf, pageOf, textOf, widerThan, widgetsOf } from './scopeWidgets'
import { PageTools } from './SummaryEditor'
import { type UserPages, useBriefPages } from './useBriefPages'
import type { ScopeData } from './widgets/widget'
import { WhoseRow } from './WhoseRow'
import { PickRow } from './PickRow'
import { TrustTop } from './TrustMark'
import { trustIn } from './trustPage'
import { guestHomes, inOrder, keptOrder, sparesOn, useKeptPage, useScopeArrange } from './useScopeArrange'
import { useBriefHead } from './useBriefHead'
import './widgetModules'
import './brief.css'
import './scope.css'

/*
 * One page, the lobby, and two rows that choose what it shows: whose (every domain or one) and what (every class or one).
 * A click on one leaves the other. The rows, the verdict and the three slots beside stand at the same place and size
 * whatever is chosen; only the middle changes, and its widgets are the registry's, picked by class and domain.
 */

const orderOf = (l: Laid) => orderedIds(l.a)
const sumSaid = (n: Counted) => `${n.total || !n.reading ? textOf(n.total) : ''}${n.reading ? '…' : ''}`
/** A page with the widgets picked alone on it. */
const narrowed = (l: Laid, ids: readonly string[] | null): Laid => (ids ? { ...l, a: { ...l.a, order: [...ids], groups: {} } } : l)

/** The class's mark, very faint, behind the verdict's right end. */
function Texture({ kind }: { kind: BandKind }) {
  const box = { className: 'lf-tex', viewBox: '0 0 400 132', preserveAspectRatio: 'xMaxYMid slice', 'aria-hidden': true } as const
  if (kind === 'now') return <svg {...box}>{Array.from({ length: 9 * 26 }, (_, i) => { const r = Math.floor(i / 26), q = i % 26; return <circle key={i} cx={8 + q * 16} cy={6 + r * 16} r="2" {...((q * 7 + r * 5) % 19 === 0 ? { className: 'lf-live' } : {})} /> })}</svg>
  if (kind === 'health') return <svg {...box}><path d="M0 70h60l14-34 22 72 14-38h70l14-34 22 72 14-38h70l14-34 22 72 14-38h50" /></svg>
  if (kind === 'build') return <svg {...box}><path d={[...Array.from({ length: 13 }, (_, i) => `M${i * 33} 0V132`), ...Array.from({ length: 5 }, (_, i) => `M0 ${i * 33}H400`)].join('')} /></svg>
  if (kind === 'debt') return <svg {...box}><path strokeWidth="5" d={Array.from({ length: 40 }, (_, i) => `M${i * 15 - 132} 132L${i * 15} 0`).join('')} /></svg>
  if (kind === 'history') return <svg {...box}><circle className="lf-ring" cx="322" cy="66" r="80" /><circle className="lf-ring" cx="322" cy="66" r="64" /><path strokeWidth="9" strokeLinecap="round" d="M290 68l22 22 42-50" /></svg>
  return null
}

/** The frame, and in the middle of it what stands there. */
export function ScopeFrame({ scope, all, view: v, user, text, signIn = false, children }: { scope: Scope; all: Widgets; view: PageView; user: UserPages; text: boolean; /** Nobody is signed in, and what the page says is of the few reads open to anyone. */ signIn?: boolean; children: ReactNode }) {
  const { kind, dom, every, only } = scope
  const at = every ? 0 : CLASSES.findIndex(c => c.id === kind) + 1
  const href = (s: Scope) => (text ? textAddress(s) : scopeAddress(s))
  const red = useMemo(() => redIn(boardOf(all)), [all])
  return (
    <section className="lf" style={{ '--tabs': CLASSES.length } as CSSProperties}>
      <WhoseRow scope={scope} red={red} user={user} text={text} />
      <nav className="lf-tabs" aria-label="Classes">
        <a className="lf-tab lf-tab-all" href={href({ kind, dom, every: true })} data-testid="lf-tab-all" {...(every ? { 'aria-current': 'page' as const } : {})}><LayoutGrid className="kind-icon" aria-hidden="true" /><b>All</b><small>At once</small></a>
        {CLASSES.map(c => {
          const mine = every || c.id === kind ? only : undefined, { total: t, reading, red: inRed } = numberOf(all, c.id, dom, mine), { tab } = widerThan(all, c.id, dom, mine)
          return (
            <a key={c.id} className="lf-tab" href={href({ kind: c.id, dom })} data-testid={`lf-tab-${c.id}`} {...(c.id === kind && !every ? { 'aria-current': 'page' as const } : {})}>
              <KindIcon kind={c.id} /><b>{c.name}{inRed ? <span className="lf-dot" title="Something here is stopped, late or broken" /> : null}</b><i className="lf-n" {...(reading ? { 'data-partial': '', title: `${reading} still being read` } : {})}>{t || !reading ? textOf(t) : ''}{reading ? '…' : ''}{tab ? <small>{tab}</small> : null}</i><small>{c.asks}</small>
            </a>
          )
        })}
      </nav>
      {text ? children : (
      <div className="lf-card" data-first={at === 0 ? '' : undefined} data-last={at === CLASSES.length ? '' : undefined}>
        <div className="lf-verdict" data-testid="lf-verdict" {...(v.tone ? { 'data-tone': v.tone } : {})} {...(v.big && !signIn ? {} : { 'data-none': '' })}>
          {every ? null : <Texture kind={kind} />}
          {v.big && !signIn ? <div className="lf-big" {...(v.partial ? { 'data-partial': '', title: 'Still being read' } : {})}>{v.big}{v.unit ? <sup>{v.unit}</sup> : null}{v.wide ? <small>{v.wide}</small> : null}</div> : null}
          {signIn
            ? <div className="lf-say"><em>Signed out</em><p>Sign in to read this page.</p><button type="button" className="lf-signin" onClick={askToSignIn}>Sign in</button></div>
            : <div className="lf-say"><em>{v.what}</em><p title={v.say}>{v.say}</p></div>}
        </div>
        <div className="lf-body">
          <div className="lf-stage" data-testid="lf-stage">
            {children}
          </div>
          <aside className="lf-rail" data-testid="lf-rail">{v.slots.map(s => <div key={s.head}><h4>{s.head}</h4><strong title={s.value} {...(s.unmeasured ? { 'data-none': '' } : {})}>{s.value}</strong><p>{s.note}</p></div>)}</aside>
        </div>
      </div>
      )}
    </section>
  )
}

/** One class of a domain under all its classes: its number and its widgets, in the order kept for its own page. */
function ClassSection({ kind, dom, only, all, data, user }: { kind: BandKind; dom: string; only: readonly string[] | undefined; all: Widgets; data: ScopeData; user: UserPages }) {
  const scope: Scope = { kind, dom, ...(only ? { only } : {}) }
  const page = useKeptPage(scope, all, user), view = pageOf(all, scope, data, orderOf(page.laid)), { ws: own, total: t } = numberOf(all, kind, dom, only)
  const ids = only ? inOrder(page.laid).filter(id => only.includes(id)) : []
  return (
    <section className="lf-sect" data-class={kind}>
      <h2><a href={scopeAddress({ kind, dom })}><KindIcon kind={kind} />{CLASS_BY_ID[kind].name}</a>{t ? <b {...(t.tone ? { 'data-tone': t.tone } : {})}>{textOf(t)}</b> : null}<span>{t ? t.what : view.reading ? 'reading' : own.length ? '' : 'no widget yet'}</span></h2>
      {own.length || page.widgets.size ? <ScopeStage scope={scope} view={view} laid={narrowed(page.laid, ids.length ? ids : null)} lone={ids.length === 1} widgets={page.widgets} sizes={page.sizes} editing={null} /> : null}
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
      if (e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [role=menu], details[open]')) return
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
  const leave = () => { window.location.hash = scopeAddress(scope) }
  const stage = () => {
    if (text) return <pre className="brief-text" data-testid="brief-text">{view.reading ? 'reading the system…' : scopeText(all, scope, view, at)}</pre>
    if (every && dom == null) return <DomainBoard rows={boardOf(all)} reading={view.reading} />
    const picks = shown.length > 1 && !page.editing ? <PickRow key={`${kind}/${dom}/${every}`} scope={scope} widgets={shown} picked={picked ?? []} sum={every ? '' : sumSaid(numberOf(all, kind, dom))} /> : null
    if (every) return <>{picks}{classesShown(all, scope).map(k => <ClassSection key={`${k}/${dom}`} kind={k} dom={dom!} only={picked ? only : undefined} all={all} data={data} user={user} />)}</>
    if (only && !picked && view.reading) return <p className="lf-wait">Reading the system.</p>
    return <>{picks}<ScopeStage key={`${kind}/${dom}`} scope={scope} view={view} laid={narrowed(page.laid, picked?.map(w => w.id) ?? null)} lone={!!one} widgets={page.widgets} sizes={page.sizes} editing={page.editing} spot={page.spot}
      bar={page.proposal ? <ProposalBar proposal={page.proposal.read} name={page.proposal.name} onKeep={() => { page.proposal!.keep(); leave() }} onDismiss={leave} /> : null} /></>
  }
  return (
    <main className="brief brief-scope" data-testid="brief-scope" data-wide="">
      <BriefHead title="Lobby" of={of} trust={trust ? <TrustTop trust={trust} /> : null} tools={<PageTools on={page.tools} />} read={at} oldest onRefresh={refresh} as={text ? 'text' : 'page'} page={scopeAddress(scope)} text={textAddress(scope)} />
      {readers}
      {page.undo ? <UndoToast key={page.undo.n} open message={page.undo.said} onAction={page.undo.run} onClose={page.undo.forget} /> : null}
      <ScopeFrame scope={scope} all={all} view={view} user={user} text={text} signIn={isSignedOut(data)}>{stage()}</ScopeFrame>
    </main>
  )
}
