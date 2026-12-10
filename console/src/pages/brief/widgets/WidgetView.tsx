import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { UI_BLOCKS } from '../blockRegistry'
import { BlockView } from '../BriefPage'
import { type BriefSources, buildBlocks } from '../briefModel'
import { parseBriefHash } from '../briefSpec'
import { briefPlan } from '../briefText'
import { scopeAddress } from '../scope'
import { useBriefSources } from '../useBriefSources'
import { blocksOf } from '../scopeWidgets'
import { type Bar, type Draw, type Heard, type Vital, type Widget, nameOf, pct, span } from './widget'
import './widget.css'
import './mapFace.css'

/*
 * A widget, drawn. This is the only place one is. The frame gives it a place, which is a width, that it measures for
 * itself, and how much it may say (Says); it is never told which page, which of the three ways or how wide a window it
 * stands in, and at one width and one of the three it is the same on each. Its shape has one drawing (DRAWINGS); what
 * more there is opens in place (Show all). Colour only says good or bad.
 */

/** How much a widget may say at its place. glance: its name, its number and its sentence; card: its drawing too; whole:
 *  every row it has. */
export type Says = 'glance' | 'card' | 'whole'

type As = Draw['as']
type Of<K extends As> = Extract<Draw, { as: K }>

const DAY = 86_400_000
const short = (t: number) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
/** Where a row leads: the page of the domain it belongs to. */
const home = (w: Widget, domain: string | null): string | undefined => (domain ? scopeAddress({ kind: w.kind, dom: domain }) : undefined)

/** The room the drawing has, in pixels, so a chart is drawn at its true size and its words never shrink. */
function useRoom(drawn: boolean) {
  const box = useRef<HTMLDivElement>(null), [room, setRoom] = useState(900)
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const on = new ResizeObserver(([e]) => { const n = Math.round(e!.contentRect.width); if (n > 0) setRoom(Math.max(200, n)) })
    on.observe(el)
    return () => on.disconnect()
  }, [drawn])
  return { box, room }
}

/* ---------- Now ---------- */
const SHOWN = 5
function Track({ w, d }: { w: Widget; d: Of<'track'> }) {
  const n = Math.max(1, d.stations.length), RANK = { stopped: 0, moving: 1, waiting: 2 }
  // A chip starts at its station and stops at the edge; at the last one, which is a station wide, it ends there instead.
  const place = (s: number) => (s >= n - 1 && s > 0 ? { right: 0 } : { left: `${(s / n) * 100}%`, maxWidth: `${(1 - s / n) * 100}%` })
  const runs = [...d.runs].sort((a, b) => RANK[a.state] - RANK[b.state] || (b.seconds ?? 0) - (a.seconds ?? 0))
  if (!runs.length) return null
  return (
    <>
      <div className="wd-stops" style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }}>{d.stations.map(s => <span key={s}>{s}</span>)}</div>
      {runs.slice(0, SHOWN).map((r, i) => <a key={`${r.id}${i}`} className="wd-run" href={home(w, w.domain)} title={r.title ?? r.text}><span className="wd-chip" data-state={r.state} style={place(r.station)}><b>{r.text}</b>{r.seconds == null ? null : <u>{span(r.seconds)}</u>}</span></a>)}
      {runs.length > SHOWN ? <p className="wd-more">{runs.length - SHOWN} more behind these</p> : null}
    </>
  )
}
function Pulse({ w, d, room: W }: { w: Widget; d: Of<'pulse'>; room: number }) {
  const all = [...d.heard].sort((a, b) => b.minutes - a.minutes)
  const STEP = 26, x = (m: number) => W - 14 - (Math.log(Math.min(m, 1440) + 1) / Math.log(1441)) * (W - (W > 600 ? 130 : 44))
  // Each name takes the first row it fits in; a row is added when none has room.
  const ends: number[] = []
  const dots = all.map((h: Heard) => {
    const px = x(h.minutes), wide = h.name.length * 7.8 + 28, right = px - wide < 0
    let k = ends.findIndex(e => px - (right ? 10 : wide) > e)
    if (k < 0) k = ends.push(-99) - 1
    ends[k] = px + (right ? wide : 10)
    return { h, px, y: 18 + k * STEP, right }
  })
  const base = 18 + Math.max(1, ends.length) * STEP
  return (
    <svg viewBox={`0 0 ${W} ${base + 22}`} width="100%" role="img" aria-label="How long since each session was heard">
      {([[0, 'now'], [5, '5 m'], [30, '30 m'], [60, '1 h'], [360, '6 h'], [1440, '1 d']] as const).filter(([m]) => W > 600 || m !== 30).map(([m, t]) => <g key={t}><path className="wd-line" d={`M${x(m)} 4V${base}`} /><text x={x(m)} y={base + 17} textAnchor={m === 0 ? 'end' : 'middle'}>{t}</text></g>)}
      {dots.map(({ h, px, y, right }) => <a key={h.id} href={home(w, h.domain)} className="wd-heard" data-state={h.state}><title>{`${h.name}: ${h.state === 'live' ? 'in a turn now' : `heard ${span(h.minutes * 60)} ago${h.state === 'stopped' ? ', letters unread' : ''}`}`}</title><circle cx={px} cy={y} r={h.state === 'live' ? 7 : 5.5} /><text x={right ? px + 13 : px - 13} y={y + 4.5} textAnchor={right ? 'start' : 'end'}>{h.name}</text></a>)}
    </svg>
  )
}

/* ---------- Health ---------- */
function Line({ r }: { r: Vital }) {
  const W = 560, H = 62, vals = r.points.map(p => p.value).filter((v): v is number => v != null)
  const all = [...vals, ...(r.limit == null ? [] : [r.limit])], lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo || Math.abs(hi) || 1) * 0.18
  const x = (i: number) => 6 + (r.points.length > 1 ? (i / (r.points.length - 1)) * (W - 12) : 0), y = (v: number) => H - 5 - ((v - lo + pad) / (hi - lo + 2 * pad)) * (H - 10)
  const pts = r.points.flatMap((p, i) => (p.value == null ? [] : [{ i, v: p.value }]))
  const bad = (v: number) => r.limit != null && (r.side === 'above' ? v < r.limit : v > r.limit)
  const edge = r.limit == null || !vals.length ? null : y(r.limit)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="wd-trend" role="img" aria-label={`${r.name}, by day`}>
      <title>{r.points.map(p => `${p.label}: ${p.value ?? 'not measured'}`).join('\n')}</title>
      {edge == null ? null : r.side === 'above' ? <rect x="0" y="0" width={W} height={edge} rx="4" /> : <rect x="0" y={edge} width={W} height={H - edge} rx="4" />}
      {pts.slice(1).map((p, k) => { const q = pts[k]!; return <path key={p.i} d={`M${x(q.i)} ${y(q.v)}L${x(p.i)} ${y(p.v)}`} {...(p.i - q.i > 1 ? { 'data-gap': '' } : {})} /> })}
      {pts.map(p => (bad(p.v) || pts.length === 1 ? <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r="4" {...(bad(p.v) ? { 'data-bad': '' } : {})} /> : null))}
    </svg>
  )
}
const Trend = ({ d }: { d: Of<'trend'> }) => <>{[...d.rows].sort((p, q) => Number(q.out) - Number(p.out)).map(r => <div key={r.id} className="wd-vital"><span><b>{r.name}</b><small>{r.normal ? `green is normal, ${r.normal}` : 'no normal range set'}</small></span><Line r={r} /><strong {...(r.out ? { 'data-out': '' } : {})}>{r.value}</strong></div>)}</>
const Sheet = ({ d }: { d: Of<'sheet'> }) => <table className="wd-sheet"><thead><tr><th>Node</th>{d.heads.map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{d.nodes.map(n => <tr key={n.node}><td>{n.node}</td>{n.cells.map((c, i) => <td key={i}><div className="wd-cell" {...(c.out ? { 'data-out': '' } : {})}>{c.text}<span><i style={{ width: `${c.share * 100}%` }} /></span></div></td>)}</tr>)}</tbody></table>

/* ---------- any class ---------- */
const Wants = ({ w }: { w: Widget }) => (w.rows?.length ? <ul className="wd-rows">{w.rows.slice(0, 3).map((r, i) => <li key={i} title={r.title ?? [r.text, r.aside].filter(Boolean).join(', ')}><span>{r.text}</span><small>{r.aside}</small></li>)}</ul> : null)
const Share = ({ w, d }: { w: Widget; d: Of<'share'> }) => <><div className="wd-bar"><i style={{ width: `${Math.min(1, d.good / d.of) * 100}%` }} />{d.was == null ? null : <u style={{ left: `${d.was * 100}%` }} title="where it was" />}</div><Wants w={w} /></>

const Bars = ({ d }: { d: Of<'bars'> }) => {
  const at = (r: Bar) => (r.good == null || !r.of ? 2 : r.good / r.of)
  return <ul className="wd-bars">{[...d.rows].sort((a, b) => at(a) - at(b)).map(r => (
    <li key={r.name} title={r.note}>
      {r.href ? <a href={r.href}>{r.name}</a> : <span>{r.name}</span>}
      <div className="wd-bar">{r.good == null || !r.of ? null : <i style={{ width: `${Math.min(1, r.good / r.of) * 100}%` }} />}{r.was == null ? null : <u style={{ left: `${r.was * 100}%` }} title="where it was" />}</div>
      <small>{r.good == null || !r.of ? 'not measured' : <><b>{pct(r.good, r.of)}</b> {r.good} of {r.of}</>}</small>
    </li>
  ))}</ul>
}

/* ---------- Build ---------- */
function Schedule({ w, d, room: W }: { w: Widget; d: Of<'round'>; room: number }) {
  const { now } = d, rs = [...d.rounds].sort((a, b) => b.lateMs - a.lateMs || (a.due ?? Infinity) - (b.due ?? Infinity))
  // With little room a round's name and count stand over its bar, not at its ends.
  const tight = W < 620, x0 = tight ? 2 : 124, h = tight ? 64 : 46, H = rs.length * h + 34
  const from = Math.max(now - 8 * DAY, Math.min(now - 3 * DAY, ...rs.flatMap(r => r.started ?? []))) - DAY * 0.2
  const to = Math.max(now + 3 * DAY, ...rs.flatMap(r => (r.due == null ? [] : [Math.min(r.due, now + 12 * DAY)])))
  const x = (t: number) => x0 + ((Math.min(Math.max(t, from), to) - from) / (to - from)) * (W - x0 - (tight ? 8 : 160))
  const days = Array.from({ length: Math.ceil((to - from) / DAY) + 1 }, (_, i) => new Date(now).setHours(12, 0, 0, 0) + (i - Math.ceil((now - from) / DAY)) * DAY).filter(t => t > from && t < to)
  const every = Math.max(1, Math.ceil(days.length / Math.max(2, (W - x0) / 75))), today = days.findIndex(t => Math.abs(t - now) < DAY / 2 + 1)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="The rounds under way">
      <defs><pattern id="wd-late" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" className="wd-late-a" /><rect width="3.5" height="8" className="wd-late-b" /></pattern></defs>
      {days.map((t, i) => <g key={t}><path className="wd-line" d={`M${x(t)} 24V${H}`} />{Math.abs(x(t) - x(now)) < 54 || x(t) < 24 || x(t) > W - 24 || (i - today) % every ? null : <text x={x(t)} y="14" textAnchor="middle">{short(t)}</text>}</g>)}
      {rs.map((r, i) => {
        const y = 32 + i * h + (tight ? 18 : 0), bh = 26, start = r.started ?? from, end = Math.max(r.due ?? now, start + DAY / 4), full = r.delivered >= r.total, cw = Math.max(8, x(end) - x(start)) / r.total
        const tail = r.lateMs ? `${span(r.lateMs / 1000)} late` : full ? 'close it' : r.due == null ? 'no date' : `to ${short(r.due)}`
        return (
          <a key={r.line} href={home(w, r.domain)} className="wd-round" data-state={full ? 'done' : r.lateMs ? 'late' : 'on'}>
            <title>{`${r.line}, ${r.name.toLowerCase()}: ${r.delivered} of ${r.total} delivered${r.started ? `, since ${short(r.started)}` : ''}${r.due ? `, due ${short(r.due)}` : ''}`}</title>
            <rect className="wd-hit" x="0" y={y - (tight ? 24 : 8)} width={W} height={h} />
            <text x="0" y={tight ? y - 6 : y + bh / 2 + 5} className="wd-lab">{r.label}</text>
            {Array.from({ length: r.total }, (_, j) => <rect key={j} x={x(start) + j * cw + 0.6} y={y} width={Math.max(cw - 1.4, 1)} height={bh} rx="2" className={j < r.delivered ? 'wd-done' : 'wd-todo'} />)}
            {r.lateMs ? <rect x={x(r.due!) + 2} y={y} width={Math.max(4, x(now) - x(r.due!) - 3)} height={bh} rx="3" fill="url(#wd-late)" /> : null}
            <text {...(tight ? { x: W, y: y - 6, textAnchor: 'end' as const } : { x: Math.max(x(end), x(now)) + 12, y: y + bh / 2 + 5 })} className="wd-count">{r.delivered} / {r.total}<tspan dx="8" className="wd-tail">{tail}</tspan></text>
          </a>
        )
      })}
      <path className="wd-today" d={`M${x(now)} 20V${H}`} /><rect className="wd-today-b" x={x(now) - 26} y="0" width="52" height="20" rx="6" /><text className="wd-today-t" x={x(now)} y="14.5" textAnchor="middle">today</text>
    </svg>
  )
}
const Left = ({ d }: { d: Of<'round'> }) => <>{d.rounds.filter(r => r.left.length).map(r => <section key={r.line}><h4>{r.label}, {r.name.toLowerCase()}: {r.left.length} left</h4><ul className="wd-left">{r.left.map(i => <li key={i.id}><i aria-hidden="true" /><span>{i.title}</span><small>{i.id.split('/').pop()}</small></li>)}</ul></section>)}</>

/* ---------- Debt ---------- */
function Age({ w, d, room: W }: { w: Widget; d: Of<'age'>; room: number }) {
  const dated = d.debts.filter(r => r.days != null), urgent = d.debts.filter(r => r.urgent).length
  if (!dated.length) return <p className="wd-more">When each began is not known.</p>
  const H = 280, short = W < 620, over = Math.max(45, ...dated.map(r => r.days!)) + 2, bw = (W - 30) / over, x = (a: number) => W - 18 - (a + 1) * bw
  const tall = Math.max(...[...new Set(dated.map(q => q.days!))].map(n => dated.filter(q => q.days === n).length))
  const bh = Math.max(3, Math.min(20, (H - 30) / tall)), pile = new Map<number, number>()
  const old = dated.filter(q => q.days! > 30).length, edge = x(30), oldest = Math.max(...dated.map(q => q.days!))
  const ticks = [...new Set([oldest, 45, 30, 15, 0])].filter(a => a <= oldest && (a === oldest || oldest - a > 8))
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H + 30}`} width="100%" role="img" aria-label="Debts by age">
        <rect className="wd-oldzone" x="0" y="0" width={edge} height={H} />
        {[...dated].sort((p, q) => Number(q.urgent) - Number(p.urgent)).map(r => { const k = (pile.get(r.days!) ?? 0) + 1; pile.set(r.days!, k); return <a key={r.id} href={home(w, r.domain)} tabIndex={-1}><rect className="wd-brick" data-urgent={r.urgent ? '' : undefined} x={x(r.days!) + 0.8} y={H - k * bh} width={bw - 1.6} height={bh - 1.4} rx="1.5"><title>{`${r.id}, ${r.days} days: ${r.title}`}</title></rect></a> })}
        <path className="wd-month" d={`M${edge} 0V${H}`} /><path className="wd-floor" d={`M0 ${H + 0.5}H${W}`} />
        <text className="wd-oldt" x={edge - 10} y="18" textAnchor="end">{old} {short ? 'older' : 'older than a month'}</text><text x={edge + 10} y="18">{dated.length - old} newer</text>
        {ticks.map(a => <text key={a} x={a === 0 ? W - 4 : x(a) + bw / 2} y={H + 22} textAnchor={a === 0 ? 'end' : a === oldest && oldest > over - 8 ? 'start' : 'middle'}>{a === 0 ? 'today' : a === oldest ? `${a} days` : a}</text>)}
      </svg>
      <p className="wd-more">{urgent ? <><b>white</b> is the most urgent, {urgent} of them</> : 'none of them is most urgent'}{dated.length < d.debts.length ? `; ${d.debts.length - dated.length} more with no date` : ''}</p>
    </>
  )
}
const DebtList = ({ d }: { d: Of<'age'> }) => <ul className="wd-left">{[...d.debts].sort((a, b) => Number(b.urgent) - Number(a.urgent) || (b.days ?? 0) - (a.days ?? 0)).map(r => <li key={r.id}><i aria-hidden="true" {...(r.urgent ? { 'data-on': '' } : {})} /><span>{r.title}</span><small>{r.id}{r.days == null ? '' : `, ${r.days} d`}</small></li>)}</ul>

/* ---------- History ---------- */
const STAMP = { missed: 'MISSED', partly: 'PARTLY', met: 'CAME TRUE', unread: 'NOT READ' }, ORDER = ['missed', 'partly', 'met', 'unread']
const Judged = ({ w, rows }: { w: Widget; rows: Of<'verdicts'>['verdicts'] }) => <>{rows.map(v => <a key={v.id} className="wd-judged" href={home(w, v.domain)}><span title={v.id}>{v.text}</span><b className="wd-stamp" data-v={v.verdict}>{STAMP[v.verdict]}</b></a>)}</>
const worstFirst = (d: Of<'verdicts'>) => [...d.verdicts].sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict))
function Verdicts({ w, d }: { w: Widget; d: Of<'verdicts'> }) {
  const n = (k: string) => d.verdicts.filter(v => v.verdict === k).length
  return (
    <>
      <div className="wd-marks">{(['met', 'partly', 'missed'] as const).flatMap(k => Array.from({ length: n(k) }, (_, i) => <i key={`${k}${i}`} data-v={k} />))}</div>
      <p className="wd-tally"><span><b data-v="met">{n('met')}</b> came true</span><span><b data-v="partly">{n('partly')}</b> partly</span><span><b data-v="missed">{n('missed')}</b> did not</span></p>
      <Judged w={w} rows={worstFirst(d).slice(0, 6)} />
    </>
  )
}
function Checks({ d: { prod: p } }: { d: Of<'checks'> }) {
  const total = p.met + p.partly + p.booked + p.unchecked, many = total > 200, C = many ? 22 : 14, step = 440 / C, rowH = many ? 17 : 26
  return (
    <>
      <svg className="wd-dots" viewBox={`0 0 440 ${Math.ceil(total / C) * rowH + 6}`} width="100%" role="img" aria-label="Everything on PROD, a dot each">{Array.from({ length: total }, (_, i) => <circle key={i} cx={step / 2 + (i % C) * step} cy={rowH / 2 + 2 + Math.floor(i / C) * rowH} r={many ? 5.3 : 8} data-v={i < p.met ? 'met' : i < p.met + p.partly ? 'partly' : i < p.met + p.partly + p.booked ? 'booked' : 'never'} />)}</svg>
      <p className="wd-more">{p.met ? <><b data-v="met">{p.met}</b> came true, </> : null}{p.partly ? <><b data-v="partly">{p.partly}</b> partly, </> : null}{p.booked ? <><b>{p.booked}</b> booked to be checked, </> : null}<b>{p.unchecked}</b> never checked</p>
    </>
  )
}

/** The one drawing of each shape. */
export const DRAWINGS: { [K in As]: (p: { w: Widget; d: Of<K>; room: number }) => ReactNode } = { track: Track, pulse: Pulse, sheet: Sheet, trend: Trend, share: Share, bars: Bars, word: Wants, round: Schedule, age: Age, verdicts: Verdicts, checks: Checks, own: ({ d }) => d.view() }
/** What a shape has more of, for one whose rows the widget holds already. */
const MORE: { [K in As]?: (p: { w: Widget; d: Of<K> }) => ReactNode } = { round: Left, age: DebtList, verdicts: ({ w, d }) => <Judged w={w} rows={worstFirst(d).slice(6)} /> }
const hasMore = (w: Widget) => (w.draw.as === 'round' ? w.draw.rounds.some(r => r.left.length) : w.draw.as === 'age' ? true : w.draw.as === 'verdicts' ? w.draw.verdicts.length > 6 : !w.split)

/** Every row of a block, read when its widget is opened. */
function Rows({ id }: { id: string }) {
  const line = UI_BLOCKS.find(b => b.id === id)?.line
  const spec = useMemo(() => parseBriefHash(`#brief?b=${id}${line ? `&line=${line}` : ''}`), [id, line])
  const plan = useMemo(() => briefPlan(spec), [spec])
  const { sources, waiting, pending } = useBriefSources(spec, plan)
  if (waiting || pending.size || sources.evaluation === undefined) return <p className="wd-more">Reading every row</p>
  const block = buildBlocks(spec, { ...sources, evaluation: sources.evaluation, prodRecords: null } as BriefSources).find(b => b.id === id)
  return block ? <BlockView block={block} days={spec.days} named={false} /> : <p className="wd-more">Its rows were not read.</p>
}

/** The widgets opened to every row: they stay so while a person walks from page to page. */
const opened = new Set<string>()

/** home: whether its place already says whose it is. to: where its name leads, when not to its own domain's page. */
export function WidgetView({ w, says, home: told = false, to }: { w: Widget; says: Says; home?: boolean; to?: string | undefined }) {
  const glance = says === 'glance', whole = says === 'whole', { box, room } = useRoom(!glance)
  const key = `${w.id}/${w.domain}`, [kept, setKept] = useState(opened.has(key)), [shut, setShut] = useState(false), [was, setWas] = useState(whole)
  if (was !== whole) { setWas(whole); setShut(false) }
  const open = whole ? !shut : kept
  const toggle = () => { if (whole) return setShut(open); if (open) opened.delete(key); else opened.add(key); setKept(!open) }
  const as = w.draw.as, D = DRAWINGS[as] as (p: { w: Widget; d: Draw; room: number }) => ReactNode, M = MORE[as] as ((p: { w: Widget; d: Draw }) => ReactNode) | undefined
  return (
    <article className="wd" data-widget={w.id} data-shape={as} data-says={says} {...(w.tone ? { 'data-tone': w.tone } : {})} {...(w.value === '–' ? { 'data-none': '' } : {})}>
      <header>
        <h3><a href={to ?? scopeAddress({ kind: w.kind, dom: w.domain, only: [w.id] })}>{w.name}</a></h3>
        {w.domain && !told && !glance ? <a className="wd-dom" href={home(w, w.domain)}>{nameOf(w.domain)} ›</a> : null}
        <p className="wd-num"><strong>{w.value}</strong>{w.unit ? <small>{w.unit}</small> : null}</p>
      </header>
      <p className="wd-say" title={w.say}>{w.say.charAt(0).toUpperCase() + w.say.slice(1)}</p>
      {glance ? null : <div className="wd-draw" ref={box}><D w={w} d={w.draw} room={room} /></div>}
      {!glance && hasMore(w) ? <button type="button" className="wd-open" aria-expanded={open} onClick={toggle}>{open ? 'Show less' : 'Show all'}</button> : null}
      {!glance && open ? <div className="wd-detail">{M ? <M w={w} d={w.draw} /> : blocksOf(w.id).map((b, i) => <div key={b}>{i ? <h4>{UI_BLOCKS.find(x => x.id === b)?.name}</h4> : null}<Rows id={b} /></div>)}</div> : null}
    </article>
  )
}
