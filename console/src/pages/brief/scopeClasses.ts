/*
 * The classes, each a socket with rules of its own: what one widget counts for, the one number and the sentence for any
 * number of widgets, which stands first, and the three words beside the page. A rule fixes the counts and not the
 * drawing, reads widgets, and never asks which they are. A count goes up the pyramid; a percentage is worked out where
 * it is shown. A class the registry gains works at once by the plain rule; a rule of its own is one more entry here.
 */

import type { BandKind } from './blockRegistry'
import { CLASS_BY_ID } from './blockRegistry'
import { DOMAIN_BY_ID, domainOfSeat } from './scopeDomains'
import { type Debt, type Draw, type OnProd, type ScopeData, type Tone, type Widget, ago, byDomain, dayOf, nameOf, pct, plural, read, sizeOf } from './widgets/widget'

/** So many, or so many of so many. */
export type Count = { n: number; of?: number }
export type Total = { count: Count; text: string; unit?: string; tone?: Tone; wrong: boolean; what: string }
export type Slot = { head: string; value: string; note: string; unmeasured?: boolean }
export type ClassRule = {
  /** What one widget counts for; null: it is listed and not counted. */
  counts: (w: Widget) => Count | null
  /** What is wrong with a widget that says it is of this class; null: nothing. */
  wants?: (w: Widget) => string | null
  /** What the number counts, and whether it is good; wrong puts the red dot on the class's tab. */
  reads: (t: { n: number; of: number }, ws: readonly Widget[]) => { what: string; wrong: boolean; tone?: Tone }
  /** The sentence for a page with widgets on it. */
  says: (ws: readonly Widget[], dom: string | null, d: ScopeData) => string
  /** Where it stands on a page, the lowest first: what wants someone, then what the number counts, then the rest. */
  rank: (w: Widget) => number
  /** Worst, Better or worse, Who moves it. */
  slots: (ws: readonly Widget[], dom: string | null, d: ScopeData) => Slot[]
}

const NM = 'Not measured'
export const slot = (head: string, value: string | null | undefined, note: string): Slot => (value == null ? { head, value: NM, note, unmeasured: true } : { head, value, note })
const sumOf = (ws: readonly Widget[], as: Draw['as']) => ws.filter(w => w.draw.as === as)
const debtsOf = (ws: readonly Widget[]) => ws.flatMap(w => (w.draw.as === 'age' ? w.draw.debts : []))
/** The domain that owes the most of them. */
const mostOf = (xs: readonly Debt[]) => byDomain(xs).filter(([dom]) => dom).map(([domain, own]) => ({ domain, own })).sort((a, b) => b.own.length - a.own.length)[0]
const roundsOf = (ws: readonly Widget[]) => ws.flatMap(w => (w.draw.as === 'round' ? w.draw.rounds : []))
const prodOf = (ws: readonly Widget[]): OnProd => sumOf(ws, 'checks').reduce((a, w) => { const p = (w.draw as { prod: OnProd }).prod; return { met: a.met + p.met, partly: a.partly + p.partly, booked: a.booked + p.booked, unchecked: a.unchecked + p.unchecked } }, { met: 0, partly: 0, booked: 0, unchecked: 0 })


const agentOf = (dom: string | null, d: ScopeData) => {
  const mine = dom ? [...d.people.values()].filter(p => p.domain === dom && p.heard).sort((a, b) => Date.parse(b.heard!) - Date.parse(a.heard!))[0] : undefined
  return (note?: string): Slot => (mine ? slot('Who moves it', mine.name, note ?? `heard ${ago(Math.max(60, (d.now - Date.parse(mine.heard!)) / 1000))} ago`) : slot('Who moves it', dom ? null : 'Nobody has to', dom ? 'no agent sits in this domain' : note ?? ''))
}

/** How far a widget is from its goal: a missed goal by its share, then a met one, then what was not read. */
const shareAt = (w: Widget) => (w.met == null ? 3 : w.met ? 2 : w.draw.as === 'share' ? w.draw.good / w.draw.of : Number.parseFloat(w.value) / 100 || 0.5)
export const furthest = (ws: readonly Widget[]) => [...ws].sort((a, b) => shareAt(a) - shareAt(b))

const graded = (n: number, of: number): Tone => (of && n >= of ? 'ok' : of && n / of >= 0.8 ? 'warn' : 'bad')

const now: ClassRule = {
  counts: w => (w.stops ? { n: w.stops.length } : null),
  reads: ({ n }) => ({ what: 'stopped', wrong: n > 0, tone: n ? 'bad' : 'ok' }),
  says: (ws, dom) => {
    const s = ws.flatMap(w => w.stops ?? []).sort((a, b) => b.seconds - a.seconds)
    return s.length ? `${s.slice(0, 2).map(x => x.say).join(', and ')}.` : `Nothing${dom ? ` in ${nameOf(dom)}` : ''} is stopped.`
  },
  rank: w => (w.stops?.length ? -Math.max(...w.stops.map(x => x.seconds)) : (w.draw.as === 'pulse' ? 0 : w.draw.as === 'track' && w.draw.runs.length ? 1 : w.draw.as === 'track' ? 3 : 2)),
  slots: (ws, dom, d) => {
    const agent = agentOf(dom, d)
    const s = ws.flatMap(w => w.stops ?? []).sort((a, b) => b.seconds - a.seconds)[0]
    const t = ws.find(w => w.trend)?.trend, asks = ws.find(w => w.asks?.n)?.asks
    return [
      s ? slot('Worst', `${s.text}, ${ago(s.seconds)}`, s.note) : slot('Worst', 'Nothing stopped', 'everything here is moving or at rest'),
      t ? slot('Better or worse', t.value, t.note) : slot('Better or worse', null, 'no earlier count of stops is kept'),
      asks ? slot('Who moves it', 'You', `${plural(asks.n, 'card')} ${asks.n === 1 ? 'waits' : 'wait'} on you, the oldest ${ago(asks.oldest)}`) : s ? slot('Who moves it', s.who || 'Nobody named', dom == null ? 'no card waits on you' : s.note) : agent('nothing is stopped'),
    ]
  },
}

const health: ClassRule = {
  counts: w => (w.met == null ? null : { n: w.met ? 1 : 0, of: 1 }),
  wants: w => (w.met === undefined ? 'it does not say whether it is at its goal' : null),
  reads: ({ n, of }, ws) => { const dark = ws.filter(w => w.met === null).length; return { what: `${n} of ${of} at their goal${dark ? `, ${dark} not read` : ''}`, wrong: n < of, tone: graded(n, of) } },
  says: (ws, dom) => {
    const w = furthest(ws)[0]
    return w?.met === false ? `${dom ? w.name : nameOf(w.domain) || w.name} is the furthest off${w.say.includes(':') ? `, at ${w.value}.` : `: ${w.say}`}` : 'Everything measured is at its goal.'
  },
  rank: w => shareAt(w) + (w.met === false && sizeOf(w) === 'full' ? -1 : 0),
  slots: (ws, dom, d) => {
    const agent = agentOf(dom, d)
    const w = furthest(ws)[0]!, moved = (ws.find(x => x.trend?.worse) ?? ws.find(x => x.trend))?.trend
    return [
      w.met === false ? slot('Worst', `${w.name}, ${w.value}`, w.worst ? [w.worst.value, w.worst.note === w.name ? '' : w.worst.note].filter(Boolean).join(', ') : w.unit) : slot('Worst', 'Nothing is off', 'everything measured is at its goal'),
      moved ? slot('Better or worse', moved.value, moved.note) : slot('Better or worse', null, 'no earlier value is kept'),
      w.met !== false ? agent('nothing is off its goal') : dom ? agent() : slot('Who moves it', nameOf(w.domain), 'no record says whether it is being fixed'),
    ]
  },
}

const build: ClassRule = {
  counts: w => (w.draw.as === 'round' ? { n: w.draw.rounds.reduce((n, r) => n + r.delivered, 0), of: w.draw.rounds.reduce((n, r) => n + r.total, 0) } : null),
  wants: w => { const r = w.draw.as === 'round' ? w.draw.rounds.find(x => !(x.delivered >= 0 && x.delivered <= x.total)) : undefined; return r ? `it says ${r.delivered} of ${r.total} are delivered` : null },
  reads: ({ n, of }, ws) => { const rs = roundsOf(ws), r = rs.length; return { what: `${n} of ${of} delivered in ${r === 1 ? 'the open round' : `${r} open rounds`}`, wrong: rs.some(x => x.lateMs > 0) } },
  says: (ws, _dom, d) => {
    const rs = roundsOf(ws), late = rs.filter(r => r.lateMs).sort((a, b) => b.lateMs - a.lateMs)[0], dated = rs.every(r => d.rounds.has(r.line)), open = dated ? rs.filter(r => r.due == null && r.delivered < r.total).length : 0
    const left = rs.reduce((n, r) => n + r.total - r.delivered, 0)
    return [late ? `${late.label} is ${ago(late.lateMs / 1000)} past its date with ${late.total - late.delivered} left.` : dated ? `${left} left, none past its date.` : `${left} left.`, open ? `${plural(open, 'round')} ${open === 1 ? 'has' : 'have'} no date.` : ''].filter(Boolean).join(' ')
  },
  rank: w => (w.draw.as === 'round' ? 0 : 1),
  slots: (ws, dom, d) => {
    const agent = agentOf(dom, d)
    const rs = roundsOf(ws), late = rs.filter(r => r.lateMs).sort((a, b) => b.lateMs - a.lateMs)[0], open = rs.filter(r => d.rounds.has(r.line) && r.due == null && r.delivered < r.total).sort((a, b) => a.delivered / a.total - b.delivered / b.total)[0], over = rs.find(r => r.delivered >= r.total)
    const daily = (read(d.lines)?.daily ?? []) as { day: string; items_done?: number }[]
    const [prev, last] = daily.filter(x => x.items_done != null).slice(-3, -1)
    const day = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    const none = (read(d.lines)?.lines ?? []).filter(l => !l.current_round).length
    const w = late ?? open
    return [
      w ? slot('Worst', w.lateMs ? `${w.label}, ${ago(w.lateMs / 1000)} late` : `${w.label}, no date`, `${w.delivered} of ${w.total} delivered`) : slot('Worst', 'Nothing late', rs.length ? 'every open round has a date ahead' : 'no round is open'),
      dom == null && prev && last ? slot('Better or worse', last.items_done === prev.items_done ? 'As fast' : last.items_done! > prev.items_done! ? 'Faster' : 'Slower', `${last.items_done} done on ${day(last.day)}, ${prev.items_done} the day before`) : slot('Better or worse', null, 'no daily count of its own is kept'),
      dom ? agent(over ? 'its round is done and still open' : undefined) : over ? slot('Who moves it', over.label, 'its round is done and still open') : slot('Who moves it', plural(none, 'line'), 'have no round, so nothing there has a date'),
    ]
  },
}

const debt: ClassRule = {
  counts: w => (w.draw.as === 'age' ? { n: w.draw.debts.length } : null),
  reads: ({ n }) => ({ what: n === 1 ? 'debt open' : 'debts open', wrong: false }),
  says: (ws, dom) => {
    const xs = debtsOf(ws), old = xs.filter(x => (x.days ?? 0) > 30).length, oldest = Math.max(0, ...xs.map(x => x.days ?? 0))
    if (dom) return xs.length ? (old ? `${old === xs.length ? 'All' : `${old} of them`} ${old === 1 ? 'has' : 'have'} waited more than a month; the oldest ${oldest} days.` : `None has waited more than a month; the oldest ${oldest} days.`) : ws[0]!.say
    const top = mostOf(xs)
    return `${old} have waited more than a month${top ? `, and ${nameOf(top.domain)} owes ${top.own.length} of all` : ''}.`
  },
  rank: w => (w.draw.as === 'age' ? 0 : 1),
  slots: (ws, dom, d) => {
    const agent = agentOf(dom, d)
    const xs = debtsOf(ws), of = (s: string) => xs.filter(x => x.state === s).length, paying = of('在做'), sign = of('待你签收')
    const top = mostOf(xs)
    const oldest = [...xs].sort((a, b) => (b.days ?? -1) - (a.days ?? -1))[0]
    return [
      dom == null && top ? slot('Worst', `${nameOf(top.domain)} owes ${top.own.length}`, `${top.own.filter(x => (x.days ?? 0) > 30).length} of them older than a month`) : oldest ? slot('Worst', `${oldest.id}, ${oldest.days ?? '–'} days`, oldest.title.split(' · ').pop()!.slice(0, 70)) : slot('Worst', ws[0]!.name, `${ws[0]!.value} ${ws[0]!.unit}`),
      xs.length ? slot('Better or worse', `${xs.filter(x => x.days != null && x.days < 7).length} new this week`, 'how many were paid is not counted') : slot('Better or worse', null, 'no earlier count is kept'),
      paying ? slot('Who moves it', `${paying} ${paying === 1 ? 'is' : 'are'} being paid`, sign ? `${sign} more ${sign === 1 ? 'waits' : 'wait'} for you to sign off` : `${of('未开始')} not started`) : sign ? slot('Who moves it', 'You', `${sign} ${sign === 1 ? 'waits' : 'wait'} for you to sign off`) : agent(xs.length ? `${of('未开始')} not started` : undefined),
    ]
  },
}

const history: ClassRule = {
  counts: w => (w.draw.as === 'verdicts' ? { n: w.draw.verdicts.filter(v => v.verdict === 'met').length, of: w.draw.verdicts.length } : null),
  reads: ({ n, of }) => ({ what: `${n} of ${of} judged this week came true`, wrong: n < of, tone: graded(n, of) }),
  says: ws => {
    const p = prodOf(ws), judged = sumOf(ws, 'verdicts').length
    return p.unchecked ? `${judged ? 'The bigger hole: ' : ''}${plural(p.unchecked, 'thing')} reached PROD and nobody ever checked ${p.unchecked === 1 ? 'it' : 'them'}.` : ws.find(w => w.tone)?.say ?? ws[0]!.say},
  rank: w => (w.draw.as === 'verdicts' ? 0 : w.draw.as === 'checks' ? 1 : 2),
  slots: (ws, dom, d) => {
    const p = prodOf(ws), on = p.met + p.partly + p.booked + p.unchecked, miss = ws.flatMap(w => (w.draw.as === 'verdicts' ? w.draw.verdicts : [])).find(v => v.verdict === 'missed')
    const lines = (read(d.lines)?.lines ?? []).filter(l => dom == null || domainOfSeat(l.id) === dom).map(l => l.acceptance as { verify_overdue?: number; next_verify_due?: string | null } | undefined)
    const over = lines.reduce((n, a) => n + (a?.verify_overdue ?? 0), 0), next = lines.map(a => a?.next_verify_due).filter((x): x is string => !!x).sort()[0]
    return [
      p.unchecked ? slot('Worst', `${p.unchecked} never checked`, `of ${on} on PROD`) : miss ? slot('Worst', miss.text, 'did not come true') : slot('Worst', 'Nothing missed', on ? `${on} on PROD` : ''),
      slot('Better or worse', null, 'weeks are not set side by side yet'),
      slot('Who moves it', 'Audit', over ? `${plural(over, 'check')} overdue${next ? `, the next due ${dayOf(next)}` : ''}` : next ? `next check due ${dayOf(next)}` : 'no check is booked'),
    ]},
}

/** A class with no rule of its own: each widget one, listed, its worst first. */
const plain = (kind: BandKind): ClassRule => ({
  counts: () => ({ n: 1 }),
  reads: ({ n }, ws) => ({ what: n === 1 ? CLASS_BY_ID[kind].name : `${CLASS_BY_ID[kind].name} widgets`, wrong: ws.some(w => w.tone === 'bad') }),
  says: ws => ws[0]!.say,
  rank: w => (w.tone === 'bad' ? 0 : w.tone === 'warn' ? 1 : 2),
  slots: (ws, dom, d) => {
    const bad = ws.find(w => w.tone === 'bad') ?? ws.find(w => w.tone === 'warn')
    return [bad ? slot('Worst', bad.name, `${bad.value} ${bad.unit}`) : slot('Worst', 'Nothing wrong', ''), slot('Better or worse', null, 'no earlier value is kept'), agentOf(dom, d)()]
  },
})

const RULES: Readonly<Record<string, ClassRule>> = { now, health, build, debt, history }
export const ruleOf = (kind: BandKind): ClassRule => RULES[kind] ?? plain(kind)

/** Why a widget does not stand: what the standard asks that it does not give; null: it is plugged in right. */
export function refusal(w: Widget): string | null {
  const rule = CLASS_BY_ID[w.kind] ? ruleOf(w.kind) : null
  if (!rule) return `no class is called ${String(w.kind)}`
  if (!w.id || !w.name || !w.say) return `it has no ${!w.id ? 'id' : !w.name ? 'name' : 'sentence'}`
  if (w.domain != null && !DOMAIN_BY_ID.has(w.domain)) return `no domain is called ${w.domain}`
  return rule.wants?.(w) ?? null
}

/** What one widget counts for in its class. */
export const countOf = (w: Widget): Count | null => ruleOf(w.kind).counts(w)
/** The one number of a class over any widgets of it: their counts added up; null: none of them is counted. */
export function totalOf(kind: BandKind, ws: readonly Widget[]): Total | null {
  const cs = ws.flatMap(w => countOf(w) ?? [])
  if (!cs.length) return null
  const n = cs.reduce((a, c) => a + c.n, 0), part = cs.some(c => c.of != null), of = cs.reduce((a, c) => a + (c.of ?? 0), 0)
  const share = part && of ? { text: pct(n, of).slice(0, -1), unit: '%' } : { text: String(n) }
  return { count: part ? { n, of } : { n }, ...share, ...ruleOf(kind).reads({ n, of }, ws) }
}
/** The three words beside a class's page, whatever stands on it. */
export const slotsOf = (kind: BandKind, ws: readonly Widget[], dom: string | null, d: ScopeData): Slot[] =>
  (ws.length ? ruleOf(kind).slots(ws, dom, d) : [slot('Worst', 'Nothing here', `no ${CLASS_BY_ID[kind].name} widget yet`), slot('Better or worse', null, 'nothing is counted here'), agentOf(dom, d)()])
