import type { ReactNode } from 'react'
import { type CSSProperties, Fragment, useLayoutEffect, useRef, useState } from 'react'
import { type CardChart, type CardSummary, type ChartPart, sizeOf } from './cardTypes'
import { clearSpan, fillRow, sevenRow } from './cardLayout'
import { UI_BLOCKS } from '../blockRegistry'
import { agoText, everyMs, leftText, useNow } from '../ticker'
import './cards.css'
import { MergeGraph } from './MergeGraph'

/*
 * The card faces every block's summary form uses (plan-page-story step 3, card standard 1-7): one 6-column grid, four
 * sizes (hero 3×2, list 3×2, medium 2×1, small 1×1) and the All clear row; the same places on every card (name and
 * scope top left, time top right with › to the full form, the number under the name, the chart right or under, the
 * exceptions at the foot); colour only for state and only in marks, every mark with its word and a hover text. The
 * cards draw what the block worked out; they count nothing themselves.
 */

const AT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })
const timeOf = (at: string | null) => (at ? AT.format(new Date(at)) : '–')

function Head({ c, small }: { c: CardSummary; small?: boolean }) {
  return (
    <div className="card-h">
      <span className="card-nm">{c.name}</span>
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

function Big({ c }: { c: CardSummary }) {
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
          <a href={e.href} title={`${e.text}${e.aside ? ` · ${e.aside}` : ''}`}>{e.text}</a>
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
        const bar = (
          <g data-s={p.key}>
            <title>{p.title}</title>
            <rect x={x} y={h - bh} width={bw} height={bh} rx={4} className="card-fill" />
            <rect x={x - 3} y={0} width={bw + 6} height={h + 22} className="card-hit" />
            <text className="card-v" x={x + bw / 2} y={h - bh - 5} textAnchor="middle">{p.value}</text>
            {/* A word longer than its column's room is cut, whole on hover: long rule names ran into each other. */}
            <text x={x + bw / 2} y={h + 14} textAnchor="middle">{p.label.length > 9 ? `${p.label.slice(0, 8)}…` : p.label}</text>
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
          <g key={p.label} data-s="doing">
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
  const d = (t: number) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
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
  const tall = (c.table?.rows.length ?? 0) > 3 || (c.table?.rows.length ?? 0) + (c.side?.length ?? 0) + (c.lines?.length ?? 0) > 8
  // A table takes as many grid rows as its drawn rows need, so none is cut (PROD 12-06 02:34 CT, 10-cockpit R3: twelve
  // rows and the legend ran 662 px into a 488 px card). Head, number and side about 200 px, a row 24, a grid row 166;
  // a wrapped cell 20 more per 30 characters past its first line (PROD 12-06 14:22 and 14:58 CT, R2: wrapped rows ran
  // 19 and 72 px past the card);
  // a bar under it 44, its legend 46, a second bar 60 (PROD 12-06 13:55 CT, Whole line: goal table and both bars ran 90 px
  // past a two-row card).
  // A board card (keyFirst: grouped rows, three a group, the key beside the number) starts at two rows and takes more
  // only as it overflows: the estimate below counts group headings and CJK titles as full rows and left Push today
  // half empty (local 12-06, two rows in a three-row card).
  const span = c.table && c.keyFirst ? 2 : c.table ? Math.max(tall ? 3 : 2, Math.ceil((200 + 24 * (shownRows(c.table, opened).length + 1) + 20 * shownRows(c.table, opened).reduce((n, r) => n + Math.min(r.under ? 1 : Infinity, Math.max(0, ...r.cells.filter(x => x.wrap).map(x => Math.ceil(x.text.length / 30) - 1))), 0) + (c.table.legend ? (c.table.legend.fold ? 50 : 24 + 18 * c.table.legend.groups.length * 2) : 0) + 18 * (c.lines?.length ?? 0) + (c.foot?.length ? 26 : 0) + (c.filters?.length ? 30 : 0) + (c.chart?.kind === 'segments' ? 44 : 0) + (c.legend?.length ? 46 : 0) + (c.second ? 60 : 0)) / 166)) : 0
  // What the estimate misses (wrapped CJK text runs three lines a row: PROD 12-06 14:58 CT, the audit's Verified ran
  // 88 px past four rows) is measured once drawn: while the card overflows, it takes another grid row. Only where the
  // grid gives a table hero its rows (min-width 1101 px), and at most eight more.
  const ref = useRef<HTMLElement>(null)
  const [more, setMore] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !c.table || more >= 8 || typeof window.matchMedia !== 'function' || !window.matchMedia('(min-width: 1101px)').matches) return
    const over = el.scrollHeight - el.clientHeight
    if (over > 2) setMore(m => Math.min(8, m + Math.ceil(over / 166)))
  }, [c, opened, more])
  const rowsNow = span + more
  const body = (
    <>
      <Chart chart={c.chart} />
      {c.legend ? (
        <div className="card-legend">
          {c.legend.map(p => <a key={p.label} href={p.href} data-s={p.key} title={p.title} {...(p.value ? {} : { 'data-zero': '' })}><i className="card-dot" aria-hidden="true" />{p.label} <b>{p.shown ?? p.value}</b></a>)}
        </div>
      ) : null}
    </>
  )
  return (
    <article ref={ref} className="card" data-size="hero" data-card={c.id} data-fit={c.fit ? '' : undefined} data-flat={flat ? '' : undefined} data-tall={rowsNow > 2 || (tall && !c.keyFirst) ? '' : undefined} data-table={c.table ? '' : undefined} {...(rowsNow > 3 || (c.keyFirst && rowsNow > 2) ? { 'data-rows': '', style: { '--hero-rows': `span ${rowsNow}` } as CSSProperties } : {})}>
      <Head c={c} />
      {tools ? <div className="card-tools" data-testid="card-tools">{tools}</div> : null}
      <div className="card-hero-top">
        <Big c={c} />
        <div className="card-hero-side">
          {c.side?.map(s => <span key={s}>{s}</span>)}
          {c.filters?.length ? <nav className="card-filters" aria-label="Filters">{c.filters.map(f => <a key={f.label} href={f.href} {...(f.on ? { 'aria-current': 'true' as const } : {})}>{f.label}</a>)}</nav> : null}
          {c.beside ? <Chart chart={c.beside} /> : null}
          <Owed fields={c.owed} />
          {flat ? <>{body}<Exceptions c={c} /><NotMeasured c={c} /></> : c.keyFirst ? body : null}
        </div>
      </div>
      {c.table ? <Table t={c.table} opened={opened} toggle={toggle} /> : null}
      {c.lines?.length ? <div className="card-lines">{c.lines.map(l => <span key={l}>{l}</span>)}</div> : null}
      {flat || c.keyFirst ? null : body}
      {c.second ? (
        <div className="card-second">
          <div className="card-h"><span className="card-nm">{c.second.name}</span><span className="card-scope">{c.second.aside}</span></div>
          <Chart chart={c.second.chart} />
        </div>
      ) : null}
      {flat ? null : <><Exceptions c={c} /><NotMeasured c={c} /></>}
      {c.foot?.length ? <div className="card-foot">{c.foot.map(f => <span key={f}>{f}</span>)}<a href={c.href}>open the full form ›</a></div> : null}
    </article>
  )
}

function List({ c }: { c: CardSummary }) {
  return (
    <article className="card" data-size="list" data-card={c.id} data-fit={c.fit ? '' : undefined}>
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
  return (
    <article className="card" data-size="m" data-card={c.id} data-fit={c.fit ? '' : undefined} data-source={c.source} data-wide={c.wide ? '' : undefined}>
      <Head c={c} />
      <div className="card-m-body">
        <div className="card-m-num"><Big c={c} /><p className="card-say">{c.say}</p>{c.side?.length ? <div className="card-m-side">{c.side.map(x => <span key={x}>{x}</span>)}</div> : null}<Owed fields={c.owed} /></div>
        <div className="card-m-chart">{beside ? <Exceptions c={c} /> : <Chart chart={c.chart} />}</div>
      </div>
      {beside ? null : <Exceptions c={c} />}
      <NotMeasured c={c} />
    </article>
  )
}

function Small({ c }: { c: CardSummary }) {
  return (
    <article className="card" data-size="s" data-card={c.id} data-fit={c.fit ? '' : undefined} data-source={c.source}>
      <Head c={c} small />
      <Big c={c} />
      <div className="card-s-chart"><Chart chart={c.chart} /></div>
      <p className="card-say" title={c.say}>{c.say}</p>
      <NotMeasured c={c} />
      <div className="card-h card-s-foot"><span className="card-scope">{c.scope}</span><CardTime c={c} /></div>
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

function cardOf(c: CardSummary, size: ReturnType<typeof sizeOf>, seven: Set<string>, sevenCards: CardSummary[], fill: CardSummary[], tools?: ReactNode) {
  if (seven.has(c.id)) return c.id === sevenCards[0].id ? <div key="row7" className="cards-row7" data-testid="cards-row7">{sevenCards.map(s => <Small key={s.id} c={s} />)}</div> : null
  // The last row's medium and small cards split it (fillRow), each as drawn on its own.
  if (fill.some(f => f.id === c.id)) return c.id === fill[0]!.id ? <div key="fill" className="cards-fill" data-testid="cards-fill" style={{ '--fill': fill.length } as CSSProperties}>{fill.map(f => (sizeOf(f) === 'm' ? <Medium key={f.id} c={f} /> : <Small key={f.id} c={f} />))}</div> : null
  if (size === 'hero') return <Hero key={c.id} c={c} tools={tools} />
  if (size === 'list') return <List key={c.id} c={c} />
  if (size === 'm') return <Medium key={c.id} c={c} />
  return <Small key={c.id} c={c} />
}

/** The cards in their order, sized by what each has to say; the zeros fold into one All clear row at the foot. */
/** tools: controls a card owns, by card id (a hero draws them under its head). */
export function CardGrid({ cards, tools, one }: { cards: CardSummary[]; tools?: Record<string, ReactNode>; /** One card picked alone: it takes the whole row. */ one?: boolean }) {
  const clear = cards.filter(c => sizeOf(c) === 'clear')
  const seven = new Set(sevenRow(cards))
  const sevenCards = cards.filter(c => seven.has(c.id))
  const fillIds = new Set(fillRow(cards))
  const fill = cards.filter(c => fillIds.has(c.id))
  return (
    <div className="cards" data-testid="cards" {...(one ? { 'data-one': '' } : {})} style={{ '--clear-span': clearSpan(cards) } as CSSProperties}>
      {cards.map(c => {
        const size = sizeOf(c)
        if (size === 'clear') return null
        return cardOf(c, size, seven, sevenCards, fill, tools?.[c.id])
      })}
      <AllClear cards={clear} lead={cards.find(c => c.notClear)?.notClear} />
    </div>
  )
}
