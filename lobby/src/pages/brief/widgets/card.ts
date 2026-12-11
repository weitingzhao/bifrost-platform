import type { CardSummary } from '../cards/cardTypes'
import type { BandKind } from '../blockRegistry'
import { type Draw, type Run, type Widget, ago, firstSay, nameOf, pct, trendOf } from './widget'

/** A registered block's card as a widget: what every block is drawn from unless it has a module of its own. met: at its
 *  goal, which its gauge or its met says; null: not read; undefined: it gives no share of a goal, and no row to complain of is none. */
const shareOf = (c: CardSummary) => (c.gauge?.of ? c.gauge : c.met?.of ? c.met : null)
/** Its reading did not answer: what it says is why (briefCells READ_MISS_TEXT, an HTTP status, the engine's reason). */
const MISSED = /not read|read failed|signed out|did not answer|HTTP \d{3}|\(engine\)/i
/** Read, and nothing in it to count: no rung audited, no sample yet. It is not dark: it answered, and says why it has no number. */
export const unmeasuredOf = (c: CardSummary): boolean => !c.reading && c.state === 'unmeasured' && !shareOf(c) && !!c.say && !MISSED.test(c.say)
const metOf = (c: CardSummary): boolean | null | undefined => { const s = shareOf(c); return unmeasuredOf(c) ? undefined : c.reading || c.state === 'unmeasured' ? null : s ? s.good >= s.of : undefined }
function drawOf(c: CardSummary, kind: BandKind): Draw {
  if (kind === 'now' && c.face?.kind === 'stations') return { as: 'track', stations: c.face.stations, runs: c.face.runs as Run[], none: c.say }
  if (kind === 'health' && c.face?.kind === 'vitals' && c.face.rows.some(r => r.points.some(p => p.value != null))) return { as: 'trend', rows: c.face.rows.map(r => ({ id: r.id, name: r.name, normal: r.normal, limit: r.limit, side: r.side, points: r.points, value: r.value, out: r.out })) }
  if (c.gauge?.of && !c.reading && c.state !== 'unmeasured') return { as: 'share', good: c.gauge.good, of: c.gauge.of, was: c.gauge.was?.of ? c.gauge.was.good / c.gauge.was.of : null }
  return { as: 'word' }
}
/** The page gives it its home (widgetsOf); domain is for the words that name one. */
export function cardWidget(c: CardSummary, kind: BandKind, domain: string | null = null): Widget {
  const met = metOf(c), dark = met === null, none = unmeasuredOf(c), g = c.gauge, s = shareOf(c)
  const ex = c.exceptions[0]
  const k = dark || none ? undefined : c.counted, off = k && 'stops' in k && kind === 'now' ? [...k.stops].sort((a, b) => b.seconds - a.seconds) : undefined, sum = k && 'n' in k ? k : undefined
  const draw = drawOf(c, kind)
  const stuck = draw.as === 'track' ? draw.runs.filter(r => r.state === 'stopped').sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0)) : null
  const at = (r: Run) => (draw.as === 'track' ? draw.stations[r.station] ?? '' : '')
  return {
    id: c.id, kind, domain, name: c.name, ...(c.upTo !== undefined && !dark ? { upTo: c.upTo } : {}),
    value: dark || none ? '–' : g?.of ? pct(g.good, g.of) : c.main.value, unit: dark ? 'not read' : none ? 'not measured' : g?.of ? `${g.good} of ${g.of}` : c.main.unit, say: dark ? (!c.say || /HTTP \d{3}|\(engine\)/.test(c.say) ? 'Its reading did not answer.' : c.say) : firstSay(c.say), ...(c.say && !dark ? { whole: c.say } : {}),
    ...(kind === 'health' ? { met, ...(s && !dark && !none ? { share: { good: s.good, of: s.of } } : {}), ...(c.fault ? { fault: c.fault } : {}), ...(met === false ? { tone: 'warn' as const } : {}) } : g?.of && !dark ? { share: { good: g.good, of: g.of } } : {}),
    ...(stuck && kind === 'now' && !dark ? {
      value: String(stuck.length || (draw.as === 'track' ? draw.runs.length : 0)), unit: stuck.length ? 'stopped' : 'under way', ...(stuck.length ? { tone: 'bad' as const } : {}),
      ...(stuck[0] ? { say: `${stuck[0].text} has been stuck at ${at(stuck[0])} for ${ago(stuck[0].seconds ?? 0)}.` } : {}),
      stops: stuck.map(r => ({ text: r.text, seconds: r.seconds ?? 0, who: nameOf(domain), say: `${r.text} has been stuck at ${at(r)} for ${ago(r.seconds ?? 0)}`, note: `stuck at ${at(r)}` })),
    } : {}),
    ...(off ? { stops: off, ...(off.length ? { value: String(off.length), unit: (k as { called: string }).called, tone: 'bad' as const, say: `${off[0]!.say.replace(/^(?:the|a) /, x => x[0]!.toUpperCase() + x.slice(1))}.`, whole: `${off[0]!.say}. ${c.say}` } : {}) } : {}),
    ...(sum ? { count: { n: sum.n, ...(sum.of === undefined ? {} : { of: sum.of }) }, value: String(sum.n), unit: sum.of === undefined ? sum.called : `of ${sum.of} ${sum.called}`, share: sum.of ? { good: sum.n, of: sum.of } : undefined } : {}),
    ...(g?.was ? { trend: trendOf(c.name, g, g.was) } : {}),
    ...(ex ? { worst: { value: ex.text, note: ex.aside || c.name } } : {}),
    // A card says one value, and not what its class adds up (Health's is its goal, Now's what has stopped): listed, not counted.
    ...(kind === 'health' || (kind === 'now' && (stuck || off) && !dark) || sum ? {} : { count: null }), ...(dark ? { dark: true as const } : {}), ...(none ? { unmeasured: firstSay(c.say) } : {}),
    rows: c.exceptions.map(x => ({ text: x.text, aside: x.aside, title: x.title })),
    draw: sum?.of ? { as: 'share', good: sum.n, of: sum.of, was: null } : draw,
  }
}
