import { type ReactNode, useEffect, useRef, useState } from 'react'
import { type HeadAsk, type HeadServes, type ServedUse, servesText } from './headParts'
import type { BriefHeadOf } from './useBriefHead'
import type { CardSummary } from './cards/cardTypes'
import { fracText, gradeOf, notJudged, isGraded, shareText } from './cards/cardTypes'
import { agoText, leftText, useNow } from './ticker'
import { NotebookPen, RotateCw } from 'lucide-react'
import { UI_BLOCKS, type BandKind } from './blockRegistry'
import { KindName } from 'bifrost-sdk'
import { TopBar, type Trail } from './TopBar'

/*
 * Every #brief page's head: the bar (TopBar), the same on every page, then what only this page has: its jump links, the
 * time window its blocks read, its range (goal and round pills, CI's days), its widgets in one strip.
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

export function BriefHead({ title, mark, of, summary, stripBelow, scope, jumps, window, windowFull, trust, tools, read, oldest, written, tags, notes, asks, every, onRefresh, picked, onPick, serves, text, as, page }: {
  title: string
  /** The window said whole, on the short form's hover. */
  windowFull?: string | null
  /** How far the page's numbers can be trusted, in the bar. */
  trust?: ReactNode
  /** The page's own tools (find, edit, more), between the title and the clock (BRIEF-SPEC 5h). */
  tools?: ReactNode
  /** The address as=text: the same view as an agent reads it, one click from the page (viewHref). */
  text?: string | null
  /** The face drawn now, and the address of the page's own face. */
  as?: 'page' | 'text'
  page?: string | null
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
  /** read is when the oldest number of the page was worked out, not when the page asked. */
  oldest?: boolean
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
  const { kind, seat } = of
  const trail: Trail = kind?.level === 'lobby' ? {} : { leaf: kind?.name ?? title, home: kind?.up?.href ?? null }
  return (
    <header className="brief-head" data-testid="brief-head">
      <TopBar of={of} trail={trail} line={seat?.seat ?? null} trust={trust} tools={tools} as={as} pageHref={page} textHref={text}
        clock={read != null || written != null ? <HeadClock written={written ?? null} read={read ?? null} oldest={oldest ?? false} every={every ?? null} onRefresh={onRefresh} /> : null} />
      {mark ? <span className="brief-title-kind"><KindName kind={mark} /></span> : null}
      {jumps && jumps.length > 1 ? (
        <nav className="brief-contents" aria-label="Blocks on this page" data-testid="brief-contents">
          {jumps.map(j => (
            <button key={j.id} type="button" className="brief-jump" {...(j.note ? { 'data-note': '' } : {})} onClick={() => document.getElementById(j.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{j.label}</button>
          ))}
        </nav>
      ) : null}
      {window || (tags?.length && !summary?.length) ? (
        <div className="brief-head-right">
          {window ? <span className="brief-window" title={`The time window this page's numbers count: ${windowFull ?? window}`}>{window}</span> : null}
          {/* A board's summary strip already marks the line's own words (dashed), so the board leaves the source tags out. */}
          {summary?.length ? null : tags?.map(t => <span key={t.label} className="brief-tag" {...(t.line ? { 'data-line': '' } : {})} title={t.title}>{t.label}</span>)}
        </div>
      ) : null}
      {!seat && scope ? <div className="brief-head-scope">{scope}</div> : null}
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
/** How long ago, to the nearest unit, for the bar: 40s, 12m, 3h, 2d; the minutes are in its words on hover (Owner 12-11 about 15:40 CT). */
function nearAgo(ms: number, at: number): string {
  const s = Math.max(0, (at - ms) / 1000)
  return s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`
}
/** When the page read the system and the ledger was written: an icon each, how long ago beside it, all of it in words on hover. */
function HeadClock({ written, read, oldest, every, onRefresh }: { written: number | null; read: number | null; oldest: boolean; every: number | null; onRefresh?: () => void }) {
  const now = useNow()
  return (
    <>
      {written != null ? <span className="brief-clock" data-ledger="" title={`Ledger: the line last wrote it ${agoText(written, now)} ago (${headTime(written, now)})`}><NotebookPen aria-hidden="true" /><small>{nearAgo(written, now)}</small></span> : null}
      {read != null ? (
        <button type="button" className="brief-clock brief-read" onClick={onRefresh} disabled={!onRefresh} aria-label={`Read ${agoText(read, now)} ago: read again`} title={`${oldest ? `The oldest number here is ${agoText(read, now)} old` : `Read: this page read the system ${agoText(read, now)} ago`} (${headTime(read, now)})${every ? `; next read in ${leftText(read + every, now)}` : ''}. Click to read again now.`}>
          <RotateCw aria-hidden="true" /><small>{nearAgo(read, now)}</small>
        </button>
      ) : null}
    </>
  )
}

/** The levels a brief page sits at, from the outside in: the lobby, a summary page of widgets (Board,
 *  Station…), one widget alone, or a page of blocks that is none of these. */
export type HeadKind = { level: 'lobby' | 'summary' | 'widget' | 'page'; name: string; /** A widget's summary, the way back to it. */ up?: { name: string; href: string }; /** A summary's way across: every summary, by group. */ others?: { title: string; empty: string; items: { name: string; href: string; on: boolean }[] }[] }
/** Each served name with its use; a name not measured shows – with why on hover. */
function served(us: ServedUse[]): ReactNode {
  if (!us.length) return '–'
  return us.map((u, i) => (
    <span key={u.name}>{i ? ' · ' : ''}{u.name} {u.count == null ? <span data-muted="" title={u.why}>–</span> : <b>{u.count}</b>}</span>
  ))
}
