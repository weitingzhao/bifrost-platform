import { type CSSProperties, useEffect, useMemo, useState } from 'react'
import { CLASSES, CLASS_IDS, type BandKind } from './blockRegistry'
import { BriefHead } from './BriefHead'
import { KindIcon } from './cards/KindMark'
import { type Scope, outOf, scopeAddress, scopeOf } from './scope'
import { useScopeData } from './scopeData'
import { DOMAIN_BY_ID } from './scopeDomains'
import { ScopeStage } from './scopeStage'
import { totalOf } from './scopeClasses'
import { domainLine, pageOf, pick, textOf, widgetsOf } from './scopeWidgets'
import type { ScopeData } from './widgets/widget'
import { useBriefHead } from './useBriefHead'
import './brief.css'
import './scope.css'

/*
 * One page for every scope: the lobby (every domain), a summary (one domain) and one widget of it. The bar, the five
 * classes, the verdict, the row of ways one level down and the three slots beside stand at the same place and size
 * whatever the scope; only the widgets in the middle change, and they are the registry's, picked by class and domain.
 */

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

/** The frame and what stands in it, from what was read. */
export function ScopeFrame({ scope, data }: { scope: Scope; data: ScopeData }) {
  const { kind, dom } = scope
  const all = useMemo(() => widgetsOf(data), [data])
  const v = pageOf(all, scope, data)
  const at = CLASSES.findIndex(c => c.id === kind)
  return (
    <section className="lf" style={{ '--tabs': CLASSES.length } as CSSProperties}>
      <nav className="lf-tabs" aria-label="Classes">
        {CLASSES.map(c => {
          const t = totalOf(c.id, pick(all, { kind: c.id, dom, wid: null }))
          return (
            <a key={c.id} className="lf-tab" href={scopeAddress({ kind: c.id, dom, wid: null })} data-testid={`lf-tab-${c.id}`} {...(c.id === kind ? { 'aria-current': 'page' as const } : {})}>
              <KindIcon kind={c.id} /><b>{c.name}{t?.wrong ? <span className="lf-dot" title="Something here is wrong" /> : null}</b><i>{textOf(t)}</i><small>{c.asks}</small>
            </a>
          )
        })}
      </nav>
      <div className="lf-card" data-first={at === 0 ? '' : undefined} data-last={at === CLASSES.length - 1 ? '' : undefined}>
        <div className="lf-verdict" data-testid="lf-verdict" {...(v.tone ? { 'data-tone': v.tone } : {})}>
          <Texture kind={kind} />
          <div className="lf-big">{v.big}{v.unit ? <sup>{v.unit}</sup> : null}</div>
          <div className="lf-say"><em>{v.what}</em><p title={v.say}>{v.say}</p></div>
        </div>
        <nav className="lf-doms" data-testid="lf-doms" aria-label={dom ? 'Widgets' : 'Domains'}>
          {dom ? <a className="lf-up" href={scopeAddress({ kind, dom: null, wid: null })}>‹ All domains</a> : null}
          {v.doors.map(d => <a key={d.id} className="lf-dom" href={scopeAddress(d.to)} data-door={d.id} {...(d.none ? { 'data-none': '' } : {})} {...(d.on ? { 'aria-current': 'true' as const } : {})}>{d.name}{d.value ? <b {...(d.tone ? { 'data-tone': d.tone } : {})}>{d.value}</b> : null}{d.on ? null : <em>›</em>}</a>)}
          {v.stray ? <span className="lf-stray" title="It belongs to no domain, so it is counted here and on no domain's page">{v.stray}</span> : null}
        </nav>
        <div className="lf-body">
          <div className="lf-stage" data-testid="lf-stage"><ScopeStage scope={scope} view={v} /></div>
          <aside className="lf-rail" data-testid="lf-rail">{v.slots.map(s => <div key={s.head}><h4>{s.head}</h4><strong title={s.value} {...(s.unmeasured ? { 'data-none': '' } : {})}>{s.value}</strong><p>{s.note}</p></div>)}</aside>
        </div>
      </div>
    </section>
  )
}

/** The scope the address opens, followed as it changes. */
export function useScope(): Scope | null {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => { const on = () => setHash(window.location.hash); window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on) }, [])
  return useMemo(() => scopeOf(hash), [hash])
}

/** Left and right change the class, Escape goes one level out. */
function useKeys(scope: Scope) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [role=menu], details[open]')) return
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      const to = step ? { ...scope, wid: null, kind: CLASS_IDS[(CLASS_IDS.indexOf(scope.kind) + step + CLASS_IDS.length) % CLASS_IDS.length]! } : e.key === 'Escape' ? outOf(scope) : null
      if (to) window.location.hash = scopeAddress(to)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [scope])
}

export function ScopePage({ scope }: { scope: Scope }) {
  const { kind, dom, wid } = scope
  const { data, readers, at, refresh } = useScopeData(dom)
  const domain = dom ? DOMAIN_BY_ID.get(dom)! : null
  const one = wid ? pick(widgetsOf(data), scope)[0] : undefined
  useKeys(scope)
  useEffect(() => { window.scrollTo?.(0, 0) }, [dom, wid])
  const of = useBriefHead({ kind: one ? { level: 'widget', name: one.name, up: { name: domain?.name ?? 'All domains', href: scopeAddress({ kind, dom, wid: null }) } } : domain ? { level: 'summary', name: domain.name } : { level: 'lobby', name: 'Summaries' }, line: dom ? domainLine(dom) : null })
  return (
    <main className="brief brief-scope" data-testid="brief-scope" data-wide="">
      <BriefHead title={domain?.name ?? 'All domains'} of={of} lead={kind} read={at} onRefresh={refresh} text={domain && !domain.preset ? null : `${scopeAddress({ kind, dom, wid: null })}&as=text`} />
      {readers}
      <ScopeFrame scope={scope} data={data} />
    </main>
  )
}
