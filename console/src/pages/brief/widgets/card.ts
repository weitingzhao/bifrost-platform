import { type CardSummary, movedText } from '../cards/cardTypes'
import type { BandKind } from '../blockRegistry'
import { type Draw, type Run, type Trend, type Widget, ago, firstSay, nameOf, pct } from './widget'

/** A registered block's card as a widget: what every block is drawn from unless it has a module of its own. met: at its
 *  goal, which its gauge or its met says; null: not read; undefined: it gives no share of a goal, and no row to complain of is none. */
const shareOf = (c: CardSummary) => (c.gauge?.of ? c.gauge : c.met?.of ? c.met : null)
const metOf = (c: CardSummary): boolean | null | undefined => { const s = shareOf(c); return c.reading || c.state === 'unmeasured' ? null : s ? s.good >= s.of : undefined }
function drawOf(c: CardSummary, kind: BandKind): Draw {
  if (kind === 'now' && c.face?.kind === 'stations') return { as: 'track', stations: c.face.stations, runs: c.face.runs as Run[], none: c.say }
  if (kind === 'health' && c.face?.kind === 'vitals' && c.face.rows.some(r => r.points.some(p => p.value != null))) return { as: 'trend', rows: c.face.rows.map(r => ({ id: r.id, name: r.name, normal: r.normal, limit: r.limit, side: r.side, points: r.points, value: r.value, out: r.out })) }
  if (c.gauge?.of && !c.reading && c.state !== 'unmeasured') return { as: 'share', good: c.gauge.good, of: c.gauge.of, was: c.gauge.was?.of ? c.gauge.was.good / c.gauge.was.of : null }
  return { as: 'word' }
}
/** Better or worse as the card shows it: by the count of the same whole, by the percent when the whole itself changed. */
function wayOf(now: { good: number; of: number }, was: { good: number; of: number }): Trend['way'] {
  const n = now.of === was.of ? now.good - was.good : parseInt(pct(now.good, now.of)) - parseInt(pct(was.good, was.of))
  return n > 0 ? 'better' : n < 0 ? 'worse' : 'same'
}
/** The page gives it its home (widgetsOf); domain is for the words that name one. */
export function cardWidget(c: CardSummary, kind: BandKind, domain: string | null = null): Widget {
  const met = metOf(c), dark = met === null, g = c.gauge, s = shareOf(c)
  const way = g?.was ? wayOf(g, g.was) : null
  const ex = c.exceptions[0]
  const draw = drawOf(c, kind)
  const stuck = draw.as === 'track' ? draw.runs.filter(r => r.state === 'stopped').sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0)) : null
  const at = (r: Run) => (draw.as === 'track' ? draw.stations[r.station] ?? '' : '')
  return {
    id: c.id, kind, domain, name: c.tab ?? c.name,
    value: dark ? '–' : g?.of ? pct(g.good, g.of) : c.main.value, unit: dark ? 'not read' : g?.of ? `${g.good} of ${g.of}` : c.main.unit, say: dark ? (!c.say || /HTTP \d{3}|\(engine\)/.test(c.say) ? 'Its reading did not answer.' : c.say) : firstSay(c.say), ...(c.say && !dark ? { whole: c.say } : {}),
    ...(kind === 'health' ? { met, ...(s && !dark ? { share: { good: s.good, of: s.of } } : {}), ...(c.fault ? { fault: c.fault } : {}), ...(met === false ? { tone: 'warn' as const } : {}) } : {}),
    ...(stuck && kind === 'now' && !dark ? {
      value: String(stuck.length || (draw.as === 'track' ? draw.runs.length : 0)), unit: stuck.length ? 'stopped' : 'under way', ...(stuck.length ? { tone: 'bad' as const } : {}),
      ...(stuck[0] ? { say: `${stuck[0].text} has been stuck at ${at(stuck[0])} for ${ago(stuck[0].seconds ?? 0)}.` } : {}),
      stops: stuck.map(r => ({ text: r.text, seconds: r.seconds ?? 0, who: nameOf(domain), say: `${r.text} has been stuck at ${at(r)} for ${ago(r.seconds ?? 0)}`, note: `stuck at ${at(r)}` })),
    } : {}),
    ...(g && way ? { trend: { way, value: way === 'same' ? 'The same' : way === 'better' ? 'Better' : 'Worse', note: `${c.tab ?? c.name}, ${movedText(g)!.text}` } } : {}),
    ...(ex ? { worst: { value: ex.text, note: ex.aside || (c.tab ?? c.name) } } : {}),
    // A card says one value, and not what its class adds up (Health's is its goal, Now's what has stopped): listed, not counted.
    ...(kind === 'health' || (kind === 'now' && stuck && !dark) ? {} : { count: null }), ...(dark ? { dark: true as const } : {}),
    rows: c.exceptions.map(x => ({ text: x.text, aside: x.aside, title: x.title })),
    draw,
  }
}
