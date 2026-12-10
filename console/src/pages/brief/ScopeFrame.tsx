import { type CSSProperties, type ReactNode, useMemo, useState } from 'react'
import { ChevronDown, LayoutGrid } from 'lucide-react'
import { askToSignIn } from '@/lib/shell/signIn'
import { CLASSES, CLASS_IDS, type BandKind } from './blockRegistry'
import { KindIcon } from './cards/KindMark'
import { type Scope, scopeAddress, textAddress } from './scope'
import { boardOf, redIn } from './scopeBoard'
import { type PageView, type Widgets, numberOf, textOf, widerThan } from './scopeWidgets'
import { PickMenu } from './PickRow'
import { useDismiss } from './SummaryEditor'
import { type LinePart, ThinLine } from './ThinLine'
import type { UserPages } from './useBriefPages'
import { type Way, WaySwitch } from './ways'
import { WhoseList, WhoseRow } from './WhoseRow'
import { type Widget, nameOf } from './widgets/widget'
import './scope.css'
import './ways.css'

/*
 * The frame round what the lobby shows, in the three ways a person may see it (ways.tsx). Summary: whose, the classes as
 * tabs, the verdict at full size, and the three answers beside the widgets. Balanced: the filters, one panel of summary,
 * the widgets. Widgets: one thin line, then the widgets. Each says the same, from the same view of the page.
 */

type Tab = { kind: BandKind | null; name: string; asks: string; href: string; on: boolean; /** Its number, '…' while some of it is read. */ said: string; tone?: string | undefined; red: boolean; reading: number; wide?: string | undefined }
/** Every class and its number, all of them first. */
function tabsOf(all: Widgets, scope: Scope, text: boolean): Tab[] {
  const { kind, dom, every, only } = scope, href = (s: Scope) => (text ? textAddress(s) : scopeAddress(s))
  return [
    { kind: null, name: 'All', asks: 'At once', href: href({ kind, dom, every: true }), on: !!every, said: '', red: false, reading: 0 },
    ...CLASSES.map(c => {
      const mine = every || c.id === kind ? only : undefined, { total: t, reading, red } = numberOf(all, c.id, dom, mine), { tab } = widerThan(all, c.id, dom, mine)
      return { kind: c.id, name: c.name, asks: c.asks, href: href({ kind: c.id, dom }), on: c.id === kind && !every, said: `${t || !reading ? textOf(t) : ''}${reading ? '…' : ''}`, tone: t?.tone, red, reading, wide: tab }
    }),
  ]
}
const here = (t: Tab) => ({ 'data-testid': `lf-tab-${t.kind ?? 'all'}`, ...(t.on ? { 'aria-current': 'page' as const } : {}) })
const Dot = () => <span className="lf-dot" title="Something here is stopped, late or broken" />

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

/** The number at its size, and what it is a part of. */
const Big = ({ v }: { v: PageView }) => (v.big ? <div className="lf-big" {...(v.tone ? { 'data-tone': v.tone } : {})} {...(v.partial ? { 'data-partial': '', title: 'Still being read' } : {})}>{v.big}{v.unit ? <sup>{v.unit}</sup> : null}{v.wide ? <small>{v.wide}</small> : null}</div> : null)
const SignIn = () => <div className="lf-say"><em>Signed out</em><p>Sign in to read this page.</p><button type="button" className="lf-signin" onClick={askToSignIn}>Sign in</button></div>
const Answers = ({ v }: { v: PageView }) => <>{v.slots.map(s => <div key={s.head}><h4>{s.head}</h4><strong title={s.value} {...(s.unmeasured ? { 'data-none': '' } : {})}>{s.value}</strong><p title={s.note}>{s.note}</p></div>)}</>

type Of = { scope: Scope; all: Widgets; view: PageView; user: UserPages; /** Nobody is signed in, and what the page says is of the few reads open to anyone. */ signIn?: boolean; children: ReactNode; way: Way; choose: (w: Way) => void; /** The page's widgets, and those picked out of them. */ shown?: readonly Widget[]; picked?: readonly Widget[] | null }

function Tabs({ tabs }: { tabs: readonly Tab[] }) {
  return (
    <nav className="lf-tabs" aria-label="Classes">
      {tabs.map(t => t.kind === null
        ? <a key="all" className="lf-tab lf-tab-all" href={t.href} {...here(t)}><LayoutGrid className="kind-icon" aria-hidden="true" /><b>{t.name}</b><small>{t.asks}</small></a>
        : <a key={t.kind} className="lf-tab" href={t.href} {...here(t)}>
            <KindIcon kind={t.kind} />{t.red ? <Dot /> : null}<b>{t.name}</b><i className="lf-n" {...(t.reading ? { 'data-partial': '', title: `${t.reading} still being read` } : {})}>{t.said}{t.wide ? <small>{t.wide}</small> : null}</i><small>{t.asks}</small>
          </a>)}
    </nav>
  )
}

function Summary({ scope, view: v, signIn, children, tabs }: Of & { tabs: readonly Tab[] }) {
  const at = tabs.findIndex(t => t.on)
  return (
    <div className="lf-card" data-first={at === 0 ? '' : undefined} data-last={at === tabs.length - 1 ? '' : undefined}>
      <div className="lf-verdict" data-testid="lf-verdict" {...(v.tone ? { 'data-tone': v.tone } : {})} {...(v.big && !signIn ? {} : { 'data-none': '' })}>
        {scope.every ? null : <Texture kind={scope.kind} />}
        {signIn ? <SignIn /> : <><Big v={v} /><div className="lf-say"><em>{v.what}</em><p title={v.say}>{v.say}</p></div></>}
      </div>
      <div className="lf-body">
        <div className="lf-stage" data-testid="lf-stage">{children}</div>
        <aside className="lf-rail" data-testid="lf-rail"><Answers v={v} /></aside>
      </div>
    </div>
  )
}

/** Whose, as one button that opens the list. elsewhere: a domain that is not shown has something in the red. */
function Domain({ scope, elsewhere, list }: { scope: Scope; elsewhere: boolean; list: ReactNode }) {
  const [open, setOpen] = useState(false), ref = useDismiss(open, () => setOpen(false))
  return (
    <div className="lf-domain" ref={ref}>
      <button type="button" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(x => !x)}><small>Domain{elsewhere ? <Dot /> : null}</small><b>{scope.dom ? nameOf(scope.dom) : 'All'}<ChevronDown aria-hidden="true" /></b></button>
      {open ? <div className="lf-drop" onClick={e => { if ((e.target as Element).closest('a')) setOpen(false) }}><div>{list}</div></div> : null}
    </div>
  )
}

function Balanced({ scope, view: v, signIn, children, tabs, elsewhere, list, way, choose }: Of & { tabs: readonly Tab[]; elsewhere: boolean; list: ReactNode }) {
  return (
    <>
      <div className="lf-filters">
        <Domain scope={scope} elsewhere={elsewhere} list={list} />
        <nav className="lf-classes" aria-label="Classes">
          {tabs.map(t => <a key={t.name} className="lf-class" href={t.href} title={t.asks} {...here(t)}><small>{t.name}{t.red ? <Dot /> : null}</small><b {...(t.reading ? { 'data-partial': '' } : {})}>{t.kind ? t.said : <LayoutGrid aria-hidden="true" />}</b></a>)}
        </nav>
        <WaySwitch way={way} choose={choose} />
      </div>
      <section className="lf-panel" aria-label="Summary" data-testid="lf-verdict">
        <div className="lf-lead">
          {scope.every ? null : <Texture kind={scope.kind} />}
          {signIn ? <SignIn /> : <><Big v={v} /><div className="lf-say"><p title={`${v.what}. ${v.say}`}>{v.say}</p></div></>}
        </div>
        <div className="lf-answers" data-testid="lf-rail"><Answers v={v} /></div>
      </section>
      <div className="lf-stage" data-testid="lf-stage">{children}</div>
    </>
  )
}

function WidgetsFirst({ scope, view: v, signIn, children, tabs, elsewhere, list, way, choose, shown = [], picked }: Of & { tabs: readonly Tab[]; elsewhere: boolean; list: ReactNode }) {
  const tab = tabs.find(t => t.on), whose = scope.dom ? nameOf(scope.dom) : 'All domains', what = tab?.kind ? tab.name : 'All classes'
  const which = !picked ? `${shown.length} widget${shown.length === 1 ? '' : 's'}` : picked.length === 1 ? picked[0]!.name : `${picked.length} of ${shown.length} widgets`
  const say = signIn ? 'Sign in to read this page.' : v.say
  const parts: LinePart[] = [
    { id: 'dom', name: `Domain: ${whose}${elsewhere ? ', another one is in the red' : ''}`, face: <><span>{whose}</span><ChevronDown aria-hidden="true" />{elsewhere ? <Dot /> : null}</>, menu: list },
    { id: 'cls', name: `Class: ${what}${tab?.said ? ` ${tab.said}` : ''}`, face: <><span>{what}</span>{tab?.kind && tab.said ? <b {...(v.tone ? { 'data-tone': v.tone } : {})}>{tab.said}</b> : null}</>, menu: tabs.map(t => <a key={t.name} href={t.href} title={t.asks} {...here(t)}>{t.name}{t.red ? <Dot /> : null}{t.said ? <b {...(t.tone ? { 'data-tone': t.tone } : {})}>{t.said}</b> : null}</a>) },
    ...(shown.length > 1 || picked ? [{ id: 'which', name: `Widgets: ${which}`, face: <span>{which}</span>, menu: <PickMenu scope={scope} widgets={shown} picked={picked ?? []} /> }] : []),
    { id: 'say', name: say, face: <><em aria-hidden="true">i</em><span>{say}</span></>, menu: <><p className="lf-said"><em>{v.what}</em>{say}</p><div className="lf-answers"><Answers v={v} /></div></> },
  ]
  return (
    <>
      <ThinLine parts={parts}><WaySwitch way={way} choose={choose} /></ThinLine>
      {signIn ? <div className="lf-verdict" data-none=""><SignIn /></div> : null}
      <div className="lf-stage" data-testid="lf-stage">{children}</div>
    </>
  )
}

/** The frame, and in the middle of it what stands there. text: what an agent reads, which is the same in every way. */
export function ScopeFrame(of: Of & { text: boolean }) {
  const { scope, all, user, text, way, choose, children } = of
  const red = useMemo(() => redIn(boardOf(all)), [all]), tabs = useMemo(() => tabsOf(all, scope, text), [all, scope, text])
  const list = { scope, red, user, text }
  const inner = { ...of, tabs, elsewhere: [...red].some(x => x != null && x !== scope.dom), list: <WhoseList {...list} /> }
  if (!text && way === 'balanced') return <section className="lf" data-way="balanced"><Balanced {...inner} /></section>
  if (!text && way === 'widgets') return <section className="lf" data-way="widgets" {...(scope.dom ? { 'data-dom': '' } : {})}><WidgetsFirst {...inner} /></section>
  return (
    <section className="lf" data-way="summary" style={{ '--tabs': CLASS_IDS.length } as CSSProperties}>
      <div className="lf-top"><WhoseRow {...list} />{text ? null : <WaySwitch way={way} choose={choose} />}</div>
      <Tabs tabs={tabs} />
      {text ? children : <Summary {...inner} />}
    </section>
  )
}
