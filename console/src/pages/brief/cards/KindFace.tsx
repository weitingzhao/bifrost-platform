import { useEffect, useState, type CSSProperties } from 'react'
import type { KindFace as Face } from './cardTypes'

/*
 * A widget alone, drawn the way its kind is read: Now as a board of stations (who is where, stopped how long), Health
 * as vitals (each measure's days against its normal range), Build as a site plan (bars in time, a line at today), Debt
 * as an ageing list (how long each has been owed). Only Now moves. What a block does not serve is left out.
 */

const CT_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })

/** Seconds as a running clock: 3:05 under an hour, then hours, then days. */
function clock(s: number): string {
  if (s < 3600) return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
  return s < 86_400 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 86_400)} d`
}

/** Seconds since the face was read, ticking. */
function useElapsed(key: string) {
  const [s, setS] = useState(0)
  useEffect(() => {
    const from = Date.now()
    setS(0)
    const t = setInterval(() => setS((Date.now() - from) / 1000), 1000)
    return () => clearInterval(t)
  }, [key])
  return s
}

function Stations({ f, most }: { f: Extract<Face, { kind: 'stations' }>; most: number }) {
  const elapsed = useElapsed(f.at)
  const n = f.stations.length
  const moving = f.runs.filter(r => r.state === 'moving').length
  const waiting = f.runs.filter(r => r.state === 'waiting').length
  const stopped = f.runs.filter(r => r.state === 'stopped').length
  return (
    <div className="kf-now" style={{ '--n': n } as CSSProperties}>
      {f.runs.length ? <p className="kf-count">{([['stopped', stopped], ['moving', moving], ['waiting', waiting]] as const).map(([k, x]) => (x ? <span key={k}><b {...(k === 'stopped' ? { 'data-tone': 'you' } : {})}>{x}</b>{f.words?.[k] ?? k}</span> : null))}</p> : null}
      <div className="kf-stations">{f.stations.map(s => <span key={s}>{s}</span>)}</div>
      {f.runs.length ? f.runs.slice(0, most).map(r => (
        <div key={r.id} className="kf-track" data-run={r.state} title={r.title ?? r.text} style={{ '--at': r.station } as CSSProperties}>
          <span className="kf-car"><span>{r.text}</span>{r.seconds == null ? null : <b>{clock(r.seconds + (r.state === 'stopped' ? 0 : elapsed))}</b>}</span>
          {r.note ? <em className="kf-note" {...(r.station > (n - 1) / 2 ? { 'data-left': '' } : {})}>{r.note}</em> : null}
        </div>
      )) : <p className="kf-none">{f.none ?? 'Nothing is on the way'}</p>}
      {f.runs.length > most ? <p className="kf-more">+{f.runs.length - most} more</p> : null}
    </div>
  )
}

const W = 200, H = 54
function Vital({ r }: { r: Extract<Face, { kind: 'vitals' }>['rows'][number] }) {
  const values = r.points.map(p => p.value).filter((v): v is number => v != null)
  const all = [...values, ...(r.limit == null ? [] : [r.limit])]
  const lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo || Math.abs(hi) || 1) * 0.2
  const y = (v: number) => 3 + (1 - (v - (lo - pad)) / (hi - lo + 2 * pad)) * (H - 6)
  const x = (i: number) => 4 + (r.points.length > 1 ? (i / (r.points.length - 1)) * (W - 8) : 0)
  let pen = false
  const path = r.points.map((p, i) => {
    if (p.value == null) { pen = false; return '' }
    const at = `${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`
    const alone = !pen && r.points[i + 1]?.value == null
    const step = `${pen ? 'L' : 'M'}${at}${alone ? `l0.01 0` : ''}`
    pen = true
    return step
  }).join('')
  const edge = r.limit == null ? null : y(r.limit)
  return (
    <div className="kf-vital" {...(r.out ? { 'data-out': '' } : {})}>
      <span className="kf-name">{r.name}<small>{r.normal ? `normal ${r.normal}` : 'no normal range set'}</small></span>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${r.name}: ${r.points.map(p => `${p.label} ${p.text ?? 'not measured'}`).join(', ')}`}>
        <title>{r.points.map(p => `${p.label}: ${p.text ?? '–'}`).join('\n')}</title>
        {edge == null ? null : r.side === 'above' ? <rect x={0} y={0} width={W} height={edge} /> : <rect x={0} y={edge} width={W} height={H - edge} />}
        {path ? <path d={path} /> : null}
      </svg>
      <span className="kf-value"><b>{r.value}</b>{r.normal ? <small>{r.out ? `${r.side === 'above' ? 'below' : 'above'} normal` : 'normal'}</small> : null}</span>
    </div>
  )
}

function Timeline({ f }: { f: Extract<Face, { kind: 'timeline' }> }) {
  const ends = f.rows.flatMap(r => [r.end ?? f.now])
  const from = Math.min(f.now, ...f.rows.map(r => r.start))
  const last = Math.max(f.now, ...(f.due == null ? [] : [f.due]), ...ends)
  const to = last === f.now ? f.now + (f.now - from) * 0.08 : last
  const at = (t: number) => `${to > from ? ((t - from) / (to - from)) * 100 : 0}%`
  return (
    <div className="kf-time" style={{ '--today': at(f.now) } as CSSProperties}>
      <div className="kf-row kf-axis"><span /><span className="kf-lane"><i>{CT_DAY.format(from)}</i><i className="kf-today">today</i>{f.due == null ? null : <i className="kf-due">{CT_DAY.format(f.due)}</i>}</span><span /></div>
      {f.rows.map(r => (
        <div key={r.id} className="kf-row" title={r.title ?? r.text}>
          <span className="kf-name">{r.text}</span>
          <span className="kf-lane">
            <i className="kf-bar" data-step={r.state} style={{ left: at(r.start), width: `calc(${at(Math.max(r.start, f.now))} - ${at(r.start)})` }} />
            {r.end != null && r.end > f.now ? <i className="kf-bar" data-step="todo" style={{ left: at(f.now), width: `calc(${at(r.end)} - ${at(f.now)})` }} /> : null}
          </span>
          <span className="kf-aside">{r.aside}</span>
        </div>
      ))}
    </div>
  )
}

function Ageing({ f }: { f: Extract<Face, { kind: 'ageing' }> }) {
  const max = Math.max(1, ...f.rows.map(r => r.seconds))
  return (
    <div className="kf-age">
      <div className="kf-row kf-axis"><span>{f.what}</span><span>how long</span><span /></div>
      {f.rows.map(r => (
        <div key={r.id} className="kf-row" title={r.title ?? r.text}>
          <span className="kf-name">{r.text}</span>
          <span className="kf-lane"><i className="kf-bar" style={{ width: `${(r.seconds / max) * 100}%` }} /></span>
          <span className="kf-aside">{r.age}</span>
        </div>
      ))}
    </div>
  )
}

/** most: how many of a board's rows are drawn before "+N more". */
export function KindFace({ face, most = Infinity }: { face: Face; most?: number }) {
  switch (face.kind) {
    case 'stations': return <Stations f={face} most={most} />
    case 'vitals': return <div className="kf-vitals">{face.rows.map(r => <Vital key={r.id} r={r} />)}</div>
    case 'timeline': return <Timeline f={face} />
    case 'ageing': return <Ageing f={face} />
  }
}
