import { type Body, type Heard, NODE_HEADS, type RoundRow, type Vital } from './lobbyClasses'
import { span } from './Cast'

/*
 * Each class's own drawing. Now: a departure board and who is here. Health: a check-up sheet, each measure against
 * its normal range. Build: a schedule with today on it. Debt: a brick for each debt, piled by age. History: a report
 * card and a dot for everything on PROD. Colour only says good or bad.
 */

const DAY = 86_400_000
const short = (t: number) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
const off = (domain: string | null, dom: string | null) => (dom != null && domain !== dom ? { 'data-off': '' } : {})

/* ---------- Now ---------- */
function WhoIsHere({ heard, dom }: { heard: Heard[]; dom: string | null }) {
  const W = 900, LANES = 6, STEP = 26, x = (m: number) => W - 14 - (Math.log(Math.min(m, 1440) + 1) / Math.log(1441)) * (W - 130)
  const ends = Array.from({ length: LANES }, () => -99)
  const dots = [...heard].sort((a, b) => b.minutes - a.minutes).map(h => {
    const px = x(h.minutes), w = h.name.length * 7.4 + 26
    let k = ends.findIndex(e => px - w > e)
    if (k < 0) k = ends.indexOf(Math.min(...ends))
    ends[k] = px + 10
    return { h, px, y: 16 + k * STEP }
  })
  const base = 16 + LANES * STEP
  return (
    <svg className="lf-wide" viewBox={`0 0 ${W} ${base + 22}`} width="100%" role="img" aria-label="How long since each session was heard">
      {([[0, 'now'], [5, '5 m'], [30, '30 m'], [60, '1 h'], [360, '6 h'], [1440, '1 d']] as const).map(([m, t]) => <g key={t}><path className="lf-grid" d={`M${x(m)} 4V${base}`} /><text x={x(m)} y={base + 17} textAnchor={m === 0 ? 'end' : 'middle'}>{t}</text></g>)}
      {dots.map(({ h, px, y }) => <g key={h.id} className="lf-heard" data-state={h.state} {...off(h.domain, dom)}><title>{`${h.name}: ${h.state === 'live' ? 'in a turn now' : `heard ${span(h.minutes * 60)} ago${h.state === 'stopped' ? ', letters unread' : ''}`}`}</title><circle cx={px} cy={y} r={h.state === 'live' ? 7 : 5.5} /><text x={px - 13} y={y + 4.5} textAnchor="end">{h.name}</text></g>)}
    </svg>
  )
}

function NowBody({ b, dom }: { b: Extract<Body, { kind: 'now' }>; dom: string | null }) {
  const n = Math.max(1, b.stations.length)
  return (
    <>
      <h3>{dom == null || dom === 'ci' ? 'On the way to PROD' : 'Where its sessions are'}</h3>
      <div className="lf-wide lf-way">
        <div className="lf-stops" style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }}>{b.stations.map(s => <span key={s}>{s}</span>)}</div>
        {b.runs.length ? b.runs.map(r => <div key={r.id} className="lf-run" title={r.title ?? r.text}><span className="lf-chip" data-state={r.state} {...(r.station / n > 0.7 ? { 'data-right': '' } : {})} style={r.station / n > 0.7 ? { right: `${(1 - (r.station + 1) / n) * 100}%` } : { left: `${(r.station / n) * 100}%` }}><b>{r.text}</b>{r.seconds == null ? null : <u>{span(r.seconds)}</u>}</span></div>)
          : <div className="lf-run"><span className="lf-chip" data-state="none" style={{ left: 0 }}>{b.none}</span></div>}
        {b.more ? <p className="lf-more">{b.more} more behind these</p> : null}
      </div>
      <h3 className="lf-second">Who is here<small>time since each session was last heard</small></h3>
      <WhoIsHere heard={b.heard} dom={dom} />
    </>
  )
}

/* ---------- Health ---------- */
function Trend({ r }: { r: Vital }) {
  const W = 560, H = 70, vals = r.points.map(p => p.value).filter((v): v is number => v != null)
  const all = [...vals, ...(r.limit == null ? [] : [r.limit])], lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo || Math.abs(hi) || 1) * 0.18
  const x = (i: number) => 6 + (r.points.length > 1 ? (i / (r.points.length - 1)) * (W - 12) : 0), y = (v: number) => H - 5 - ((v - lo + pad) / (hi - lo + 2 * pad)) * (H - 10)
  const pts = r.points.flatMap((p, i) => (p.value == null ? [] : [{ i, v: p.value }]))
  const bad = (v: number) => r.limit != null && (r.side === 'above' ? v < r.limit : v > r.limit)
  const edge = r.limit == null ? null : y(r.limit)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="lf-trend" role="img" aria-label={`${r.name}, by day`}>
      <title>{r.points.map(p => `${p.label}: ${p.value ?? 'not measured'}`).join('\n')}</title>
      {edge == null ? null : r.side === 'above' ? <rect x="0" y="0" width={W} height={edge} rx="4" /> : <rect x="0" y={edge} width={W} height={H - edge} rx="4" />}
      {pts.slice(1).map((p, k) => { const q = pts[k]!; return <path key={p.i} d={`M${x(q.i)} ${y(q.v)}L${x(p.i)} ${y(p.v)}`} {...(p.i - q.i > 1 ? { 'data-gap': '' } : {})} /> })}
      {pts.map(p => (bad(p.v) || pts.length === 1 ? <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r="4" {...(bad(p.v) ? { 'data-bad': '' } : {})} /> : null))}
    </svg>
  )
}

function HealthBody({ b }: { b: Extract<Body, { kind: 'health' }> }) {
  const trends = [...b.vitals].sort((p, q) => Number(q.out) - Number(p.out)).slice(0, 5)
  return (
    <>
      {b.nodes.length ? (
        <>
          <h3>{b.name}<small>node by node, this week; red is past its limit</small></h3>
          <div className="lf-wide"><table className="lf-nodes"><thead><tr><th>Node</th>{NODE_HEADS.map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{b.nodes.map(n => <tr key={n.node}><td>{n.node}</td>{n.cells.map((c, i) => <td key={i}><div className="lf-cell" {...(c.out ? { 'data-out': '' } : {})}>{c.text}<span><i style={{ width: `${c.share * 100}%` }} /></span></div></td>)}</tr>)}</tbody></table></div>
        </>
      ) : null}
      {trends.length ? (
        <>
          <h3>{b.name}<small>by day; green is the normal range, a red dot fell outside it</small></h3>
          {trends.map(r => <div key={r.id} className="lf-vital"><span><b>{r.name}</b><small>{r.normal ? `normal ${r.normal}` : 'no normal range set'}</small></span><Trend r={r} /><strong {...(r.out ? { 'data-out': '' } : {})}>{r.value}</strong></div>)}
        </>
      ) : null}
      {b.rows.length ? (
        <>
          {b.nodes.length ? null : <h3 className={trends.length ? 'lf-second' : undefined}>{trends.length ? 'Also checked' : b.name}<small>each against its goal</small></h3>}
          <div className={b.nodes.length ? 'lf-checks lf-second' : 'lf-checks'}>
            {b.rows.map(r => (
              <a key={r.id} className="lf-check" href={r.href} title={r.say} data-met={r.met == null ? 'none' : r.met ? 'yes' : 'no'}>
                <span><b>{r.name}</b><small>{r.goal || r.say}</small></span>
                <span className="lf-bar">{r.share == null ? null : <><i style={{ width: `${r.share * 100}%` }} />{r.was == null ? null : <u style={{ left: `${r.was * 100}%` }} title="where it was" />}</>}</span>
                <strong>{r.value}</strong>
              </a>
            ))}
          </div>
        </>
      ) : null}
    </>
  )
}

/* ---------- Build ---------- */
function BuildBody({ b, now }: { b: Extract<Body, { kind: 'build' }>; now: number }) {
  if (!b.rounds.length) return <p className="lf-empty">{b.none}</p>
  const W = 900, x0 = 104, h = 44, H = b.rounds.length * h + 34
  const from = Math.max(now - 8 * DAY, Math.min(now - 3 * DAY, ...b.rounds.flatMap(r => (r.started == null ? [] : [r.started]))) - DAY * 0.2)
  const to = Math.max(now + 3 * DAY, ...b.rounds.flatMap(r => (r.due == null ? [] : [Math.min(r.due, now + 12 * DAY)])))
  const x = (t: number) => x0 + ((Math.min(Math.max(t, from), to) - from) / (to - from)) * (W - x0 - 130)
  const days = Array.from({ length: Math.ceil((to - from) / DAY) }, (_, i) => new Date(now).setHours(12, 0, 0, 0) + (i - Math.round((now - from) / DAY)) * DAY).filter(t => t > from && t < to)
  const row = (r: RoundRow, i: number) => {
    const y = 32 + i * h, start = r.started ?? from, end = r.due ?? now, full = r.delivered >= r.total, w = Math.max(8, x(end) - x(start)), share = r.delivered / r.total
    const tail = r.lateMs ? `${span(r.lateMs / 1000)} late` : full ? 'done, close it' : r.due == null ? 'no finish date' : `to ${short(r.due)}`
    return (
      <g key={r.line} className="lf-round" data-state={full ? 'done' : r.lateMs ? 'late' : 'on'}>
        <title>{`${r.line}: ${r.delivered} of ${r.total} delivered${r.started ? `, since ${short(r.started)}` : ''}${r.due ? `, due ${short(r.due)}` : ''}`}</title>
        <a href={r.href}><text x="0" y={y + 19} className="lf-name">{r.name}</text></a>
        <rect x={x(start)} y={y + 3} width={w} height="24" rx="6" className="lf-whole" data-open={r.due == null ? '' : undefined} />
        <rect x={x(start)} y={y + 3} width={w * share} height="24" rx="6" className="lf-done" />
        {r.lateMs ? <rect x={x(r.due!) + 2} y={y + 3} width={Math.max(4, x(now) - x(r.due!) - 3)} height="24" rx="6" fill="url(#lf-late)" /> : null}
        <text x={Math.max(x(end), x(now)) + 12} y={y + 20} className="lf-count">{r.delivered} / {r.total}<tspan dx="8" className="lf-tail">{tail}</tspan></text>
      </g>
    )
  }
  return (
    <>
      <h3>Rounds under way<small>the fill is what is delivered; the bar ends on its date</small></h3>
      <svg className="lf-wide" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="The rounds under way">
        <defs><pattern id="lf-late" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" className="lf-late-a" /><rect width="3.5" height="8" className="lf-late-b" /></pattern></defs>
        {days.map(t => <g key={t}><path className="lf-grid" d={`M${x(t)} 24V${H}`} />{Math.abs(t - now) < DAY * 0.9 ? null : <text x={x(t)} y="14" textAnchor="middle">{short(t)}</text>}</g>)}
        {b.rounds.map(row)}
        <path className="lf-today" d={`M${x(now)} 20V${H}`} /><rect className="lf-today-b" x={x(now) - 26} y="0" width="52" height="20" rx="6" /><text className="lf-today-t" x={x(now)} y="14.5" textAnchor="middle">today</text>
      </svg>
    </>
  )
}

/* ---------- Debt ---------- */
function DebtBody({ b }: { b: Extract<Body, { kind: 'debt' }> }) {
  const dated = b.rows.filter(r => r.days != null)
  if (!dated.length) return <p className="lf-empty">{b.rows.length ? 'When each began is not known' : 'Nothing is owed'}</p>
  const W = 900, H = 330, span_ = Math.max(45, ...dated.map(r => r.days!)) + 2, bw = (W - 30) / span_, x = (a: number) => W - 18 - (a + 1) * bw
  const tall = Math.max(...[...new Set(dated.map(r => r.days!))].map(d => dated.filter(r => r.days === d).length))
  const bh = Math.max(3, Math.min(11, (H - 40) / tall)), pile = new Map<number, number>()
  const old = dated.filter(r => r.days! > 30).length, edge = x(30), urgent = b.rows.filter(r => r.urgent).length
  return (
    <>
      <h3>Every debt, piled by age<small>{urgent ? <><span className="lf-white">white</span> is the most urgent, {urgent} of them</> : 'none of them is most urgent'}{b.undated ? `; ${b.undated} more with no date` : ''}</small></h3>
      <svg className="lf-wide" viewBox={`0 0 ${W} ${H + 30}`} width="100%" role="img" aria-label="Debts by age">
        <rect className="lf-oldzone" x="0" y="0" width={edge} height={H} />
        {[...dated].sort((p, q) => Number(q.urgent) - Number(p.urgent)).map(r => { const k = (pile.get(r.days!) ?? 0) + 1; pile.set(r.days!, k); return <rect key={r.id} className="lf-brick" data-urgent={r.urgent ? '' : undefined} x={x(r.days!) + 0.8} y={H - k * bh} width={bw - 1.6} height={bh - 1.4} rx="1.5"><title>{`${r.id}, ${r.days} days: ${r.title}`}</title></rect> })}
        <path className="lf-month" d={`M${edge} 0V${H}`} /><path className="lf-floor" d={`M0 ${H + 0.5}H${W}`} />
        <text className="lf-oldt" x={edge - 10} y="18" textAnchor="end">{old} older than a month</text><text x={edge + 10} y="18">{dated.length - old} newer</text>
        {[...new Set([Math.max(...dated.map(r => r.days!)), 45, 30, 15, 0])].filter(a => a < span_).map((a, i, all) => <text key={a} x={i === 0 && a > 30 ? x(a) : a === 0 ? W - 4 : x(a) + bw / 2} y={H + 22} textAnchor={i === 0 && a > 30 ? 'start' : a === 0 ? 'end' : 'middle'}>{a === 0 ? 'today' : i === 0 ? `${a} days old` : all[0]! - a < 8 && i === 1 ? '' : a}</text>)}
      </svg>
    </>
  )
}

/* ---------- History ---------- */
function HistoryBody({ b }: { b: Extract<Body, { kind: 'history' }> }) {
  const n = (v: string) => b.verdicts.filter(x => x.verdict === v).length
  const judged = b.verdicts.filter(v => v.verdict !== 'unread'), missed = judged.filter(v => v.verdict === 'missed'), partly = judged.filter(v => v.verdict === 'partly')
  const p = b.prod, total = p ? p.met + p.partly + p.booked + p.unchecked : 0
  const C = total > 200 ? 22 : 14, step = 440 / C, r = total > 200 ? 5.3 : 8, rowH = total > 200 ? 17 : 26
  const list = [...missed, ...partly].slice(0, 7)
  return (
    <div className="lf-two">
      <div>
        <h3>Report card<small>{judged.length ? `${judged.length} judged this week` : 'nothing judged this week'}</small></h3>
        {judged.length ? <>
          <div className="lf-marks">{(['met', 'partly', 'missed'] as const).flatMap(k => Array.from({ length: n(k) }, (_, i) => <i key={`${k}${i}`} data-v={k} />))}</div>
          <p className="lf-tally"><span><b data-v="met">{n('met')}</b> came true</span><span><b data-v="partly">{n('partly')}</b> partly</span><span><b data-v="missed">{n('missed')}</b> did not</span></p>
        </> : <p className="lf-empty lf-empty-s">The audit has judged nothing here in seven days.</p>}
        {list.map(v => <div key={v.id} className="lf-judged"><span title={v.id}>{v.text}</span><b className="lf-stamp" data-v={v.verdict}>{v.verdict === 'missed' ? 'MISSED' : 'PARTLY'}</b></div>)}
      </div>
      <div>
        <h3>Everything on PROD<small>{p ? `${total} items` : ''}</small></h3>
        {p ? <>
          <svg className="lf-dots" viewBox={`0 0 440 ${Math.ceil(total / C) * rowH + 6}`} width="100%" role="img" aria-label="Everything on PROD, a dot each">{Array.from({ length: total }, (_, i) => <circle key={i} cx={step / 2 + (i % C) * step} cy={rowH / 2 + 2 + Math.floor(i / C) * rowH} r={r} data-v={i < p.met ? 'met' : i < p.met + p.partly ? 'partly' : i < p.met + p.partly + p.booked ? 'booked' : 'never'} />)}</svg>
          <p className="lf-key"><b data-v="met">{p.met}</b> came true, <b data-v="partly">{p.partly}</b> partly, <b>{p.booked}</b> booked to be checked, <b>{p.unchecked}</b> never checked</p>
        </> : <p className="lf-empty lf-empty-s">Nothing of its own has reached PROD.</p>}
      </div>
    </div>
  )
}

export function LobbyBody({ body, dom, now }: { body: Body; dom: string | null; now: number }) {
  switch (body.kind) {
    case 'now': return <NowBody b={body} dom={dom} />
    case 'health': return <HealthBody b={body} />
    case 'build': return <BuildBody b={body} now={now} />
    case 'debt': return <DebtBody b={body} />
    case 'history': return <HistoryBody b={body} />
  }
}
