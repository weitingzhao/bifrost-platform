import type { CSSProperties } from 'react'
import { CLASSES, type BandKind } from './blockRegistry'
import { KindIcon } from './cards/KindMark'
import { type ClassView, type LobbyData, classView } from './lobbyClasses'
import { LOBBY_DOMAINS } from './lobbyDomains'
import { LobbyBody } from './lobbyBodies'
import './lobbyFrame.css'

/*
 * The lobby: one frame for every class. The tabs, the verdict, the domains, the three slots beside and the widgets
 * under stand at the same place and size whatever the class; only the drawing in the middle is the class's own. The
 * tabs are the registry's classes, so a class registered there has its tab here.
 */

export const lobbyAddress = (kind: BandKind, dom: string | null) => `#brief?lead=${kind}${dom ? `&at=${dom}` : ''}`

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

export function LobbyFrame({ kind, dom, data }: { kind: BandKind; dom: string | null; data: LobbyData }) {
  const views = new Map(CLASSES.map(c => [c.id, classView(c.id, data, dom)] as const))
  // A tab's number is the class's over every domain: choosing a domain never changes the way in.
  const tabs = new Map(CLASSES.map(c => [c.id, dom ? classView(c.id, data, null) : views.get(c.id)!] as const))
  const v: ClassView = views.get(kind)!
  const at = CLASSES.findIndex(c => c.id === kind)
  return (
    <section className="lf" style={{ '--tabs': CLASSES.length } as CSSProperties}>
      <nav className="lf-tabs" aria-label="Classes">
        {CLASSES.map(c => {
          const t = tabs.get(c.id)!
          return (
            <a key={c.id} className="lf-tab" href={lobbyAddress(c.id, dom)} data-testid={`lf-tab-${c.id}`} {...(c.id === kind ? { 'aria-current': 'page' as const } : {})}>
              <KindIcon kind={c.id} /><b>{c.name}{t.wrong ? <span className="lf-dot" title="Something here is wrong" /> : null}</b><i>{t.tab}</i><small>{c.asks}</small>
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
        <nav className="lf-doms" data-testid="lf-doms" aria-label="Domains">
          <a className="lf-dom" href={lobbyAddress(kind, null)} {...(dom == null ? { 'aria-current': 'true' as const } : {})}>All</a>
          {LOBBY_DOMAINS.map(d => { const w = v.words.get(d.id); return <a key={d.id} className="lf-dom" href={lobbyAddress(kind, d.id)} {...(w ? {} : { 'data-none': '' })} {...(d.id === dom ? { 'aria-current': 'true' as const } : {})}>{d.name}{w ? <span>{w}</span> : null}</a> })}
        </nav>
        <div className="lf-body">
          <div className="lf-stage">{v.body ? <LobbyBody body={v.body} dom={dom} now={data.now} /> : <p className="lf-empty">{v.reading ? 'Reading the system' : v.why ?? v.say}</p>}</div>
          <aside className="lf-rail">{v.slots.map(s => <div key={s.head}><h4>{s.head}</h4><strong title={s.value} {...(s.unmeasured ? { 'data-none': '' } : {})}>{s.value}</strong><p>{s.note}</p></div>)}</aside>
        </div>
        <div className="lf-wid">{v.widgets.map(w => <a key={w.id} href={w.href}>{w.name}<b>{w.value}</b></a>)}{v.widgets.length ? null : <span>No widget of this kind{dom ? ' here' : ''}</span>}</div>
      </div>
    </section>
  )
}
