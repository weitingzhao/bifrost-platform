import { type ReactNode, useEffect, useRef, useState } from 'react'
import { BarMore, ThemeMenu, useReach } from 'bifrost-sdk'
import { ArrowDownWideNarrow, Bot, Ellipsis, House, PanelsTopLeft, Pencil, Search, User } from 'lucide-react'
import type { SeatCard } from '@/api/seatCard'
import { type HeadAgent, type HeadSeat, modelName, seatHeadName } from './aliveBlocks'
import { openerOf } from './opener'
import type { BriefHeadOf } from './useBriefHead'
import { useConnections } from './usePlugs'
import './topBar.css'

/*
 * The bar over every #brief page, one line at one place: on the left where you are and, where there is room, the agent that
 * opened the page; on the right always the same tools in the same order. What a narrow window has no room for stands in the
 * tools' ⋯ (barMore.ts). A tool that cannot work on the page stays in
 * its place, greyed, and says why on hover. Nothing a page shows moves it.
 */

/** Where the page sits: the lobby, or after it the widget or page open; home: where in the lobby it belongs. */
export type Trail = { leaf?: string | null; home?: string | null }

/** The kept numbers on this computer (dev server, PROD_READ_SNAPSHOT): nobody signs in to them. */
const isLocalSample = () => typeof document !== 'undefined' && document.documentElement.dataset.localSample != null

function ClaudeMark() {
  return (
    <svg viewBox="-12 -12 24 24" width="16" height="16" aria-hidden="true">
      {Array.from({ length: 12 }, (_, i) => <path key={i} d={i % 2 ? 'M-1.1 -1.5 L0 -8.2 L1.1 -1.5 Z' : 'M-1.4 -1.5 L0 -11 L1.4 -1.5 Z'} transform={`rotate(${i * 30 + 7})`} fill="var(--agent-claude, currentColor)" />)}
      <circle r="2.2" fill="var(--agent-claude, currentColor)" />
    </svg>
  )
}
const MAKERS: Record<string, string> = { claude: 'Anthropic · Claude', codex: 'OpenAI · Codex' }
/** Effort as signal bars: low one, medium two, high three, xhigh or max four; none lit when the heartbeat says none. */
const BARS: Record<string, number> = { low: 1, medium: 2, high: 3, xhigh: 4, max: 4 }

/** The seat's duty card, one click away: what it owns, decides alone, promises, the walls it keeps, what is not its own. */
function Seat({ seat, card }: { seat: HeadSeat; card: SeatCard | null }) {
  const c = card?.card, name = seatHeadName(seat, card?.seat.title)
  const parts: [string, string[]][] = c ? [['Owns', c.owns ?? []], ['Decides alone', c.decide_alone ?? []], ['Promises', c.promises ?? []], ['Walls', c.walls ?? []], ['Must answer', c.must_answer ?? []], ['Not mine', (c.not_mine ?? []).map(n => `${n.what} → ${n.to}`)]] : []
  return (
    <details className="tb-pop" data-testid="brief-seatcard">
      <summary title={`seat ${seat.seat}${card?.seat.charter ? ` · charter ${card.seat.charter}` : ''} · click for its duties`}><b>{name}</b></summary>
      <div className="tb-card" role="dialog" aria-label={`Seat ${seat.seat}: its duties`}>
        <p><b>{name}</b> {seat.seat}{card?.seat.domain_name ? ` · domain ${card.seat.domain_name}` : ''}{seat.session ? ` · ${seat.session}` : ''}</p>
        {card == null ? <p>The seat card was not read.</p> : !c ? <p>This seat has no identity card beside the roster.</p>
          : parts.filter(([, xs]) => xs.length).map(([h, xs]) => <section key={h}><h4>{h}</h4><ul>{xs.map((x, i) => <li key={i}>{x}</li>)}</ul></section>)}
        {c?.as_of ? <p>card as of {c.as_of.slice(0, 10)}</p> : null}
      </div>
    </details>
  )
}

/** The agent that opened the page, or the one that keeps it; a page nobody's agent opened says so in the same place. */
function Who({ of, line }: { of: BriefHeadOf; line?: string | null }) {
  const { seat, card, agent } = of
  if (!seat) return <div className="tb-who" data-testid="brief-seat"><span className="tb-none">{line ? `${line} is not on the map` : 'No agent opened this page'}</span></div>
  const a: HeadAgent | null = agent ?? null, lit = a?.effort ? BARS[a.effort] ?? 0 : 0
  const maker = a ? MAKERS[a.vendor] ?? a.vendor : ''
  return (
    <div className="tb-who" data-testid="brief-seat" title={`${openerOf() ? 'The agent that opened this page' : 'The agent that keeps this page'}${seat.session ? `: ${seat.session}` : ''}`}>
      {a ? <span className="tb-mark" data-vendor={a.vendor} title={maker} aria-label={maker}>{a.vendor === 'claude' ? <ClaudeMark /> : <i>{a.vendor[0]?.toUpperCase() ?? '?'}</i>}</span> : null}
      {card !== undefined ? <Seat seat={seat} card={card} /> : <b>{seat.name}</b>}
      {a || seat.awake ? (
        // Model, effort and awake: one dot, coloured as awake is, the three in words on hover, focus or a long press.
        <span className="tb-state" tabIndex={0} data-awake={seat.awake ?? ''} aria-label={[a ? `${a.model ? modelName(a.model) : 'model ?'}${a.effort ? `, effort ${a.effort}` : ''}` : '', seat.awake ? `${seat.awake}${seat.awakeAgo ? ` ${seat.awakeAgo}` : ''}` : ''].filter(Boolean).join(' · ')}>
          <i aria-hidden="true" />
          <span className="tb-state-pop" role="tooltip">
      {a ? <span className="tb-model" data-testid="brief-agent" title={`${maker}${a.version ? ` · client ${a.version}` : ''} · as its heartbeats last reported`}>{a.model ? modelName(a.model) : 'model ?'}</span> : agent === null ? <span className="tb-none" data-testid="brief-agent">agent not heard from</span> : null}
      {a ? <span className="tb-effort" title={a.effort ? `effort ${a.effort}` : 'effort not reported by its heartbeats'} aria-label={a.effort ? `effort ${a.effort}` : 'effort not reported'}>{[1, 2, 3, 4].map(n => <i key={n} {...(n <= lit ? { 'data-on': '' } : {})} />)}</span> : null}
      {seat.awake ? <span className="tb-awake" data-awake={seat.awake} title="awake when the newest of heartbeat, mail read and commit is recent"><i aria-hidden="true" />{seat.awake}{seat.awakeAgo ? ` ${seat.awakeAgo}` : ''}</span> : null}
          </span>
        </span>
      ) : null}
    </div>
  )
}

/** The lobby, and after it what is open in it: a widget, or a page that is none of its own. */
function Where({ trail }: { trail: Trail }) {
  return (
    <nav className="tb-where" aria-label="Where you are" data-testid="tb-where">
      <a className="tb-home" href={trail.home ?? '#brief'} title="Lobby: every domain, every class" aria-label="Lobby"><House aria-hidden="true" /><u>Lobby</u></a>
      {trail.leaf ? <><em aria-hidden="true">›</em><h1 title={trail.leaf}>{trail.leaf}</h1></> : <h1 className="sr-only">Lobby</h1>}
    </nav>
  )
}

/** How far the page is scrolled before what passes under its head is all behind glass. */
const GLASS = 56
/** One sheet behind the bar and the row under it, come up as the page is scrolled. Where the bar scrolls away with the
 *  page (a phone) it waits until the row stands at the top. */
function Glass() {
  const sheet = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const on = () => {
      const g = sheet.current, bar = g?.nextElementSibling
      if (g && bar) g.style.opacity = String(Math.min(1, Math.max(0, (window.scrollY - (getComputedStyle(bar).position === 'fixed' ? 0 : bar.clientHeight)) / GLASS)))
    }
    on(); window.addEventListener('scroll', on, { passive: true }); window.addEventListener('resize', on)
    return () => { window.removeEventListener('scroll', on); window.removeEventListener('resize', on) }
  }, [])
  return <div className="tb-glass" ref={sheet} aria-hidden="true" />
}

/** The other applications connected here, each opened by its name. One that does not answer says so in its place. */
function Elsewhere({ className }: { className: string }) {
  const on = useReach(useConnections() ?? [])
  return on.map(({ of, reached }) => <a key={of.id} className={className} href={of.at} title={reached === false ? `${of.name} does not answer now` : `Open ${of.name}`} data-testid={`to-${of.id}`} {...(reached === false ? { 'data-no': '' } : {})}>{of.name} {reached === false ? <small>not reached</small> : <i aria-hidden="true">↗</i>}</a>)
}

/** On a phone, a long press on anything in the bar says its name, as the pointer's hover does (Owner 12-11 about 15:40 CT). */
function useLongPress(bar: { current: HTMLElement | null }): { text: string; x: number; y: number } | null {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null)
  useEffect(() => {
    const el = bar.current
    if (!el) return
    let timer = 0, hide = 0
    const start = (e: TouchEvent) => {
      const t = (e.target as Element).closest<HTMLElement>('[title], [aria-label]')
      if (!t || t.closest('.tb-state')) return
      const text = t.getAttribute('title') || t.getAttribute('aria-label') || '', r = t.getBoundingClientRect()
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        setTip({ text, x: Math.max(8, Math.min(r.left, window.innerWidth - 248)), y: r.bottom + 6 })
        window.clearTimeout(hide); hide = window.setTimeout(() => setTip(null), 2400)
      }, 450)
    }
    const stop = () => window.clearTimeout(timer)
    el.addEventListener('touchstart', start, { passive: true }); el.addEventListener('touchend', stop); el.addEventListener('touchmove', stop, { passive: true })
    return () => { stop(); window.clearTimeout(hide); el.removeEventListener('touchstart', start); el.removeEventListener('touchend', stop); el.removeEventListener('touchmove', stop) }
  }, [bar])
  return tip
}

const off = (what: string) => `${what}: this page is no arrangement of widgets`
export function TopBar({ of, trail, line = null, trust, tools, clock, as = 'page', pageHref, textHref }: {
  of: BriefHeadOf
  trail: Trail
  /** The line the page names, for the pages that are opened for one. */
  line?: string | null
  /** How far the page's numbers can be trusted; false: it has none to say it of. */
  trust?: ReactNode
  /** The page's own search, Edit, Sort and more; greyed in their place when it has none. */
  tools?: ReactNode
  /** When the page read the system, and the way to read again. */
  clock?: ReactNode
  as?: 'page' | 'text'
  pageHref?: string | null
  textHref?: string | null
}) {
  const bar = useRef<HTMLDivElement>(null), [moreOpen, setMoreOpen] = useState(false), tip = useLongPress(bar)
  // An open list closes on a click anywhere else and on the way to another page.
  useEffect(() => {
    const shut = (e: Event) => { for (const d of bar.current?.querySelectorAll('details[open]') ?? []) if (e.type === 'hashchange' || !d.contains(e.target as globalThis.Node)) d.removeAttribute('open') }
    document.addEventListener('click', shut); window.addEventListener('hashchange', shut)
    return () => { document.removeEventListener('click', shut); window.removeEventListener('hashchange', shut) }
  }, [])
  const account = isLocalSample() ? <details className="tb-pop"><summary className="tb-local" title="Local: saved numbers on this computer, no sign-in needed" aria-label="Local"><User aria-hidden="true" /><u>Local</u></summary><div className="tb-card"><ThemeMenu /></div></details> : of.account
  const more = (
    <>
      <div className="tb-under" data-under="1180"><Who of={of} line={line} /></div>
      {clock ? <div className="tb-under" data-under="760">{clock}</div> : null}
      <div className="tb-under" data-under="600"><Elsewhere className="sum-item" /><div className="tb-under-account">{account}</div></div>
    </>
  )
  // Page or Agent view: one icon, that goes to the other; which one it is now, and where it goes, on hover.
  const other = as === 'page'
    ? { word: 'Agent view', href: textHref, said: 'Agent view: this page in words, as get_brief gives it to an agent', why: 'This page has no text for an agent yet', icon: <Bot aria-hidden="true" /> }
    : { word: 'Page', href: pageHref, said: 'Page: back to this page drawn for a person', why: 'Already drawn for a person', icon: <PanelsTopLeft aria-hidden="true" /> }
  const face = other.href
    ? <a className="tb-face" href={other.href} aria-label={other.word} title={`Seen as ${as === 'page' ? 'a page' : 'text'}. ${other.said}`} data-as={as}>{other.icon}</a>
    : <span className="tb-face" role="img" aria-disabled="true" aria-label={other.word} title={`${other.word}: ${other.why}`} data-as={as}>{other.icon}</span>
  return (
    <>
      <Glass />
      <div className="tb" ref={bar} data-testid="top-bar" {...(trust === false ? { 'data-trustless': '' } : {})}>
        <div className="tb-in">
          <div className="tb-left"><Where trail={trail} /><Who of={of} line={line} /></div>
          <div className="tb-right">
            {trust}
            <div className="tb-tools" data-testid="tb-tools"><BarMore.Provider value={more}>{tools ?? <div className="sum-tools"><button type="button" className="sum-btn" disabled title={off('Find')}><Search aria-hidden="true" /><u>Find a widget</u></button><button type="button" className="sum-btn" disabled title={off('Edit')}><Pencil aria-hidden="true" /><u>Edit</u></button><button type="button" className="sum-btn" disabled title={off('Sort')}><ArrowDownWideNarrow aria-hidden="true" /><u>Sort</u></button><button type="button" className="sum-btn sum-icon tb-over" disabled title={off('More')} aria-label="More"><Ellipsis aria-hidden="true" /></button><details className="tb-pop tb-under" data-under="1180" onToggle={e => setMoreOpen(e.currentTarget.open)}><summary className="sum-btn sum-icon" aria-label="More"><Ellipsis aria-hidden="true" /></summary><div className="tb-card tb-list">{moreOpen ? more : null}</div></details></div>}</BarMore.Provider></div>
            <div className="tb-clock" data-testid="tb-clock">{clock ?? <span className="tb-none" title="This page has not read the system yet">not read</span>}</div>
            {face}
            <Elsewhere className="tb-console" />
            <span className="tb-account" data-testid="tb-account">{account}</span>
          </div>
        </div>
      </div>
      {tip ? <div className="tb-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div> : null}
      <div className="tb-room" aria-hidden="true" />
    </>
  )
}
