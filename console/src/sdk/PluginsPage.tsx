import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { type Change, differs, puttingBack, rightBy, sayingRight } from './changes'
import { CLASSES, CLASS_BY_ID } from './classes'
import { DOMAINS, HOST } from './host'
import { KindIcon } from './KindMark'
import { PAGE } from './page'
import { type Check, type Plugged, brings, says, changeSaid, facts, nameIn, plugHead, plugRows, pluggedBy, pluggedIn, pluginsText, unseen } from './plugins'
import { type PlugTab, type Scope, PLUG_TABS, plugsAddress } from './scope'
import { widgetsOf } from './scopeWidgets'
import { useThemes, useWearTheme } from './themes'
import { rolesOf } from './theme'
import type { Data } from './widget'
import './scope.css'
import './plugins.css'

/*
 * What is plugged in (m_01M9GD1T): a board, a row a domain and a column a class, every place a socket; a widget opens
 * its passport. Agents plug widgets in, change them and take them out by a call; a person looks here, and of what was
 * done says that it is right, or puts it back.
 */

const TAB: Record<PlugTab, string> = { widgets: 'Widgets', domains: 'Domains', themes: 'Themes' }
/** How many of a place's widgets stand before the rest are behind a button. */
const MOST = 5

function Chip({ x, open }: { x: Plugged; open: boolean }) {
  const say = x.state === 'reading' ? 'still being read' : x.why || 'on and counted'
  return <a className="pl-chip" data-state={x.state} href={plugsAddress({ tab: 'widgets', ...(open ? {} : { id: x.plug.id }) })} title={`${x.plug.name}: ${say}`} {...(open ? { 'aria-current': 'true' as const } : {})}><i aria-hidden="true" /><span>{x.plug.name}</span><span className="lf-unseen">, {say}</span></a>
}

function Place({ on, open }: { on: readonly Plugged[]; open: string | undefined }) {
  const [all, setAll] = useState(false)
  const most = all || on.length <= MOST ? on.length : MOST - 1
  if (!on.length) return <span className="pl-sock" title="A free place"><span className="lf-unseen">A free place</span></span>
  return <>{on.slice(0, most).map(x => <Chip key={x.plug.id} x={x} open={x.plug.id === open} />)}{on.length > most ? <button type="button" className="pl-chip pl-more" onClick={() => setAll(true)}>{on.length - most} more</button> : null}</>
}

function Board({ on, open }: { on: readonly Plugged[]; open: string | undefined }) {
  return (
    <div className="pl-scroll">
      <table className="pl-board" data-testid="pl-board">
        <thead><tr><th scope="col"><span className="lf-unseen">Domain</span></th>{CLASSES.map(c => <th key={c.id} scope="col"><b><KindIcon kind={c.id} />{c.name}</b><small>{c.asks}</small></th>)}</tr></thead>
        <tbody>{plugRows(on).map(r => <tr key={r.dom ?? ''} data-row={r.dom ?? 'every'}><th scope="row">{r.name}<small>{r.n || 'None yet'}</small></th>{r.cells.map(c => <td key={c.kind}><b className="pl-kind"><KindIcon kind={c.kind} />{CLASS_BY_ID[c.kind].name}</b><div className="pl-cell"><Place on={c.on} open={open} /></div></td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

const MARK = (yes: boolean | null) => (yes == null ? '○' : yes ? '✓' : '!')
const SAID = (yes: boolean | null) => (yes == null ? 'Not known: ' : yes ? 'Yes: ' : 'No: ')
const Checks = ({ of }: { of: readonly Check[] }) => <ul className="pl-checks">{of.map(c => <li key={c.is} data-yes={String(c.yes)}><i aria-hidden="true">{MARK(c.yes)}</i><span><span className="lf-unseen">{SAID(c.yes)}</span>{c.is}{c.say ? <small>{c.say}</small> : null}</span></li>)}</ul>
type Plugs = NonNullable<ReturnType<NonNullable<typeof PAGE.usePlugs>>>

/** What was last done to it by a call, and the two words a person has for it. */
function Last({ c, d, plugs }: { c: Change; d: Data; plugs: Plugs }) {
  const [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null)
  const right = rightBy(plugs.changes, c.n), back = puttingBack(plugs.changes, c.n, { by: '' }), say = sayingRight(plugs.changes, c.n, { by: '' })
  const send = async (x: Change | string | null) => {
    if (d.signedOut) return PAGE.signIn?.()
    if (!x || typeof x === 'string') return setNo(x || null)
    setBusy(true); setNo(await plugs.put(x)); setBusy(false)
  }
  return (
    <section className="pl-last" data-testid="pl-last">
      <h3>Last change</h3>
      <p>{changeSaid(c, d)}</p>
      {c.words ? <blockquote>{c.words}</blockquote> : null}
      {differs(c).map(f => <dl key={f.field} className="pl-was"><dt>{f.field}</dt><dd><s>{f.was}</s><span>{f.is}</span></dd></dl>)}
      <div className="pl-say">
        {right ? <span className="pl-right">Right, said {changeSaid(right, d).replace(/^Right by /, '')}</span> : c.did !== 'put back' ? <button type="button" disabled={busy} onClick={() => send(say)}>Right</button> : null}
        <button type="button" disabled={busy || typeof back === 'string'} title={typeof back === 'string' ? back : 'As it was before this change'} onClick={() => send(back)}>Put back</button>
      </div>
      {no ? <p className="pl-no" role="alert">Not kept: {no}</p> : null}
    </section>
  )
}

/** A widget's passport: what it is, what it reads, how it does by its checks, what it brings and who last changed it. */
function Passport({ x, d, plugs }: { x: Plugged; d: Data; plugs: Plugs | undefined }) {
  const shut = plugsAddress({ tab: 'widgets' }), at = useRef<HTMLAnchorElement>(null), id = x.plug.id
  useEffect(() => { at.current?.focus({ preventScroll: true }) }, [id])
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') window.location.hash = shut }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [shut])
  return (
    <aside className="pl-side" role="dialog" aria-label={`${x.plug.name}: its passport`} data-testid="pl-passport">
      <a className="pl-x" ref={at} href={shut} aria-label="Close">×</a>
      <h2>{x.plug.name}</h2>
      <p>{x.state === 'out' ? 'Taken out. ' : ''}{says(x.plug, d)}</p>
      <dl className="pl-facts">{facts(x.plug, d).map(f => <div key={f.is}><dt>{f.is}</dt><dd>{f.list ? <details><summary>{f.say}</summary><ul>{f.list.map(r => <li key={r}>{r}</li>)}</ul></details> : f.say}</dd></div>)}</dl>
      {x.last && plugs ? <Last key={x.last.n} c={x.last} d={d} plugs={plugs} /> : null}
      {x.checks.length ? <section><h3>Its checks</h3><Checks of={x.checks} /></section> : null}
      {x.state === 'out' ? null : <section data-testid="pl-brings"><h3>What it brings</h3><Checks of={brings(x, d, plugs?.told ?? {})} /></section>}
    </aside>
  )
}

const Keys = ({ keys, sock }: { keys: { state: string; say: string }[]; sock?: boolean }) => <div className="pl-keys">{keys.map(k => <span key={k.state} data-state={k.state}><i aria-hidden="true" />{k.say}</span>)}{sock ? <span data-state="free"><i aria-hidden="true" />A free place</span> : null}</div>

function Domains({ on }: { on: readonly Plugged[] }) {
  const rows = new Map(plugRows(on).map(r => [r.dom, r]))
  return (
    <>
      <table className="pl-list"><thead><tr><th scope="col">Domain</th><th scope="col">Widgets in each class</th></tr></thead>
        <tbody>{DOMAINS.map(x => <tr key={x.id}><th scope="row">{x.name}</th><td>{rows.get(x.id)!.cells.filter(c => c.on.length).map(c => `${CLASSES.find(k => k.id === c.kind)!.name} ${c.on.length}`).join(' · ') || 'None yet'}{x.about ? <small>{x.about}</small> : null}</td></tr>)}</tbody>
      </table>
      <p className="pl-foot">A new domain is a new row on the board, with a free place in every class.</p>
    </>
  )
}

function Themes() {
  const { themes, refused, on } = useThemes()
  return (
    <>
      <table className="pl-list" data-testid="pl-themes"><thead><tr><th scope="col">Theme</th><th scope="col">Colours</th></tr></thead>
        <tbody>
          {themes.map(t => { const r = rolesOf(t), seen = !t.own || t.id === on?.id; return <tr key={t.id}><th scope="row">{t.name}{t.id === on?.id ? <em>On</em> : null}</th><td>{seen ? <span className="pl-swatch">{(['ground', 'panel', 'text', 'accent', 'good', 'warn', 'bad'] as const).map(k => <i key={k} style={{ background: r[k] }} title={k} />)}</span> : null}<small>{t.mode === 'dark' ? 'Dark' : 'Light'}{seen ? '' : ', in the colours of the page it stands in'}</small></td></tr> })}
          {refused.map(r => <tr key={r.name} data-refused=""><th scope="row">{r.name}</th><td>Not loaded: {r.why}</td></tr>)}
        </tbody>
      </table>
      <p className="pl-foot">A theme is chosen under your name in the bar.</p>
    </>
  )
}

export function PluginsPage({ scope }: { scope: Scope }) {
  const { tab, id } = scope.plugs!
  useWearTheme()
  const { data, readers, at, refresh } = PAGE.useData(null, [], []), plugs = PAGE.usePlugs?.()
  const all = useMemo(() => widgetsOf(data), [data]), changes = plugs?.changes ?? []
  const hash = window.location.hash, text = /[?&]as=text(&|$)/.test(hash)
  useEffect(() => { window.scrollTo?.(0, 0) }, [tab])
  PAGE.useSeen?.(hash)
  const on = pluggedIn(all, changes), head = plugHead(on), open = id ? pluggedBy(all, id, changes) : null, news = unseen(changes)
  const { Head } = PAGE
  const part = (): ReactNode => {
    if (tab === 'domains') return <Domains on={on} />
    if (tab === 'themes') return <Themes />
    return (
      <>
        {news.length ? <section className="pl-news" data-testid="pl-news"><h2>Changed by agents</h2><ul>{news.slice(0, 10).map(c => <li key={c.n}><a href={plugsAddress({ tab: 'widgets', id: c.id })}><b>{nameIn(c)}</b><span>{changeSaid(c, data)}</span></a></li>)}</ul></section> : null}
        <Board on={on} open={id} />
        <p className="pl-foot">Agents plug widgets in, change them and take them out, by a call. This page is for looking.</p>
      </>
    )
  }
  return (
    <main className={['lf-page', PAGE.className].filter(Boolean).join(' ')} data-testid="plugins-page" data-wide="" data-alone={PAGE.housed ? undefined : ''}>
      <Head open={{ name: 'Plugins', back: HOST.root }} dom={null} trust={false} tools={null} read={at} onRefresh={refresh} as={text ? 'text' : 'page'} page={plugsAddress(scope.plugs)} text={`${plugsAddress(scope.plugs)}&as=text`} />
      {readers}
      {text ? <pre className="lf-text" data-testid="brief-text">{pluginsText(all, data, changes, scope, plugs?.told)}</pre> : (
        <div className="lf">
          <nav className="pl-tabs" aria-label="What is plugged in">{PLUG_TABS.map(t => <a key={t} href={plugsAddress({ tab: t })} {...(t === tab ? { 'aria-current': 'page' as const } : {})}>{TAB[t]}</a>)}</nav>
          <section className="pl-head"><strong>{head.n}</strong><div><em>widgets plugged in</em><p>{head.say}</p></div><Keys keys={head.keys} sock /></section>
          {part()}
          {tab === 'widgets' && id ? open ? <Passport x={open} d={data} plugs={plugs} /> : <p className="pl-foot">No widget is called {id}.</p> : null}
        </div>
      )}
    </main>
  )
}
