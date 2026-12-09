import { type ReactNode, useEffect, useRef, useState } from 'react'
import { type HeadAsk, type HeadServes, type ServedUse, servesText } from './headParts'
import { type HeadAgent, type HeadSeat, modelName, seatHeadName } from './aliveBlocks'
import type { BriefHeadOf } from './useBriefHead'
import type { SeatCard } from '@/api/seatCard'
import type { CardSummary } from './cards/cardTypes'
import { fracText, gradeOf, notJudged, isGraded, shareText } from './cards/cardTypes'
import { agoText, leftText, useNow } from './ticker'
import { Eye, FileText, House, LayoutGrid, NotebookPen, RotateCw, Square } from 'lucide-react'
import { UI_BLOCKS, type BandKind } from './blockRegistry'
import { KindName } from './cards/KindMark'

/*
 * Every #brief page's head, one line: on the left what the page answers (one block: its name; several: the preset's
 * name or the blocks named) and the range to choose (goal and round pills, CI's days); on the right how fresh the
 * numbers are and whose they are (system or a line's own words, as small tags), and the time window only when a
 * block on the page reads one. Several blocks add their jump links as small tags in the middle. At 390 it folds to two
 * lines: name and range, then the rest. At 1440 it stays under a quarter of a card row (plan-page-story acceptance).
 * Under it, the Ask row: each block on the page and how it is asked for, from the block registry's ask (ZONE-2 s2,
 * 10-cockpit/I39), so the questions a page answers are read off the registry and never written into the page.
 */

export type HeadTag = { label: string; line?: boolean; title: string }
export type HeadJump = { id: string; label: string; note?: boolean }

const AT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })
const DAY_AT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** A time the head says: the hour alone today, with the day otherwise. */
export function headTime(ms: number, now = Date.now()): string {
  const day = (t: number) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Chicago' })
  return `${(day(ms) === day(now) ? AT : DAY_AT).format(new Date(ms))} CT`
}

export function BriefHead({ title, mark, of, summary, stripBelow, scope, jumps, window, windowFull, tools, read, written, tags, notes, asks, every, onRefresh, picked, onPick, serves, text }: {
  title: string
  /** The window said whole, on the short form's hover. */
  windowFull?: string | null
  /** The summary's own tools (SummaryTools: add, edit, more), between the title and the clock (BRIEF-SPEC 5h). */
  tools?: ReactNode
  /** The address as=text: the same view as an agent reads it, one click from the page (viewHref). */
  text?: string | null
  /** Who and where, from useBriefHead and nowhere else (CI line m_01M98KGSTB): the level chip (lobby › summary › page › widget);
   *  a line's seat as the roster names it, its id, domain and whether it is awake; the seat's duty card (GET
   *  /catalog/seat), a badge that opens it; the agent sitting it as its harness reported it (GET /agent/threads); the
   *  account. Required, so a new page cannot draw a head without them. */
  of: BriefHeadOf
  /** A summary page's widgets in one line (Owner 12-06): each card's number in its colour, a click away from the card. */
  summary?: CardSummary[] | null
  /** A widget alone: its kind, the mark its card carries (KindMark). */
  mark?: BandKind
  /** The page draws that line itself, in one frame with its goal (SummaryGoalView). */
  stripBelow?: boolean
  scope?: ReactNode
  jumps?: HeadJump[]
  /** The time window the page's blocks read (days=), said only when one of them reads it. */
  window?: string | null
  /** When the page read the system, and when the ledger was last written (plan pages). */
  read?: number | null
  written?: number | null
  tags?: HeadTag[]
  notes?: ReactNode
  /** The blocks on the page with their registered ask: the Ask row. */
  asks?: HeadAsk[]
  /** How often the page reads the system by itself (ms), for the countdown; null when it reads only on open. */
  every?: number | null
  /** Read everything again now. */
  onRefresh?: () => void
  /** The widget the summary strip shows alone (null: all), and how a tab picks one. */
  picked?: string | null
  onPick?: (id: string | null) => void
  /** The preset's pairing with its uses: the Served-by row (registry serves). */
  serves?: HeadServes | null
}) {
  const [asksOpen, setAsksOpen] = useState(false)
  const { kind, seat, card, agent, account } = of
  return (
    <header className="brief-head" data-testid="brief-head">
      <div className="brief-head-left">
        {/* The way back to the lobby stands left of both lines, so the board's two lines start at the same edge. */}
        {kind?.level === 'lobby' ? null : <Home line={seat?.seat ?? null} />}
        {seat ? (
          <span className="brief-seat" data-testid="brief-seat" title={`seat ${seat.seat} · domain ${seat.domain}`}>
            {/* Two lines, two things (Owner 12-06). Line one is the board and the seat it belongs to: the post and its duty
                card, which stay when the agent changes. Line two is the agent working it now: the thread's name as the Owner
                named it in the sidebar, its maker, model and effort, and whether it is awake. Ids go on hover. */}
            <h1 className="brief-seat-line">{kind ? <KindChip kind={kind} /> : null}{card !== undefined ? <SeatBadge seat={seat} card={card} /> : <>{seat.name}</>}</h1>
            <span className="brief-seat-agent">
              {agent !== undefined ? <AgentMark agent={agent} /> : null}
              <b className="brief-agent-name">{seat.session ?? 'no session reported for this seat'}</b>
              {agent !== undefined ? <AgentBadge agent={agent} /> : null}
              {seat.awake ? <span className="brief-seat-awake" data-awake={seat.awake} title="awake when the newest of heartbeat, mail read and commit is recent (the map's workforce)"><i aria-hidden="true" />{seat.awake}{seat.awakeAgo ? ` ${seat.awakeAgo}` : ''}</span> : null}
            </span>
          </span>
        ) : <h1 title={title} className="brief-title-line">{kind ? <KindChip kind={kind} /> : null}{mark ? <span className="brief-title-kind"><KindName kind={mark} /></span> : null}{title}</h1>}
        {seat ? null : scope}
      </div>
      {jumps && jumps.length > 1 ? (
        <nav className="brief-contents" aria-label="Blocks on this page" data-testid="brief-contents">
          {jumps.map(j => (
            <button key={j.id} type="button" className="brief-jump" {...(j.note ? { 'data-note': '' } : {})} onClick={() => document.getElementById(j.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{j.label}</button>
          ))}
        </nav>
      ) : null}
      {tools}
      <div className="brief-head-right">
        {window ? <span className="brief-window" title={`The time window this page's numbers count: ${windowFull ?? window}`}>{window}</span> : null}
        <HeadClock written={written ?? null} read={read ?? null} every={every ?? null} onRefresh={onRefresh} />
        {/* The source tags count the blocks by who wrote them; a board's summary strip already marks the line's own
            words (dashed), so the board leaves them out (Owner 12-07: what do 5 system and 1 line mean). */}
        {text ? <span className="brief-as-switch" role="group" aria-label="View"><span className="brief-as" aria-current="page">Page</span><a className="brief-as" href={text} title="The same view as an agent reads it (get_brief, as=text)">Agent view</a></span> : null}
        {summary?.length ? null : tags?.map(t => <span key={t.label} className="brief-tag" {...(t.line ? { 'data-line': '' } : {})} title={t.title}>{t.label}</span>)}
        {/* Who is signed in, and the way in: a brief page has no Console shell, so signing in took a trip to the home
            page (Owner 12-06). The Console's own menu, so the token, role and sign-out are the shell's. */}
        {account}
      </div>
      {/* A board's range (rounds, order, goals) on its own row under who and what, so the head is not one crowded line. */}
      {seat && scope ? <div className="brief-head-scope" data-testid="brief-head-scope">{scope}</div> : null}
      {summary?.length && !stripBelow ? <SummaryStrip cards={summary} picked={picked ?? null} onPick={onPick} /> : null}
      {/* A board's summary strip names every widget and each widget carries its own ask, so no Ask row (Owner 12-06). */}
      {asks?.length && !summary?.length ? (
        <p className="brief-asks" data-testid="brief-asks" data-open={asksOpen ? '' : undefined} title="How to ask an agent for each block on this page (block registry)">
          <span className="brief-asks-h">Ask</span>
          {/* Narrow, the rows fold to this one line (CI line m_01M97EN5: six rows filled a phone's first screen). */}
          <button type="button" className="brief-asks-more" aria-expanded={asksOpen} onClick={() => setAsksOpen(o => !o)}>{asksOpen ? 'less' : `${asks.length} block${asks.length === 1 ? '' : 's'} ›`}</button>
          {asks.map(a => <span key={a.id} className="brief-ask" data-ask={a.id}><b>{a.name}</b> {a.ask.join(' · ')}</span>)}
        </p>
      ) : null}
      {serves ? (
        <p className="brief-asks brief-serves" data-testid="brief-serves" title={`What agents are given to reach this page and how much each was used (block registry serves): ${servesText(serves)}`}>
          <span className="brief-asks-h">Served by · {serves.days} d</span>
          <span className="brief-ask"><b>Skill</b> {served(serves.skills)}</span>
          <span className="brief-ask"><b>MCP</b> {served(serves.tools)}</span>
          <span className="brief-ask"><b>Hook</b> {serves.hooks.join(' · ') || '–'}{serves.hints.length ? <> {serves.reason ? <span data-muted="">{serves.reason}</span> : served(serves.hints)}</> : null}</span>
          {serves.outcome ? (
            <span className="brief-ask" data-outcome={serves.outcome.met * 2 < serves.outcome.of ? 'short' : 'ok'} title="Turns that did what this page is for, of all the turns the hook measured">
              <b>{serves.outcome.met} of {serves.outcome.of}</b> {serves.outcome.label}
            </span>
          ) : null}
        </p>
      ) : null}
      {notes}
    </header>
  )
}

/** The makers a heartbeat names: their name on hover and their mark. */
const MAKERS: Record<string, { name: string }> = { claude: { name: 'Anthropic · Claude' }, codex: { name: 'OpenAI · Codex' } }

/** Claude's spark: twelve tapered rays around a point, in Claude's clay colour. */
function ClaudeMark() {
  return (
    <svg viewBox="-12 -12 24 24" width="18" height="18" aria-hidden="true">
      {Array.from({ length: 12 }, (_, i) => (
        <path key={i} d={i % 2 ? 'M-1.1 -1.5 L0 -8.2 L1.1 -1.5 Z' : 'M-1.4 -1.5 L0 -11 L1.4 -1.5 Z'} transform={`rotate(${i * 30 + 7})`} fill="var(--agent-claude, currentColor)" />
      ))}
      <circle r="2.2" fill="var(--agent-claude, currentColor)" />
    </svg>
  )
}

function AgentMark({ agent }: { agent: HeadAgent | null }) {
  if (!agent) return null
  const name = MAKERS[agent.vendor]?.name ?? agent.vendor
  return (
    <span className="brief-agent-mark" data-vendor={agent.vendor} title={name} aria-label={name}>
      {agent.vendor === 'claude' ? <ClaudeMark /> : <i>{agent.vendor[0]?.toUpperCase() ?? '?'}</i>}
    </span>
  )
}

/** Effort as signal bars: low one, medium two, high three, xhigh or max four; none lit when the heartbeat reports none. */
const EFFORT_BARS: Record<string, number> = { low: 1, medium: 2, high: 3, xhigh: 4, max: 4 }
function EffortBars({ effort }: { effort: string | null }) {
  const lit = effort ? EFFORT_BARS[effort] ?? 0 : 0
  const say = effort ? `effort ${effort}` : 'effort not reported by its heartbeats (asked of lineage, m_01M97EQD2R)'
  return (
    <span className="brief-effort" data-lit={lit} title={say} aria-label={say}>
      {[1, 2, 3, 4].map(n => <i key={n} style={{ height: `${3 + n * 2.5}px` }} {...(n <= lit ? { 'data-on': '' } : {})} />)}
    </span>
  )
}

function AgentBadge({ agent }: { agent: HeadAgent | null }) {
  if (!agent) return <span className="brief-agent brief-agent-none" data-testid="brief-agent">agent not heard from</span>
  const maker = MAKERS[agent.vendor]?.name ?? agent.vendor
  return (
    <span className="brief-agent" data-testid="brief-agent" title={`${maker}${agent.model ? ` · ${agent.model}` : ''}${agent.version ? ` · client ${agent.version}` : ''} · as its heartbeats last reported (GET /agent/threads)`}>
      <b>{agent.model ? modelName(agent.model) : 'model ?'}</b>
      <EffortBars effort={agent.effort} />
    </span>
  )
}

/** The seat's duty card, one click away: what it owns, decides alone, promises, the walls it keeps and what is not its
 *  own, as the card beside the roster writes them (GET /catalog/seat). */
function SeatBadge({ seat, card }: { seat: HeadSeat; card: SeatCard | null }) {
  const c = card?.card
  const name = seatHeadName(seat, card?.seat.title)
  const parts: [string, string[]][] = c ? [['Owns', c.owns ?? []], ['Decides alone', c.decide_alone ?? []], ['Promises', c.promises ?? []], ['Walls', c.walls ?? []], ['Must answer', c.must_answer ?? []], ['Not mine', (c.not_mine ?? []).map(n => `${n.what} → ${n.to}`)]] : []
  return (
    <details className="brief-seatcard" data-testid="brief-seatcard">
      <summary title={`seat ${seat.seat}${card?.seat.charter ? ` · charter ${card.seat.charter}` : ''} · click for its duties`}>{name}{card?.seat.title && card.seat.title.trim() !== name ? <span className="brief-seatcard-title">{card.seat.title}</span> : null}<span className="brief-seatcard-open">▾</span></summary>
      <div className="brief-seatcard-body" role="dialog" aria-label={`Seat ${seat.seat}: its duties`}>
        <div className="brief-seatcard-head"><b>{name}</b> <span>{seat.seat}{card?.seat.domain_name ? ` · domain ${card.seat.domain_name}` : ''}{card?.seat.charter ? ` · ${card.seat.charter}` : ''}</span></div>
        {card == null ? <p className="brief-agent-none">The seat card was not read.</p>
          : !c ? <p className="brief-agent-none">This seat has no identity card beside the roster.</p>
            : parts.filter(([, xs]) => xs.length).map(([h, xs]) => (
              <section key={h}><h4>{h}</h4><ul>{xs.map((x, i) => <li key={i}>{x}</li>)}</ul></section>
            ))}
        {c?.as_of ? <p className="brief-seatcard-foot">card as of {c.as_of.slice(0, 10)} · computed {card?.as_of ? card.as_of.slice(0, 16).replace('T', ' ') + 'Z' : ''}</p> : null}
      </div>
    </details>
  )
}

/** A summary page's line: every card on it as its name and number, the number in the card's colour (its tone, else red
 *  when it wants someone), so the page is read from its head; a click scrolls to the card. */
const ASK_OF = new Map(UI_BLOCKS.filter(b => b.ask.length).map(b => [b.id, b.ask]))

/** The parts a tile draws as its small bar: the card's key (legend) or its bar's parts, empty parts left out. */
const tileParts = (c: CardSummary) => c.gauge ? [{ key: isGraded(c.gauge) ? gradeOf(c.gauge).key : 'grey-2' as const, label: c.gauge.what, value: c.gauge.good }, { key: 'todo' as const, label: 'to go', value: c.gauge.of - c.gauge.good }].filter(p => p.value > 0) : (c.legend ?? (c.chart && (c.chart.kind === 'segments' || c.chart.kind === 'columns') ? c.chart.parts : []) ?? []).filter(p => p.value > 0)

export function SummaryStrip({ cards, picked, onPick }: { cards: CardSummary[]; picked: string | null; onPick?: (id: string | null) => void }) {
  // Owner 12-07: each widget a small tile of its own (name, number, a small bar of its parts), not words in a frame; a
  // tile picks its widget alone, a second click or the All switch beside shows them all again. Its second line is the
  // small bar or nothing: the words stay on the card and in the tile's hover (CI line m_01M97QGR4V: cut sentences).
  const nav = useRef<HTMLDivElement>(null)
  // On a phone the tiles scroll sideways: the picked one is brought into view.
  useEffect(() => { nav.current?.querySelector('[aria-selected=true]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' }) }, [picked])
  return (
    <div className="brief-summary-wrap">
      <div ref={nav} className="brief-summary" data-testid="brief-summary" role="tablist" aria-label="Widgets on this page" {...(picked ? { 'data-picked': '' } : {})}>
        {cards.map(c => {
          // A line's own words are not a state: no tone, drawn dashed (ui-design m_01M97GNTKG).
          const tone = c.source === 'line' || notJudged(c) ? undefined : c.gauge ? gradeOf(c.gauge).key : c.main.tone ?? (c.state === 'watch' ? 'you' : c.state === 'unmeasured' ? undefined : 'done')
          const on = picked === c.id
          const parts = tileParts(c)
          const total = parts.reduce((n, p) => n + p.value, 0)
          return (
            <button key={c.id} type="button" role="tab" aria-selected={on} className="brief-tile" {...(c.source === 'line' ? { 'data-line': '' } : {})} onClick={() => onPick?.(on ? null : c.id)} title={`${c.name}: ${c.say}${ASK_OF.get(c.id) ? `\nAsk: ${ASK_OF.get(c.id)!.join(' · ')}` : ''}`}>
              <span className="brief-tile-nm">{c.tab ?? c.name}</span>
              <span className="brief-tile-main"><b data-tone={tone}>{c.gauge ? shareText(c.gauge) : notJudged(c) ? '–' : c.main.value}</b>{c.gauge ? <span className="brief-tile-u">{fracText(c.gauge)}</span> : notJudged(c) ? <span className="brief-tile-u">not measured</span> : c.main.unit ? <span className="brief-tile-u">{c.main.unit.replace(/^of /, '/ ')}</span> : null}</span>
              {total ? (
                <span className="brief-tile-bar" aria-hidden="true">{parts.map(p => <i key={p.label} data-s={p.key} style={{ flexGrow: p.value }} />)}</span>
              ) : null}
            </button>
          )
        })}
      </div>
      <label className="brief-all" title="Show every widget">
        <input type="checkbox" role="switch" checked={picked == null} onChange={() => onPick?.(null)} />
        <span className="brief-all-track" aria-hidden="true"><span className="brief-all-thumb" /></span>
        All
      </label>
    </div>
  )
}

/** The head's times as they move (Owner 12-07): how long ago the line wrote its ledger, how long ago this page read the
 *  system, and the seconds to its next read; a click on the read reads everything again now. Exact times on hover. */
function HeadClock({ written, read, every, onRefresh }: { written: number | null; read: number | null; every: number | null; onRefresh?: () => void }) {
  const now = useNow()
  return (
    <>
      {written != null ? <span className="brief-clock" data-ledger="" title={`Ledger: the line last wrote it ${agoText(written, now)} ago (${headTime(written, now)})`}><NotebookPen aria-hidden="true" />{agoText(written, now)}</span> : null}
      {read != null ? (
        <button type="button" className="brief-clock brief-read" onClick={onRefresh} disabled={!onRefresh} title={`Read: this page read the system ${agoText(read, now)} ago (${headTime(read, now)})${every ? `; next read in ${leftText(read + every, now)}` : ''}. Click to read again now.`}>
          <Eye aria-hidden="true" />{agoText(read, now)}{every ? <span className="brief-read-next"><RotateCw aria-hidden="true" />{leftText(read + every, now)}</span> : null}
        </button>
      ) : null}
    </>
  )
}

/** Back to the lobby, every summary page (Owner 12-07). */
function Home({ line }: { line: string | null }) {
  // The lobby keeps the line it was opened from, so it carries the same seat and agent (Owner 12-07).
  const href = line ? `#brief?line=${encodeURIComponent(line)}` : '#brief'
  return <a className="brief-home" href={href} title="All summaries" aria-label="All summaries"><House aria-hidden="true" /></a>
}

/** The levels a brief page sits at, from the outside in: the lobby of every summary, a summary page of widgets (Board,
 *  Station…), one widget alone, or a page of blocks that is none of these. */
export type HeadKind = { level: 'lobby' | 'summary' | 'widget' | 'page'; name: string; /** A widget's summary, the way back to it. */ up?: { name: string; href: string }; /** A summary's way across: every summary, by the lobby's groups. */ others?: { title: string; empty: string; items: { name: string; href: string; on: boolean }[] }[] }
// One icon a level, each told apart at 16 px: the lobby a house (and the way back to it), a summary a grid of
// widgets, a widget one box (CI line m_01M98KXGZ2: a summary's dashboard icon and the lobby's grid read alike).
const KIND_ICON = { lobby: House, summary: LayoutGrid, widget: Square, page: FileText } as const
const KIND_WORD = { lobby: 'Lobby', summary: 'Summary', widget: 'Widget', page: 'Page' } as const

/** The level as an icon and the page's kind name (Board, Goals…); the level word on hover. */
function KindChip({ kind }: { kind: HeadKind }) {
  const Icon = KIND_ICON[kind.level]
  const chip = <span className="brief-kind" data-level={kind.level} title={`${KIND_WORD[kind.level]}: ${kind.name}`}><Icon aria-hidden="true" />{kind.name}</span>
  // A summary's chip opens the list of every summary, so the head leads across, not only back to the lobby.
  if (kind.others?.length) return (
    <details className="brief-seatcard brief-switch" data-testid="brief-switch">
      <summary title={`${KIND_WORD[kind.level]}: ${kind.name} · click for the other summaries`}><span className="brief-kind" data-level={kind.level}><Icon aria-hidden="true" />{kind.name}<span className="brief-seatcard-open">▾</span></span></summary>
      <nav className="brief-seatcard-body brief-switch-body" aria-label="Summaries">
        {kind.others.map(g => (
          <section key={g.title}><h4>{g.title}</h4>{g.items.length ? <ul>{g.items.map(i => <li key={i.href}><a href={i.href} {...(i.on ? { 'aria-current': 'page' as const } : {})}>{i.name}</a></li>)}</ul> : <p className="brief-switch-empty">{g.empty}</p>}</section>
        ))}
      </nav>
    </details>
  )
  // Lobby › Summary › Widget: a widget names the summary it sits in, one click back to it (Owner 12-08).
  return kind.up ? <><a className="brief-kind brief-kind-up" data-level="summary" href={kind.up.href} title={`Summary: ${kind.up.name}`} aria-label={`Back to ${kind.up.name}`}><LayoutGrid aria-hidden="true" /><span className="brief-kind-up-nm">{kind.up.name}</span></a><span className="brief-kind-sep" aria-hidden="true">›</span>{chip}</> : chip
}

/** Each served name with its use; a name not measured shows – with why on hover. */
function served(us: ServedUse[]): ReactNode {
  if (!us.length) return '–'
  return us.map((u, i) => (
    <span key={u.name}>{i ? ' · ' : ''}{u.name} {u.count == null ? <span data-muted="" title={u.why}>–</span> : <b>{u.count}</b>}</span>
  ))
}
