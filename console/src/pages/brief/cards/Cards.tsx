import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { type CSSProperties, type KeyboardEvent, type MouseEvent, Fragment, createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BLOCK_GOAL, KIND_OF } from '../blockRegistry'
import { KindName, KindTexture } from './KindMark'
import { type CardChart, type CardSide, type CardSummary, type ChartPart, type Family, fracText, GRADE_RULE, gradeOf, isGraded, movedBy, notJudged, shareText, sideText, sizeOf } from './cardTypes'
import { type Columns, type LayoutItem, type Place, columnsAt, familyOf, layout } from './cardLayout'
import type { Arrangement } from '../arrangement'
import { StillReading } from './StillReading'
import { UI_BLOCKS } from '../blockRegistry'
import { agoText, everyMs, leftText, useNow } from '../ticker'
import './cards.css'
import { MergeGraph } from './MergeGraph'
import type { CardSizes } from './useCardSizes'
import { type CardArrange, useArrange } from './arrange'
import { CT_DAY } from '../briefKit'

/** A line beside the number; one that names where it goes is a link (a conclusion's Interface line). */
function SideLine({ s }: { s: CardSide }) {
  return typeof s === 'string' ? <span>{s}</span> : <span><a href={s.href}>{s.text}</a></span>
}

/** The line's newest note under its card: its own words, dashed, marked LINE; whole on hover. */
function LineNote({ n }: { n: CardSummary['lineNote'] }) {
  if (!n) return null
  return <p className="card-line-note" title={`${n.by}${n.at ? ` · ${n.at}` : ''}\n${n.text}`}><span className="card-src">line</span>{n.text}</p>
}

/*
 * The card faces every block's summary form uses (plan-page-story step 3, card standard 1-7; the widget standard,
 * bifrost-ui VISUAL-LANGUAGE.md Widgets): the frame's grid (cardLayout: families S, M, L, XL at 6, 4 or 2 columns) and
 * the All clear row; the same places on every card (name and
 * scope top left, time top right with › to the full form, the number under the name, the chart right or under, the
 * exceptions at the foot); colour only for state and only in marks, every mark with its word and a hover text. The
 * cards draw what the block worked out; they count nothing themselves.
 */

/** Cards that open in place (open=): which are open, oldest first, and the click that opens or closes one. null: this
 *  page's cards do not open (a board, or a card outside a page of cards). */
export type CardOpening = { open: readonly string[]; toggle: (id: string) => void; detail: (id: string) => ReactNode }
const Opening = createContext<CardOpening | null>(null)

/** What a click inside a card means for itself: its links, buttons and folds keep theirs; a selection is not a click. */
function ownClick(t: EventTarget | null, card: Element): boolean {
  const el = t instanceof Element ? t.closest('a, button, summary, details, input, select, textarea, label') : null
  return el != null && card.contains(el)
}

/** A card's props for opening in place: a click (or Enter, Space) anywhere but its own controls opens or closes its
 *  detail under its row; the open one is marked (data-open). Nothing on a page whose cards do not open. */
function useOpenable(id: string) {
  const o = useContext(Opening)
  if (!o) return {}
  const on = o.open.includes(id)
  return {
    'data-openable': '', 'data-open': on ? '' : undefined, tabIndex: 0, 'aria-expanded': on, 'aria-controls': `card-detail-${id}`,
    onClick: (e: MouseEvent<HTMLElement>) => {
      // A link of the card into the brief (its number, its lines, its time) opens it here too: a click anywhere on the
      // card does the same (map line 12-07: the off-map card's line jumped to b=map-off-map). Cmd/Ctrl/Shift keep the
      // link's own page; leaving the brief stays a link.
      const a = e.target instanceof Element ? e.target.closest('a') : null
      if (a && e.currentTarget.contains(a) && (a.getAttribute('href') ?? '').startsWith('#brief') && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        o.toggle(id)
        return
      }
      if (ownClick(e.target, e.currentTarget) || (window.getSelection?.()?.toString() ?? '') !== '') return
      o.toggle(id)
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
      e.preventDefault()
      o.toggle(id)
    },
  }
}

/** A card that holds more than its cells: marked data-over, so the frame draws its fade and "more ›" (a card never
 *  grows to its content; the rest is the widget alone). Measured after each draw and when the card's size changes. */
/** Rows a card may drop when they do not fit: its exceptions, its table rows, its groups, its lines. */
const ROWS = '.card-ex > li, .card-table tbody > tr, .card-group, .card-lines > span, .card-graph-rows > li, .card-detail-body > *'

/** The frame cuts what does not fit its family's cells: a row that does not fit whole is dropped whole (hidden, never
 *  faded) and the card says "+N more" with the count (widget standard 0.122.0, rule 3); anything else that runs past
 *  the foot still marks the card data-over. */
function useOver(ref: { current: HTMLElement | null }) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const mark = () => {
      const rows = [...el.querySelectorAll<HTMLElement>(ROWS)]
      // What the card draws after its first rows that holds none (a table's legend, its note, the foot's link).
      const kids = [...el.children] as HTMLElement[]
      const first = kids.findIndex(k => k.matches(ROWS) || k.querySelector(ROWS) != null)
      const tail = first < 0 ? [] : kids.slice(first + 1).filter(k => !k.matches(ROWS) && !k.querySelector(ROWS))
      rows.forEach(r => r.removeAttribute('data-cut'))
      tail.forEach(k => k.removeAttribute('data-cut'))
      const foot = el.getBoundingClientRect().bottom - 22
      let cut = 0
      for (const r of rows) {
        const b = r.getBoundingClientRect()
        if (b.height && b.bottom > foot) { r.setAttribute('data-cut', ''); cut++ }
      }
      // That tail goes whole when it does not fit, never a row for it: the rows are the card's business (ZONE-1). Cut
      // rows for the tail kept 1 of the owed list's rows at 1440 (12-08); left in, the tail ran past the card under
      // "+12 more" at 375 (12-08).
      if (tail.length && el.scrollHeight > el.clientHeight + 1) tail.forEach(k => k.setAttribute('data-cut', ''))
      if (cut) el.setAttribute('data-more', `+${cut} more`)
      else el.removeAttribute('data-more')
      el.toggleAttribute('data-over', !cut && el.scrollHeight > el.clientHeight + 2)
    }
    mark()
    if (typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(mark)
    ro.observe(el)
    return () => ro.disconnect()
  })
}

const AT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })
const timeOf = (at: string | null) => (at ? AT.format(new Date(at)) : '–')

function Head({ c, small }: { c: CardSummary; small?: boolean }) {
  const kind = KIND_OF.get(c.id)
  return (
    <div className="card-h" {...(kind ? { 'data-kind': kind } : {})}>
      {kind ? <KindName kind={kind} /> : null}
      <span className="card-nm">{c.name}</span>
      {kind ? <KindTexture kind={kind} /> : null}
      <CardAsk id={c.id} />
      {c.source === 'line' ? <span className="card-src" title="The line's own words, not computed by the system">line</span> : null}
      {small ? null : <span className="card-scope">{c.scope}</span>}
      {c.link && !small ? <a className="card-hlink" href={c.link.href} title={c.link.title}>{c.link.text}</a> : null}
      <a className="card-t" href={c.href} title={`Open the full form · worked out ${timeOf(c.at)} CT, again every ${c.every}`}>
        {small ? null : <CardTime c={c} />}
      </a>
    </div>
  )
}

/** When the card was worked out, as seconds ago, and the seconds to its next read when it reads by itself (Owner
 *  12-07: live times, a countdown); the exact time stays on the link's hover. */
function CardTime({ c }: { c: CardSummary }) {
  const now = useNow()
  const at = c.at ? Date.parse(c.at) : NaN
  const every = everyMs(c.every)
  if (!Number.isFinite(at)) return <span className="card-tn">–{c.every ? ` ↻ ${c.every}` : ''}</span>
  return <span className="card-tn" title={`worked out ${agoText(at, now)} ago${every ? `, next in ${leftText(at + every, now)}` : `, again ${c.every}`}`}>{agoText(at, now)}{every || c.every ? <span className="card-ev"> ↻{every ? leftText(at + every, now) : ` ${c.every}`}</span> : null}</span>
}

/** How to ask an agent for this block alone, from the registry: the widget carries its own words (Owner 12-06), shown
 *  on a tap so the head stays one line. */
const ASK = new Map(UI_BLOCKS.filter(b => b.ask.length).map(b => [b.id, b.ask]))
function CardAsk({ id }: { id: string }) {
  const ask = ASK.get(id)
  if (!ask) return null
  return (
    <details className="card-ask">
      <summary title={`Ask an agent: ${ask.join(' · ')}`} aria-label="How to ask for this block">?</summary>
      <span className="card-ask-body"><b>Ask</b> {ask.join(' · ')}</span>
    </details>
  )
}

// Literal class names, so the stylesheet build sees each role (design-system role colours, never a hex here).
const CHIP_CLASS: Record<'success' | 'danger' | 'warning' | 'neutral', string> = {
  success: 'bg-success/15 text-success', danger: 'bg-danger/15 text-danger', warning: 'bg-warning/15 text-warning', neutral: 'bg-muted text-muted-foreground',
}

/** How well it stands, in one look: the share, then now over the goal, the bar to 100% with a mark where it was, and the
 *  goal in words after them (BRIEF-SPEC 5q: the number first, on every card the same). */
function GaugeFace({ c, g }: { c: CardSummary; g: NonNullable<CardSummary['gauge']> }) {
  const grade = isGraded(g) ? gradeOf(g) : null
  const moved = movedBy(g)
  const goal = BLOCK_GOAL.get(c.id)
  const whole = `${g.good} of ${g.of} ${g.what}${moved ? `, ${moved.title}` : ''}. ${GRADE_RULE}.`
  return (
    <div className="card-gauge" data-s={grade?.key ?? 'grey-2'}>
      <a className="card-big" href={c.href} data-state={c.state} {...(grade ? { 'data-tone': grade.key } : {})}>
        {shareText(g)}<small className="card-frac">{fracText(g)}</small>
      </a>
      <div className="card-gauge-bar" role="img" aria-label={`${g.good} of ${g.of}, ${shareText(g)}`} title={whole}>
        <i style={{ width: `${g.of ? (g.good / g.of) * 100 : 100}%` }} />
        {g.was ? <u style={{ left: `${g.was.of ? (g.was.good / g.was.of) * 100 : 0}%` }} /> : null}
      </div>
      <p className="card-gauge-line" title={whole}>{goal ?? g.what}{moved && moved.dir !== 'none' ? <em data-dir={moved.dir} title={moved.title}>{moved.text}</em> : null}{c.main.aside ? <span className="card-gauge-aside">{c.main.aside}</span> : null}</p>
    </div>
  )
}

/** The same face with a goal and no number against it: said so where the share would be; the number it has comes after. */
function UnjudgedFace({ c }: { c: CardSummary }) {
  const has = `${c.main.value}${c.main.unit ? ` ${c.main.unit}` : ''}${c.main.pct ? ` · ${c.main.pct}` : ''}`
  return (
    <div className="card-gauge" data-unjudged="">
      <a className="card-big" href={c.href} title="It has a goal, and no read says yet how far it is">not measured</a>
      <p className="card-gauge-line">{BLOCK_GOAL.get(c.id)}<span className="card-gauge-aside">{has}{c.main.aside ? ` · ${c.main.aside}` : ''}</span></p>
    </div>
  )
}

function Big({ c }: { c: CardSummary }) {
  if (c.gauge) return <GaugeFace c={c} g={c.gauge} />
  if (c.main.value && notJudged(c)) return <UnjudgedFace c={c} />
  // A conclusion under its page's opening keeps its table alone: the opening says the number (summaryGoal.ts).
  if (!c.main.value) return null
  return (
    <a className="card-big" href={c.href} data-state={c.state} {...(c.main.tone ? { 'data-tone': c.main.tone } : {})}>
      {c.main.value}{c.main.unit ? <small>{c.main.unit}{c.main.pct ? <> · <b className="card-pct">{c.main.pct}</b></> : null}</small> : null}{c.main.aside ? <small className="card-big-aside">{c.main.aside}</small> : null}
    </a>
  )
}

function Exceptions({ c }: { c: CardSummary }) {
  if (!c.exceptions.length) return null
  return (
    <ul className="card-ex">
      {c.exceptions.map(e => (
        <li key={e.href + e.text} data-s={e.key}>
          <i className="card-dot" aria-hidden="true" />
          <a href={e.href} title={e.title ?? `${e.text}${e.aside ? ` · ${e.aside}` : ''}`}>{e.text}</a>
          <em>{e.aside}</em>
        </li>
      ))}
    </ul>
  )
}

/** Columns: one per state, ≤24 px wide, the value on the cap; a zero stands as a baseline tick with its 0. */
function Columns({ parts, w: wide = 260, h = 62 }: { parts: ChartPart[]; w?: number; h?: number }) {
  // 52 units a column at least, so a 9-letter label (delivered, accepted) clears its neighbour at its 10.5px size on a phone.
  const w = Math.max(wide, parts.length * 52)
  const max = Math.max(1, ...parts.map(p => p.value))
  const bw = 22
  const gap = parts.length > 1 ? (w - bw * parts.length) / (parts.length - 1) : 0
  return (
    <svg className="card-svg card-columns" style={{ '--w': `${w}px` } as CSSProperties} viewBox={`0 0 ${w} ${h + 26}`} role="img" aria-label={parts.map(p => `${p.label} ${p.value}`).join(', ')}>
      {parts.map((p, i) => {
        // The tallest column leaves 14 units over it for its value, inside the drawing: a value drawn above the top was
        // cut by the card (design review 12-06 B4) or sat on the line above it on a phone (B8, the Hints card).
        const bh = p.value ? Math.max(4, (p.value / max) * (h - 14)) : 0
        const x = i * (bw + gap)
        const edge = parts.length > 1 && i === 0 ? 'start' : parts.length > 1 && i === parts.length - 1 ? 'end' : 'middle'
        const bar = (
          <g data-s={p.key}>
            <title>{p.title}</title>
            <rect x={x} y={h - bh} width={bw} height={bh} rx={4} className="card-fill" />
            <rect x={x - 3} y={0} width={bw + 6} height={h + 22} className="card-hit" />
            <text className="card-v" x={x + bw / 2} y={h - bh - 5} textAnchor="middle">{p.value}</text>
            {/* A word longer than its column's room is cut, whole on hover: long rule names ran into each other. The first
                and last words keep to the drawing's edges, or the card cut their outer letters ("tation", "ueued" at 375,
                station line 12-08). */}
            <text x={edge === 'start' ? x : edge === 'end' ? x + bw : x + bw / 2} y={h + 14} textAnchor={edge}>{p.label.length > 9 ? `${p.label.slice(0, 8)}…` : p.label}</text>
          </g>
        )
        return <g key={p.label}>{p.href ? <a href={p.href}>{bar}</a> : bar}<line x1={x - 3} x2={x + bw + 3} y1={h + 0.5} y2={h + 0.5} className="card-base" /></g>
      })}
    </svg>
  )
}

/** A whole in parts: a segment each, 2 px apart, its count inside when it fits. */
function Segments({ parts, tall }: { parts: ChartPart[]; tall?: boolean }) {
  const shown = parts.filter(p => p.value > 0)
  if (!shown.length) return <div className="card-seg card-seg-empty" data-tall={tall ? '' : undefined} title="nothing to count" />
  // A bar in stages (the plan page's order other than urgency): each stage its own run under a heading, its width its
  // count, the stages apart (impl-brief §3, the bar).
  if (shown.some(p => p.stage)) {
    const stages = [...new Set(shown.map(p => p.stage ?? ''))].map(name => ({ name, parts: shown.filter(p => (p.stage ?? '') === name) }))
    return (
      <div className="card-seg-staged" data-tall={tall ? '' : undefined}>
        {stages.map(st => {
          const n = st.parts.reduce((a, p) => a + p.value, 0)
          return (
            <div key={st.name} className="card-seg-stage" style={{ flex: n }}>
              <span className="card-seg-stage-h">{st.name} <b>{n}</b></span>
              <Segments parts={st.parts.map(({ stage: _s, ...p }) => p)} {...(tall ? { tall: true } : {})} />
            </div>
          )
        })}
      </div>
    )
  }
  return (
    <div className="card-seg" data-tall={tall ? '' : undefined} role="img" aria-label={shown.map(p => `${p.label} ${p.value}`).join(', ')}>
      {shown.map(p => {
        const inner = tall ? <span>{p.value}</span> : null
        return p.href
          ? <a key={p.label} href={p.href} data-s={p.key} style={{ flex: p.value }} title={p.title}>{inner}</a>
          : <i key={p.label} data-s={p.key} style={{ flex: p.value }} title={p.title}>{inner}</i>
      })}
    </div>
  )
}

function Cells({ chart }: { chart: Extract<CardChart, { kind: 'cells' }> }) {
  const { parts, bare, caption } = chart
  return (
    <>
      <div className="card-cells" data-bare={bare ? '' : undefined} style={{ gridTemplateColumns: `repeat(${Math.max(parts.length, 1)}, minmax(0, 1fr))` }}>
        {parts.map((p, i) => <div key={`${p.label}-${i}`} data-s={p.key} title={p.title}>{bare ? null : <><b>{p.label}</b><span>{p.sub}</span></>}</div>)}
      </div>
      {caption ? <p className="card-cells-cap">{caption}</p> : null}
    </>
  )
}

function Dots({ chart }: { chart: Extract<CardChart, { kind: 'dots' }> }) {
  const step = 24
  const w = Math.max(chart.parts.length * step, 120)
  // The two captions share the line only when both fit (10.5px text runs about 6 units a character in this box);
  // otherwise the right one takes a line of its own under the left, so they never draw over each other.
  const oneLine = (chart.left.length + chart.right.length) * 6 + 16 <= w
  const h = oneLine ? 44 : 58
  return (
    <svg className="card-svg card-dots" style={{ '--w': `${w}px` } as CSSProperties} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${chart.left} · ${chart.right}`}>
      {chart.parts.map((p, i) => (
        <g key={i} data-s={p.key} data-ring={p.ring ? '' : undefined}>
          <title>{p.title}</title>
          <circle cx={10 + i * step} cy={14} r={8} className="card-fill card-dot-c" />
        </g>
      ))}
      <text x={0} y={40}>{chart.left}</text>
      {oneLine ? <text x={w} y={40} textAnchor="end">{chart.right}</text> : <text x={0} y={54}>{chart.right}</text>}
    </svg>
  )
}

function Days({ parts, w = 220, h = 46 }: { parts: Extract<CardChart, { kind: 'days' }>['parts']; w?: number; h?: number }) {
  const max = Math.max(1, ...parts.map(p => p.value))
  const bw = Math.min(24, w / Math.max(parts.length, 1) - 4)
  const gap = parts.length > 1 ? (w - bw * parts.length) / (parts.length - 1) : 0
  const top = parts.reduce((k, p, i) => (p.value > parts[k].value ? i : k), 0)
  return (
    <svg className="card-svg card-days" style={{ '--w': `${w}px` } as CSSProperties} viewBox={`0 0 ${w} ${h + 18}`} role="img" aria-label={parts.map(p => `${p.label} ${p.value}`).join(', ')}>
      {parts.map((p, i) => {
        const bh = p.value ? Math.max(3, (p.value / max) * (h - 14)) : 0
        const x = i * (bw + gap)
        return (
          <g key={p.label} data-series="1">
            <title>{p.title}</title>
            <rect x={x} y={h - bh} width={bw} height={bh} rx={4} className="card-fill" />
            <rect x={x} y={0} width={bw} height={h + 16} className="card-hit" />
            {i === top || i === parts.length - 1 ? <text className="card-v" x={x + bw / 2} y={h - bh - 5} textAnchor="middle">{p.value}</text> : null}
            <text x={x + bw / 2} y={h + 14} textAnchor="middle">{p.label}</text>
          </g>
        )
      })}
      <line x1={0} x2={w} y1={h + 0.5} y2={h + 0.5} className="card-base" />
    </svg>
  )
}

function Ticks({ chart }: { chart: Extract<CardChart, { kind: 'ticks' }> }) {
  const w = 160
  return (
    <svg className="card-svg card-ticks" viewBox={`0 0 ${w} 32`} preserveAspectRatio="none" role="img" aria-label={`${chart.parts.length} in the last ${chart.spanMinutes} minutes`}>
      <line x1={0} x2={w} y1={18} y2={18} className="card-base" />
      {chart.parts.map((p, i) => (
        <g key={i} data-s="doing"><title>{p.title}</title><rect x={w - (Math.min(p.minutesAgo, chart.spanMinutes) / chart.spanMinutes) * w - 1.5} y={8} width={3} height={20} rx={1.5} className="card-fill" /></g>
      ))}
    </svg>
  )
}

function Steps({ parts }: { parts: Extract<CardChart, { kind: 'steps' }>['parts'] }) {
  // One 26px row (a small card's room under its number): each round a ring, its name and count beside it, at full scale
  // so the words stay readable (design review 12-06 B1: the old 58px-high drawing overflowed up over "R2 now").
  const step = 62
  const w = Math.max(parts.length, 1) * step
  const r = 9
  const L = 2 * Math.PI * r
  return (
    <svg className="card-svg card-steps" style={{ '--w': `${w}px` } as CSSProperties} viewBox={`0 0 ${w} 26`} role="img" aria-label={parts.map(p => `${p.label} ${p.sub}`).join(', ')}>
      {parts.map((p, i) => {
        const cx = 11 + i * step
        const ring = (
          <g data-s="done">
            <title>{p.title}</title>
            <circle cx={cx} cy={13} r={r} className={p.share == null ? 'card-ring-next' : 'card-ring-track'} />
            {p.share ? <circle cx={cx} cy={13} r={r} className="card-ring" strokeDasharray={`${Math.min(p.share, 1) * L} ${L}`} transform={`rotate(-90 ${cx} 13)`} /> : null}
            <text className="card-v" x={cx + 13} y={11}>{p.label}</text>
            <text x={cx + 13} y={23}>{p.sub}</text>
          </g>
        )
        return <g key={p.label}>{p.href ? <a href={p.href}>{ring}</a> : ring}</g>
      })}
    </svg>
  )
}

/** The legend under a bar: one entry per state, a staged bar's parts summed by state (the same under every order). */
function legendOf(parts: ChartPart[]): ChartPart[] {
  if (!parts.some(p => p.stage)) return parts
  const by = new Map<string, ChartPart>()
  for (const p of parts) { const x = by.get(p.label); by.set(p.label, x ? { ...x, value: x.value + p.value, title: `${p.label}: ${x.value + p.value}` } : { ...p, title: `${p.label}: ${p.value}` }) }
  return [...by.values()]
}

/** A group row that only says how many rows it folds. */
const MORE = /^\+\d+ more$/

/** What a card holds besides its number, whole: its charts, what stands out, and its table with every row open. */
export function CardMore({ c }: { c: CardSummary }) {
  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (id: string) => setShut(o => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const rows = (c.table?.rows ?? []).filter(r => !MORE.test(r.group?.text ?? ''))
  const open = new Set(rows.filter(r => r.group && !shut.has(r.id)).map(r => r.id))
  if (!c.chart && !c.second && !c.exceptions.length && !c.table) return null
  return (
    <div className="cards card-more">
      <div className="card" data-size="hero">
        {c.chart || c.second ? (
          <div className="card-more-charts">
            {c.chart ? <div>{c.chartName ? <span>{c.chartName}</span> : null}<Chart chart={c.chart} /></div> : null}
            {c.second ? <div><span>{c.second.name} · {c.second.aside}</span><Chart chart={c.second.chart} /></div> : null}
          </div>
        ) : null}
        <Exceptions c={c} />
        {c.table ? <Table t={{ ...c.table, rows }} opened={open} toggle={toggle} /> : null}
      </div>
    </div>
  )
}

export function Chart({ chart }: { chart: CardChart | null }) {
  if (!chart) return null
  switch (chart.kind) {
    case 'columns': return <Columns parts={chart.parts} />
    case 'segments': return (
      <div className="card-parts">
        <Segments parts={chart.parts} {...(chart.tall ? { tall: true } : {})} />
        <div className="card-parts-legend">{legendOf(chart.parts).map(p => <span key={p.label} data-s={p.key} title={p.title} {...(p.value === 0 ? { 'data-zero': '' } : {})}>{p.label} <b>{p.value}</b></span>)}</div>
      </div>
    )
    case 'cells': return <Cells chart={chart} />
    case 'dots': return <Dots chart={chart} />
    case 'days': return <Days parts={chart.parts} />
    case 'ticks': return <Ticks chart={chart} />
    case 'steps': return <Steps parts={chart.parts} />
    case 'span': return <Span chart={chart} />
    case 'graph': return <MergeGraph chart={chart} />
    case 'line': return <p className="card-line" data-s={chart.key} title={chart.title ?? chart.text}><i className="card-dot" aria-hidden="true" /><span>{chart.text}</span></p>
  }
}

function NotMeasured({ c }: { c: CardSummary }) {
  if (!c.notMeasured?.length) return null
  return <p className="card-nm-note" title={c.notMeasured.join('\n')}>not measured: {c.notMeasured.join(' · ')}</p>
}

/** Fields the reads do not carry yet: one dashed chip each, "not measured · <field>" (never a 0). */
export function Owed({ fields }: { fields?: string[] }) {
  if (!fields?.length) return null
  return <span className="card-owed-row">{fields.map(f => <span key={f} className="card-owed" title={`not measured: the reads do not carry ${f} yet`}>not measured · {f}</span>)}</span>
}

/** A timeline: the line from start to end, today as a tick, each mark a dot at its date (clamped to the ends, an
 *  until past the end sits on it). The two ends and today are labelled in CT dates. */
function Span({ chart }: { chart: Extract<CardChart, { kind: 'span' }> }) {
  const w = 240, x0 = 4, x1 = w - 4
  const a = Date.parse(chart.start), b = Date.parse(chart.end)
  const at = (t: number) => (b > a ? x0 + Math.min(1, Math.max(0, (t - a) / (b - a))) * (x1 - x0) : x0)
  const d = (t: number) => CT_DAY.format(t)
  const today = at(chart.now)
  return (
    <svg className="card-svg card-span" style={{ '--w': `${w}px` } as CSSProperties} viewBox={`0 0 ${w} 40`} role="img" aria-label={`from ${d(a)} to ${d(b)}, today ${d(chart.now)}, ${chart.marks.length} untils`}>
      <line x1={x0} x2={x1} y1={12} y2={12} className="card-base" />
      <line x1={today} x2={today} y1={4} y2={20} className="card-span-now" />
      {chart.marks.map((m, i) => (
        <g key={i} data-s={m.key}><title>{m.title}</title><circle cx={at(Date.parse(m.at))} cy={12} r={4} className="card-fill" /></g>
      ))}
      {/* A date under the line gives way to today when they would overlap (PROD 12-06: "today" over "Dec 5"). */}
      {today - x0 > 44 ? <text x={x0} y={34}>{d(a)}</text> : null}
      <text x={Math.min(Math.max(today, x0 + 15), x1 - 15)} y={34} textAnchor="middle" className="card-v">today</text>
      {x1 - today > 44 ? <text x={x1} y={34} textAnchor="end">{d(b)}</text> : null}
    </svg>
  )
}

/** The rows a table draws now: a row under a folded group is left out. */
const foldedOf = (t: NonNullable<CardSummary['table']>, opened: ReadonlySet<string>) => new Set(t.rows.filter(r => r.group?.fold && !opened.has(r.id)).map(r => r.id))
export const shownRows = (t: NonNullable<CardSummary['table']>, opened: ReadonlySet<string> = new Set()) => { const f = foldedOf(t, opened); return t.rows.filter(r => !r.under || !f.has(r.under)) }

function Table({ t, opened, toggle }: { t: NonNullable<CardSummary['table']>; opened: ReadonlySet<string>; toggle: (id: string) => void }) {
  const legend = t.legend ? (
    <>
      {t.legend.groups.map(g => (
        <p key={g.head} className="card-tlegend-g"><b>{g.head}</b>{g.words.map(w => <span key={w.word}><i>{w.word}</i> {w.means}</span>)}</p>
      ))}
      <p className="card-tlegend-note">{t.legend.note}</p>
    </>
  ) : null
  // A folding group shows its rows on a click; the rest of the table stays as it is.
  const folded = foldedOf(t, opened)
  return (
    <>
    <table className="card-table" data-cols={t.columns.length} data-layout={t.layout}>
      <thead><tr>{t.columns.map((h, i) => <th key={`${i}-${h}`} scope="col">{h}</th>)}</tr></thead>
      <tbody>
        {shownRows(t, opened).map(r => r.group ? (
          <tr key={r.id} className="card-table-g">
            <th colSpan={t.columns.length} scope="rowgroup" title={r.group.title}>
              {r.group.mark ? <i className="card-dot" data-s={r.group.mark} aria-hidden="true" /> : null}
              {r.group.fold ? (
                <button type="button" className="card-table-gt" aria-expanded={!folded.has(r.id)} onClick={() => toggle(r.id)}>{folded.has(r.id) ? '▸' : '▾'} {r.group.text}</button>
              ) : <span className="card-table-gt">{r.group.text}</span>}
              {r.group.aside ? <em>{r.group.aside}</em> : null}
              {r.group.href ? <a href={r.group.href}>{r.group.link ?? 'open ›'}</a> : null}
            </th>
          </tr>
        ) : (
          <tr key={r.id} data-under={r.under}>
            {r.cells.map((x, i) => {
              const whole = x.box ? <span className="card-box" role="img" aria-label={x.title ?? 'open'} /> : x.chip && x.text.startsWith(x.chip.word) ? <><span className={`card-chip ${CHIP_CLASS[x.chip.role]}`}>{x.chip.word}</span><span className="text-muted-foreground">{x.text.slice(x.chip.word.length)}</span></> : x.owed ? <>{x.text} <span className="card-owed">not measured</span></> : <>{x.mark && !x.hatch && !x.tick ? <i className="card-dot" data-s={x.mark} aria-hidden="true" /> : null}{x.text}</>
              // A row under a folding group says at most two lines; the cell's title keeps the whole (I42 #6).
              const inner = r.under && x.wrap ? <span className="card-clamp">{whole}</span> : whole
              return (
                <td key={i} title={x.title} data-s={x.hatch ? undefined : x.mark} data-tick={x.tick ? '' : undefined} data-box={x.box ? '' : undefined} data-hatch={x.hatch ? x.mark ?? '' : undefined} data-muted={x.muted ? '' : undefined} data-wrap={x.wrap ? '' : undefined}>
                  {x.href ? <a href={x.href}>{inner}</a> : inner}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
    {legend && t.legend!.fold ? <>
      <p className="card-tlegend-note card-tlegend-fold">{t.legend!.note}</p>
      <details className="card-tlegend-s" data-fold=""><summary>{t.legend!.groups.map(g => g.head).join(' · ')}: what the words mean</summary>{t.legend!.groups.map(g => (
        <p key={g.head} className="card-tlegend-g"><b>{g.head}</b>{g.words.map(w => <span key={w.word}><i>{w.word}</i> {w.means}</span>)}</p>
      ))}</details>
    </> : legend ? <>
      <div className="card-tlegend">{legend}</div>
      <details className="card-tlegend-s"><summary>{t.legend!.groups.map(g => g.head).join(' · ')}: what the words mean</summary>{legend}</details>
    </> : null}
    </>
  )
}

/** tools: the card's own controls (Delivered's round and order pills), drawn under its head; the page passes them. */
function Hero({ c, tools }: { c: CardSummary; tools?: ReactNode }) {
  // A hero with no second chart takes one row: its bar, legend and exceptions sit beside the number, so no half of the
  // card stands empty (design review 12-06, the station's conclusion card). With a second chart or a table it keeps two
  // rows; a table that with the side lines does not fit two rows takes a third, so no row of it is cut (pm-view v6:
  // Closes when, a row per standard; PROD 12-06 00:00 CT: three standards and four side lines cut the totals line).
  const flat = !c.second && !c.table
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (id: string) => setOpened(o => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })
  // The card keeps its family's cells (the frame's grid): what does not fit is cut and marked (useOver), and the
  // whole is the widget alone.
  const ref = useRef<HTMLElement>(null)
  useOver(ref)
  const body = (
    <>
      <Chart chart={c.chart} />
      {c.legend ? (
        <div className="card-legend" {...(c.legendTone ? { 'data-tone': '' } : {})}>
          {c.legend.map(p => <a key={p.label} href={p.href} data-s={p.key} title={p.title} {...(p.value ? {} : { 'data-zero': '' })}><i className="card-dot" aria-hidden="true" />{p.label} <b>{p.shown ?? p.value}</b></a>)}
        </div>
      ) : null}
    </>
  )
  const openable = useOpenable(c.id)
  return (
    <article ref={ref} className="card" data-size="hero" data-card={c.id} {...openable} data-fit={c.fit ? '' : undefined} data-flat={flat ? '' : undefined} data-table={c.table ? '' : undefined} data-keyfirst={c.keyFirst ? '' : undefined}>
      <Head c={c} />
      {tools ? <div className="card-tools" data-testid="card-tools">{tools}</div> : null}
      <div className="card-hero-top">
        <Big c={c} />
        <div className="card-hero-side">
          {c.side?.map(s => <SideLine key={sideText(s)} s={s} />)}
          {c.filters?.length ? <nav className="card-filters" aria-label="Filters">{c.filters.map(f => <a key={f.label} href={f.href} {...(f.on ? { 'aria-current': 'true' as const } : {})}>{f.label}</a>)}</nav> : null}
          {c.beside ? <Chart chart={c.beside} /> : null}
          <Owed fields={c.owed} />
          {flat ? body : c.keyFirst ? body : null}
        </div>
      </div>
      {c.table ? <Table t={c.table} opened={opened} toggle={toggle} /> : null}
      {c.lines?.length ? <div className="card-lines">{c.lines.map(l => <span key={l}>{l}</span>)}</div> : null}
      <LineNote n={c.lineNote} />
      {flat || c.keyFirst ? null : body}
      {c.second ? (
        <div className="card-second">
          <div className="card-h"><span className="card-nm">{c.second.name}</span><span className="card-scope">{c.second.aside}</span></div>
          <Chart chart={c.second.chart} />
        </div>
      ) : null}
      {/* A flat hero's exceptions run the card's width under its number and side, not only beside the number, so its
          lower half is not left empty (frame review of the fixture shots, Rounds at 1280). */}
      <Exceptions c={c} /><NotMeasured c={c} />
      {c.foot?.length ? <div className="card-foot">{c.foot.map(f => <span key={f}>{f}</span>)}<a href={c.href}>open the full form ›</a></div> : null}
    </article>
  )
}

function List({ c }: { c: CardSummary }) {
  const openable = useOpenable(c.id)
  const ref = useRef<HTMLElement>(null)
  useOver(ref)
  return (
    <article ref={ref} className="card" data-size="list" data-card={c.id} {...openable} data-fit={c.fit ? '' : undefined}>
      <Head c={c} />
      <div className="card-list-top">
        <div><Big c={c} /><p className="card-say">{c.say}</p></div>
        <Chart chart={c.chart} />
      </div>
      <div className="card-groups">
        {c.groups?.map((g, i, all) => (
          <Fragment key={`${g.section ?? ''}-${g.id ?? g.key}`}>
          {g.section && g.section !== all[i - 1]?.section ? (
            <p className="card-group-section">{g.section}{g.sectionNote ? <> <span className="card-scope">{g.sectionNote.text}</span></> : null}{g.sectionNote?.owed ? <> <span className="card-owed">not measured · {g.sectionNote.owed}</span></> : null}</p>
          ) : null}
          <div className="card-group" data-s={g.mixed ? undefined : g.key}>
            <a className="card-group-h" href={g.href} title={g.title ?? g.label}>{g.mixed ? null : <i className="card-dot" aria-hidden="true" />}<span className="card-group-l">{g.label}</span> <b>{g.count}</b></a>
            <span className="card-chips">
              {g.chips.map(ch => (
                <a key={`${ch.id}-${ch.title}`} className="card-chip" data-other={ch.other ? '' : undefined} data-s={ch.key} href={ch.href ?? g.href} title={ch.title}><b>{ch.id}</b>{ch.text}{ch.aside ? <em>{ch.aside}</em> : null}</a>
              ))}
            </span>
          </div>
          </Fragment>
        ))}
      </div>
      <Owed fields={c.owed} />
      <NotMeasured c={c} />
    </article>
  )
}

function Medium({ c }: { c: CardSummary }) {
  // A wide card's exceptions are its body: they sit beside the number, where a chart would (pm-view v6: Push today,
  // Verifying).
  const beside = c.wide && !c.chart
  const openable = useOpenable(c.id)
  const ref = useRef<HTMLElement>(null)
  useOver(ref)
  return (
    <article ref={ref} className="card" data-size="m" data-card={c.id} {...openable} data-fit={c.fit ? '' : undefined} data-source={c.source} data-wide={c.wide ? '' : undefined} data-nochart={!beside && !c.chart ? '' : undefined}>
      <Head c={c} />
      <div className="card-m-body">
        <div className="card-m-num"><Big c={c} /><p className="card-say" title={c.say}>{c.say}</p>{c.side?.length ? <div className="card-m-side">{c.side.map(x => <SideLine key={sideText(x)} s={x} />)}</div> : null}<Owed fields={c.owed} /></div>
        <div className="card-m-chart">{beside ? <Exceptions c={c} /> : <Chart chart={c.chart} />}</div>
      </div>
      {beside ? null : <Exceptions c={c} />}
      <LineNote n={c.lineNote} />
      <NotMeasured c={c} />
    </article>
  )
}

function Small({ c }: { c: CardSummary }) {
  const openable = useOpenable(c.id)
  const ref = useRef<HTMLElement>(null)
  useOver(ref)
  return (
    <article ref={ref} className="card" data-size="s" data-card={c.id} {...openable} data-fit={c.fit ? '' : undefined} data-source={c.source}>
      {/* Scope and time sit in the head only, the same on every card (widget standard, frame rule 5). */}
      <Head c={c} />
      <Big c={c} />
      <div className="card-s-chart"><Chart chart={c.chart} /></div>
      <p className="card-say" title={c.say}>{c.say}</p>
      <NotMeasured c={c} />
    </article>
  )
}

function AllClear({ cards, lead }: { cards: CardSummary[]; lead: CardSummary['notClear'] }) {
  if (!cards.length) return null
  const ok = cards.filter(c => c.state !== 'unmeasured')
  const none = cards.filter(c => c.state === 'unmeasured')
  return (
    <div className="card-clear" data-card="cards-all-clear">
      {/* A page with something left says that first, never All clear (task m_01M96ZKZWB); the zeros stay as they are. */}
      {ok.length && lead ? <a className="card-clear-lead" data-not-clear="" href={lead.href} title={lead.title}>{lead.text}</a> : ok.length ? <span className="card-clear-lead">All clear</span> : null}
      {ok.map(c => <a key={c.id} href={c.href} data-card={c.id}><span className="card-ok" aria-hidden="true">✓</span><b>{c.name} {c.main.value}</b> · {c.say}</a>)}
      {none.length ? <span className="card-clear-lead">Not measured</span> : null}
      {none.map(c => <a key={c.id} href={c.href} data-card={c.id} data-unmeasured=""><span className="card-nm" aria-hidden="true">–</span><b>{c.name}</b> · {c.say}</a>)}
    </div>
  )
}

/** A card whose reads did not come back, in any family: the frame draws it, not the block (widget standard, the
 *  not-read state): a dashed grey mark and the reason in one line, no big number, so a signed-out page is not a wall
 *  of "unknown" (ui-design review of the frame, m_01M99N40TF). */
function NotRead({ c }: { c: CardSummary }) {
  const openable = useOpenable(c.id)
  const reasons = [c.say, ...(c.notMeasured ?? [])].filter(Boolean)
  return (
    <article className="card" data-size={sizeOf(c) === 'clear' ? 's' : sizeOf(c)} data-card={c.id} data-notread="" {...openable}>
      <Head c={c} />
      <a className="card-notread" href={c.href} title={reasons.join('\n')}>
        <i className="card-notread-mark" aria-hidden="true" />
        <span>{reasons[0] ?? 'not read'}</span>
      </a>
      {notJudged(c) ? <p className="card-gauge-line">{BLOCK_GOAL.get(c.id)}</p> : null}
    </article>
  )
}

/** A card whose reads are still out (BRIEF-SPEC 5j): its name, a placeholder, and what it waits for once it is slow. */
function Reading({ c }: { c: CardSummary }) {
  return (
    <article className="card" data-size={sizeOf(c)} data-card={c.id} data-reading="">
      <div className="card-h"><span className="card-nm">{c.name}</span></div>
      <StillReading what={c.reading ?? []} />
    </article>
  )
}

/** One card in its view: the hero, the list, the medium or the small one; not read, the frame's own face. */
function cardOf(c: CardSummary, tools?: ReactNode) {
  if (c.reading) return <Reading c={c} />
  if (c.state === 'unmeasured') return <NotRead c={c} />
  const size = sizeOf(c)
  if (size === 'hero') return <Hero c={c} tools={tools} />
  if (size === 'list') return <List c={c} />
  if (size === 'm') return <Medium c={c} />
  return <Small c={c} />
}

/** The frame's column count at this width (cardLayout.BREAKPOINTS), again whenever the width crosses a breakpoint. */
function useColumns(): Columns {
  const at = () => (typeof window === 'undefined' ? 6 : columnsAt(window.innerWidth))
  const [n, setN] = useState<Columns>(at)
  useEffect(() => {
    const on = () => setN(at())
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return n
}

/** A card's corner: the size the user picks for it, one click (Owner 12-08: a menu took two). S to XL side by side; the
 *  size it is drawn in is lit. Not picked yet, the default (the registry's family) is lit with a dotted ring; clicking
 *  the lit pick again goes back to the default. */
export function SizePick({ id, name, fallback, sizes }: { id: string; name: string; fallback: Family | 'clear'; sizes: CardSizes }) {
  const chosen = sizes.chosen(id)
  const drawn = chosen ?? (fallback === 'clear' ? null : fallback)
  return (
    <div className="card-size" role="group" aria-label={`Size of ${name}`} title={sizes.note ?? 'Size of this widget, kept for you on this page; click the lit one again for the default'} {...(sizes.note ? { 'data-note': '' } : {})} data-testid={`card-size-${id}`}>
      {FAMILIES.map(f => (
        <button key={f} type="button" aria-pressed={drawn === f} {...(drawn === f && !chosen ? { 'data-auto': '' } : {})}
          onClick={() => sizes.choose(id, chosen === f ? 'default' : f)} title={chosen === f ? `${f}, picked: click for the default (${fallback})` : drawn === f ? `${f}, the default` : f}>{f}</button>
      ))}
    </div>
  )
}

const FAMILIES: readonly Family[] = ['S', 'M', 'L', 'XL']

/** The cards in their order, each in its family's cells (cardLayout.layout); the zeros fold into one All-clear row
 *  under the grid. tools: controls a card owns, by card id (a hero draws them under its head). one: one card picked
 *  alone, drawn XL. opening: cards that open in place (open=): each open card's detail is XL, under its card's band. */
export function CardGrid({ cards, tools, one, opening, keep, sizes, arrange, arrangement }: { cards: CardSummary[]; tools?: Record<string, ReactNode>; /** One card picked alone: it takes the whole row. */ one?: boolean; opening?: CardOpening | null; /** Every card keeps its cell (a page with the summary strip: a tile always has its card below). */ keep?: boolean; /** The user's sizes (BRIEF-SPEC 5d): a band picked for a card wins over its family, and each card's corner changes it. */ sizes?: CardSizes; /** Set while the summary is edited (BRIEF-SPEC 5h): its cards are dragged to move them. */ arrange?: CardArrange; /** The user's arrangement when it has groups (BRIEF-SPEC 5i): each group one place, its cards inside. */ arrangement?: Arrangement }) {
  const n = useColumns()
  const grid = useRef<HTMLDivElement>(null)
  const { drop, start } = useArrange(arrange, grid)
  // Kept, a card that would fold draws in its own family's cells: a zero or not-read small card stays small.
  const famOf = (c: CardSummary): Family | 'clear' => { const f = familyOf(c); return f === 'clear' && keep ? c.family ?? (c.size === 'm' ? 'M' : 'S') : f }
  const groups = arrangement && !one ? arrangement.groups : {}
  const inGroup = new Map<string, string>()
  for (const [g, d] of Object.entries(groups)) for (const b of d.blocks) inGroup.set(b, g)
  // A card in a group stays in it even when it has nothing to say: the group is where the user put it.
  const clear = cards.filter(c => famOf(c) === 'clear' && !inGroup.has(c.id))
  const drawn = cards.filter(c => famOf(c) !== 'clear' || inGroup.has(c.id))
  const byId = new Map(drawn.map(c => [c.id, c]))
  const open = (opening?.open ?? []).filter(id => byId.has(id))
  const familyFor = (c: CardSummary): Family => { const f = sizes?.chosen(c.id) ?? famOf(c); return f === 'clear' ? 'S' : f }
  const itemOf = (c: CardSummary): LayoutItem => ({ id: c.id, family: one && drawn.length === 1 ? 'XL' : familyFor(c), short: c.state === 'unmeasured' })
  // A group's inside is a grid of its own with the page's cells: at six columns an L group is three wide, an XL six; at
  // four and two the group is as wide as the page, so its inside has the page's columns. A card keeps its own size there.
  const insideCols = (size: Family): Columns => (n === 6 ? (size === 'XL' ? 6 : 3) : n)
  const inside = (g: string, cols: Columns) => layout(groups[g]!.blocks.filter(b => byId.has(b)).map(b => itemOf(byId.get(b)!)), cols).sort((a, b) => a.row - b.row || a.x - b.x)
  const rowsIn = (ps: readonly Place[]) => Math.max(0, ...ps.map(p => p.row + p.rows))
  // The page's places: each group where the arrangement puts it, each card not in a group where it falls.
  const top: LayoutItem[] = []
  const done = new Set<string>()
  for (const id of arrangement && !one ? arrangement.order : []) {
    if (id in groups) { const g = groups[id]!; top.push({ id, family: g.size, rows: Math.max(1, rowsIn(inside(id, insideCols(g.size)))), keep: true }); done.add(id) }
    else if (byId.has(id) && !inGroup.has(id)) { top.push(itemOf(byId.get(id)!)); done.add(id) }
  }
  for (const c of drawn) if (!done.has(c.id) && !inGroup.has(c.id)) top.push(itemOf(c))
  // In reading order: by row, then from the left, so a detail follows the cards of its band; a card opened in a group
  // opens under the group's band.
  const places = layout(top, n, open.map(id => [inGroup.get(id) ?? id, `detail:${id}`] as const)).sort((a, b) => a.row - b.row || a.x - b.x)
  // At two columns a card is as tall as its content, up to its family's height (widget standard 0.122.0, rule 1): each
  // start row becomes one auto row and the family's height is the card's cap (--cap, in rows).
  const atOf = (ps: readonly Place[], cols: Columns) => {
    const rank = new Map([...new Set(ps.map(p => p.row))].map((r, i) => [r, i]))
    return (p: Place): CSSProperties => (cols === 2
      ? { gridColumn: `${p.x + 1} / span ${p.span}`, gridRow: `${rank.get(p.row)! + 1}`, '--cap': p.rows } as CSSProperties
      : { gridColumn: `${p.x + 1} / span ${p.span}`, gridRow: `${p.row + 1} / span ${p.rows}` })
  }
  const dropOn = (id: string) => (drop && 'to' in drop && drop.to === id ? { 'data-drop': drop.after ? 'after' : 'before', 'data-axis': drop.axis } : {})
  const movable = (id: string) => (arrange && arrange.movable(id) ? { 'data-movable': '', onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => start(e, id) } : {})
  const cell = (p: Place, at: (p: Place) => CSSProperties) => (
    <div key={p.id} className="cards-cell" data-family={p.family} style={at(p)} {...(p.detail ? { 'data-detail-cell': '' } : { 'data-id': p.id })}
      {...(p.detail ? {} : movable(p.id))} {...dropOn(p.id)}>
      {p.detail ? opening?.detail(p.id.slice('detail:'.length)) : cardOf(byId.get(p.id)!, tools?.[p.id])}
      {sizes && !p.detail && !one ? <SizePick id={p.id} name={byId.get(p.id)!.name} fallback={familyOf(byId.get(p.id)!)} sizes={sizes} /> : null}
      {arrange && !p.detail && arrange.movable(p.id) ? <button type="button" className="card-remove" aria-label={`Take ${byId.get(p.id)!.name} off this summary`} title="Take it off this summary" onClick={() => arrange.remove(p.id)}>×</button> : null}
    </div>
  )
  const groupCell = (p: Place, at: (p: Place) => CSSProperties) => {
    const g = groups[p.id]!
    const cols = insideCols(g.size)
    const ps = inside(p.id, cols)
    return (
      <div key={p.id} className="cards-cell cards-group" data-group="" data-family={p.family} data-id={p.id} style={at(p)} {...movable(p.id)} {...dropOn(p.id)}
        {...(drop && 'into' in drop && drop.into === p.id ? { 'data-into': '' } : {})}>
        <section className="cards-group-box" aria-label={g.title || 'Group'}>
          <header className="cards-group-h">
            {arrange
              ? <input className="cards-group-title" defaultValue={g.title ?? ''} placeholder="Group" maxLength={60} aria-label="Name of this group"
                  onBlur={e => { if (e.target.value.trim() !== (g.title ?? '')) arrange.setGroup(p.id, { title: e.target.value.trim() }) }}
                  onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
              : <span className="cards-group-name">{g.title || 'Group'}</span>}
            {arrange ? (
              <span className="cards-group-tools">
                <span className="card-size" role="group" aria-label="Size of this group">
                  {(['L', 'XL'] as const).map(z => <button key={z} type="button" aria-pressed={g.size === z} onClick={() => arrange.setGroup(p.id, { size: z })}>{z}</button>)}
                </span>
                <button type="button" className="cards-group-off" onClick={() => arrange.remove(p.id)} title="Ungroup: its widgets stay where it stood">Ungroup</button>
              </span>
            ) : null}
          </header>
          <div className="cards cards-inner" data-cols={cols}>
            {ps.map(q => cell(q, atOf(ps, cols)))}
            {!ps.length ? <p className="cards-group-empty">{arrange ? 'Drag widgets here' : 'No widget in this group yet'}</p> : null}
          </div>
        </section>
      </div>
    )
  }
  const at = atOf(places, n)
  return (
    <Opening.Provider value={opening ?? null}>
      <div ref={grid} className="cards" data-testid="cards" data-cols={n} {...(arrange ? { 'data-editing': '' } : {})} {...(one ? { 'data-one': '' } : {})} {...(open.length ? { 'data-has-open': '' } : {})}>
        {places.map(p => (!p.detail && p.id in groups ? groupCell(p, at) : cell(p, at)))}
      </div>
      <AllClear cards={clear} lead={cards.find(c => c.notClear)?.notClear} />
    </Opening.Provider>
  )
}
