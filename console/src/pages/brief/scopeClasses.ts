/*
 * The classes, each a socket with rules of its own: what one widget counts for, the one number and the sentence for any
 * number of widgets, and the three words beside the page. A rule fixes the counts and not the
 * drawing, reads widgets, and never asks which they are. A count goes up the pyramid; a percentage is worked out where
 * it is shown. A class the registry gains works at once by the plain rule; a rule of its own is one more entry here.
 */

import type { BandKind } from './blockRegistry'
import { CLASS_BY_ID, type RegisteredBlock } from './blockRegistry'
import { domainOfSeat } from './scopeDomains'
import { type Debt, type Draw, type OnProd, type ScopeData, type Tone, type Trend, type Widget, SHAPES, ago, byDomain, inRed, dayOf, nameOf, neverChecked, plural, read, trendOf } from './widgets/widget'

/** So many, or so many of so many. */
export type Count = { n: number; of?: number }
export type Total = { count: Count; text: string; unit?: string; tone?: Tone; what: string }
export type Slot = { head: string; value: string; note: string; unmeasured?: boolean }
export type ClassRule = {
  /** What a widget of it must say it counts, in words. */
  asks: string
  /** What one widget's drawing counts for, when the widget does not say it itself. */
  counts: (w: Widget) => Count | null
  /** What is wrong with a widget that says it is of this class; null: nothing. */
  wants?: (w: Widget) => string | null
  /** What the number counts, and whether it is good. Only what has stopped is red; a share short of all of it is amber. */
  reads: (t: { n: number; of: number }, ws: readonly Widget[]) => { what: string; tone?: Tone }
  /** The sentence for a page with widgets on it. */
  /** left: what of it is not read yet, in words; with some left, nothing is said of all of it. */
  says: (ws: readonly Widget[], dom: string | null, d: ScopeData, left?: string) => string
  /** The one number, where it is not how many of how many: between 0 and 1; null: none of them can say. */
  share?: (ws: readonly Widget[]) => number | null
  /** Needs a look, Better or worse, Who moves it. */
  slots: (ws: readonly Widget[], dom: string | null, d: ScopeData) => Slot[]
}

const NM = 'Not measured'
export const slot = (head: string, value: string | null | undefined, note: string): Slot => (value == null ? { head, value: NM, note, unmeasured: true } : { head, value, note })
const sumOf = (ws: readonly Widget[], as: Draw['as']) => ws.filter(w => w.draw.as === as)
const debtsOf = (ws: readonly Widget[]) => ws.flatMap(w => (w.draw.as === 'age' ? w.draw.debts : []))
/** The domain that owes the most of them. */
const mostOf = (xs: readonly Debt[]) => byDomain(xs).filter(([dom]) => dom).map(([domain, own]) => ({ domain, own })).sort((a, b) => b.own.length - a.own.length)[0]
const roundsOf = (ws: readonly Widget[]) => ws.flatMap(w => (w.draw.as === 'round' ? w.draw.rounds : []))
const prodOf = (ws: readonly Widget[]): OnProd => sumOf(ws, 'checks').reduce((a, w) => { const p = (w.draw as { prod: OnProd }).prod; return { met: a.met + p.met, partly: a.partly + p.partly, booked: a.booked + p.booked, unchecked: a.unchecked + p.unchecked, unread: a.unread + p.unread } }, { met: 0, partly: 0, booked: 0, unchecked: 0, unread: 0 })


/** The widgets to look at: those in the red, else those short of their goal. */
export const lookAt = (ws: readonly Widget[]): Widget[] => { const red = ws.filter(inRed); return red.length ? red : ws.filter(w => w.tone === 'warn' || w.met === false) }
/** The widgets to look at by name, in the order the page shows them; one of them alone says its own worst row. */
const look = (ws: readonly Widget[], own: (w: Widget) => [string, string], fine: string): Slot => {
  const bad = lookAt(ws), many = new Set(bad.map(w => w.domain)).size > 1
  if (!bad.length) return slot('Needs a look', 'Nothing', fine)
  if (bad.length === 1) return slot('Needs a look', ...own(bad[0]!))
  return slot('Needs a look', plural(bad.length, 'widget'), bad.map(w => w.name + (w.domain && many ? `, ${nameOf(w.domain)}` : '')).join('; '))
}
const worstRow = (w: Widget): [string, string] => [w.name, w.worst ? [w.worst.value, w.worst.note === w.name ? '' : w.worst.note].filter(Boolean).join(', ') : [w.value, w.unit].filter(Boolean).join(' ')]

const agentOf = (dom: string | null, d: ScopeData) => {
  const mine = dom ? [...d.people.values()].filter(p => p.domain === dom && p.heard).sort((a, b) => Date.parse(b.heard!) - Date.parse(a.heard!))[0] : undefined
  return (note?: string): Slot => (mine ? slot('Who moves it', mine.name, note ?? `heard ${ago(Math.max(60, (d.now - Date.parse(mine.heard!)) / 1000))} ago`) : slot('Who moves it', dom ? null : 'Nobody has to', dom ? 'no agent sits in this domain' : note ?? ''))
}

/** A Health widget's vote: the share of its goal it meets, one whole only when it is at it. */
export const voteOf = (w: Widget): number => (w.met == null ? 0 : w.met ? 1 : w.share?.of ? Math.min(0.99, w.share.good / w.share.of) : 0)
/** A share in words, rounded down, so 100 is all of it. */
const floored = (v: number) => String(Math.floor(v * 100 + 1e-9))
/** A Health widget as it stands: its vote leads, and what else its card says goes beside it. */
export const asVote = (w: Widget): Widget => (w.met == null ? w : { ...w, value: `${floored(voteOf(w))}%`, unit: w.value.endsWith('%') || !w.share ? w.unit : saysShare(w) ? `${w.value} ${w.unit}` : `${w.share.good} of ${w.share.of}` })
/** Its own words already say so many of so many. */
const saysShare = (w: Widget) => w.value === `${w.share!.good}/${w.share!.of}`
/** A widget as its registry entry says it is counted: Health takes the share of a goal the entry names, so one that names
 *  none, or gives no share of it, is shown and not counted; nor is one that adds others up. */
export function ruled(w: Widget, b: Pick<RegisteredBlock, 'summary' | 'sum_of'>): Widget {
  if (b.sum_of?.length) return { ...w, count: null, met: undefined } as Widget
  if (w.kind !== 'health') return w
  // What it would be a share of is nobody's goal: the number stands, not the share.
  const plainly = w.share && w.value.endsWith('%') ? { value: String(w.share.good), unit: `of ${w.share.of}`, draw: { as: 'word' as const } } : {}
  if (w.met === undefined || !b.summary?.goal) return { ...w, ...plainly, count: null, met: undefined, share: undefined, tone: undefined } as Widget
  return w.met === null ? { ...w, dark: true, count: null } : w
}
/** A widget as every page shows it: red only when it is in the red, amber when it is short of its goal, and Health as its vote. */
export const stood = (w: Widget): Widget => { const { tone: _, ...rest } = w, tone = inRed(w) ? 'bad' : w.tone === 'bad' || w.met === false ? 'warn' : w.tone; return asVote(tone ? { ...rest, tone } : rest) }
/** How far a widget is from its goal: a missed goal by its share, then a met one, then what was not read. */
const shareAt = (w: Widget) => (w.met == null ? 3 : w.met ? 2 : voteOf(w))
/** The same to speak of: a broken one first, and a missed goal whose share is not said after those whose is. */
const saidAt = (w: Widget) => (w.fault ? -1 : w.met === false && !w.share && !w.wrong ? 1 : shareAt(w))
const furthest = (ws: readonly Widget[]) => [...ws].sort((a, b) => saidAt(a) - saidAt(b))
/** A widget by name, and whose it is where the page is not one domain's. */
export const whose = (w: Widget, dom: string | null): string => (dom || !w.domain ? w.name : `${nameOf(w.domain)}'s ${w.name}`)

const graded = (n: number, of: number) => (of && n >= of ? 'ok' : 'warn')

const now: ClassRule = {
  asks: 'what is stopped',
  counts: w => (w.stops ? { n: w.stops.length } : null),
  reads: ({ n }) => ({ what: 'stopped', tone: n ? 'bad' : 'ok' }),
  says: (ws, dom, _d, left) => {
    const s = ws.flatMap(w => w.stops ?? []).sort((a, b) => b.seconds - a.seconds)
    if (!s.length && left) return `Nothing that was read${dom ? ` in ${nameOf(dom)}` : ''} is stopped; ${left}.`
    return s.length ? `${s.slice(0, 2).map(x => x.say).join(', and ')}.` : `Nothing${dom ? ` in ${nameOf(dom)}` : ''} is stopped.`
  },
  slots: (ws, dom, d) => {
    const agent = agentOf(dom, d)
    const s = ws.flatMap(w => w.stops ?? []).sort((a, b) => b.seconds - a.seconds)[0]
    const t = ws.find(w => w.trend)?.trend, asks = ws.find(w => w.asks?.n)?.asks
    return [
      look(ws, w => { const x = [...(w.stops ?? [])].sort((a, b) => b.seconds - a.seconds)[0]; return x ? [`${x.text}, ${ago(x.seconds)}`, x.note] : worstRow(w) }, ws.some(w => w.dark) ? `not read: ${ws.filter(w => w.dark).map(w => w.name).join(', ')}` : 'everything here is moving or at rest'),
      t ? slot('Better or worse', t.value, t.note) : slot('Better or worse', null, 'no earlier count of stops is kept'),
      asks ? slot('Who moves it', 'You', `${plural(asks.n, 'card')} ${asks.n === 1 ? 'waits' : 'wait'} on you, the oldest ${ago(asks.oldest)}`) : s ? slot('Who moves it', s.who || 'Nobody named', dom == null ? 'no card waits on you' : s.note) : agent('nothing is stopped'),
    ]
  },
}

/** Every widget that keeps an earlier value, those worse beside those better; fewer than half of those with a goal
 *  do not speak for the rest. */
function moved(ws: readonly Widget[], d: ScopeData): Slot {
  const ts = ws.flatMap(w => { const was = d.earlier?.get(w.id); return w.trend ? [w.trend] : w.share?.of && was ? [trendOf(w.name, w.share, was)] : [] }), n = (way: Trend['way']) => ts.filter(t => t.way === way)
  if (!ts.length) return slot('Better or worse', null, 'no earlier value is kept')
  const of = Math.max(ws.filter(w => w.met != null).length, ts.length)
  if (ts.length * 2 < of) return slot('Better or worse', null, `only ${ts.length} of ${of} ${ts.length === 1 ? 'keeps' : 'keep'} an earlier value; ${(n('worse')[0] ?? n('better')[0] ?? n('same')[0])!.note}`)
  const [worse, better, same] = [n('worse'), n('better'), n('same')]
  const value = worse.length > better.length ? 'Worse' : better.length > worse.length ? 'Better' : worse.length ? 'Mixed' : 'The same'
  const first = (value === 'Better' ? better : worse.length ? worse : same)[0]!
  const counts = [worse.length ? `${worse.length} worse` : '', better.length ? `${better.length} better` : '', same.length ? `${same.length} the same` : ''].filter(Boolean).join(', ')
  return slot('Better or worse', value, ts.length > 1 ? `${counts}; ${first.note}` : first.note)
}

const health: ClassRule = {
  asks: 'whether it is at its goal',
  // One with no goal, or not read, is out of the sum; the page says how many.
  counts: w => (w.met == null ? null : { n: w.met ? 1 : 0, of: 1 }),
  reads: ({ n, of }, ws) => { const own = ws.filter(w => w.met != null), none = ws.filter(w => w.met === undefined && !w.dark).length; return { what: `${n} of ${of} at their goal${none ? `, ${none} ${none === 1 ? 'has' : 'have'} none` : ''}`, tone: graded(own.reduce((a, w) => a + voteOf(w), 0), own.length) } },
  share: ws => { const own = ws.filter(w => w.met != null); return own.length ? own.reduce((a, w) => a + voteOf(w), 0) / own.length : null },
  says: (ws, dom, _d, left) => {
    const w = furthest(ws)[0]
    if (w?.fault) return `${whose(w, dom)} is ${w.fault}.`
    return w?.met === false ? (w.wrong ? `${whose(w, dom)} is the furthest off: ${w.wrong}` : w.share ? `${whose(w, dom)} is the furthest off, at ${w.share.good} of ${w.share.of}.` : `${whose(w, dom)} is off its goal; how far is not measured.`) : ws.some(x => x.met) ? (left ? `Everything that was read is at its goal; ${left}.` : ws.some(x => x.met === null) ? 'Everything measured is at its goal.' : 'Everything is at its goal.') : ws.some(x => x.met === null) ? 'Nothing here was read.' : 'Nothing here has a goal yet.'
  },
  slots: (ws, dom, d) => {
    const agent = agentOf(dom, d)
    const w = furthest(ws)[0]!
    return [
      look(ws, worstRow, 'everything measured is at its goal'),
      moved(ws, d),
      w.met !== false && !w.fault ? agent('nothing is off its goal') : dom ? agent() : slot('Who moves it', nameOf(w.domain), 'no record says whether it is being fixed'),
    ]
  },
}

const build: ClassRule = {
  asks: 'how many are delivered, of how many',
  counts: w => (w.draw.as === 'round' ? { n: w.draw.rounds.reduce((n, r) => n + r.delivered, 0), of: w.draw.rounds.reduce((n, r) => n + r.total, 0) } : null),
  wants: w => { const r = w.draw.as === 'round' ? w.draw.rounds.find(x => !(x.delivered >= 0 && x.delivered <= x.total)) : undefined; return r ? `it says ${r.delivered} of ${r.total} are delivered` : null },
  reads: ({ n, of }, ws) => { const rs = roundsOf(ws), r = rs.length; return { what: `${n} of ${of} delivered${r ? ` in ${r === 1 ? 'the open round' : `${r} open rounds`}` : ''}` } },
  says: (ws, _dom, d) => {
    const rs = roundsOf(ws)
    if (!rs.length) return ws[0]!.say
    const late = rs.filter(r => r.lateMs).sort((a, b) => b.lateMs - a.lateMs)[0], dated = rs.every(r => d.rounds.has(r.line)), open = dated ? rs.filter(r => r.due == null && r.delivered < r.total).length : 0
    const left = rs.reduce((n, r) => n + r.total - r.delivered, 0)
    return [late ? `${late.label} is ${ago(late.lateMs / 1000)} past its date with ${late.total - late.delivered} left.` : dated ? `${left} left, none past its date.` : `${left} left.`, open ? `${plural(open, 'round')} ${open === 1 ? 'has' : 'have'} no date.` : ''].filter(Boolean).join(' ')
  },
  slots: (ws, dom, d) => {
    const agent = agentOf(dom, d)
    const rs = roundsOf(ws), late = rs.filter(r => r.lateMs).sort((a, b) => b.lateMs - a.lateMs)[0], open = rs.filter(r => d.rounds.has(r.line) && r.due == null && r.delivered < r.total).sort((a, b) => a.delivered / a.total - b.delivered / b.total)[0], over = rs.find(r => r.delivered >= r.total)
    // A domain's: its lines with a round going on, added up by day. Today is not over, so it is left out.
    const own = dom == null ? [read(d.lines)?.daily ?? []] : rs.flatMap(r => (d.rounds.get(r.line)?.daily ? [d.rounds.get(r.line)!.daily!] : []))
    const daily = new Map<string, number>()
    for (const x of own.flat() as { day: string; items_done?: number }[]) if (x.items_done != null) daily.set(x.day, (daily.get(x.day) ?? 0) + x.items_done)
    const [prev, last] = [...daily].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-3, -1).map(([at, items_done]) => ({ day: at, items_done }))
    const day = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    const none = (read(d.lines)?.lines ?? []).filter(l => !l.current_round).length
    return [
      look(ws, () => (late ? [`${late.label}, ${ago(late.lateMs / 1000)} late`, `${late.delivered} of ${late.total} delivered`] : worstRow(lookAt(ws)[0]!)), open ? `nothing is late; ${open.label} has no date` : rs.length ? 'every open round has a date ahead' : 'no round is open'),
      prev && last ? slot('Better or worse', last.items_done === prev.items_done ? 'As fast' : last.items_done > prev.items_done ? 'Faster' : 'Slower', `${last.items_done} done on ${day(last.day)}, ${prev.items_done} the day before`) : slot('Better or worse', null, 'no daily count of its own is kept'),
      dom ? agent(over ? 'its round is done and still open' : undefined) : over ? slot('Who moves it', over.label, 'its round is done and still open') : slot('Who moves it', plural(none, 'line'), 'have no round, so nothing there has a date'),
    ]
  },
}

const debt: ClassRule = {
  asks: 'how many are owed',
  counts: w => (w.draw.as === 'age' ? { n: w.draw.debts.length } : null),
  reads: ({ n }) => ({ what: n === 1 ? 'debt open' : 'debts open' }),
  says: (ws, dom) => {
    const xs = debtsOf(ws), old = xs.filter(x => (x.days ?? 0) > 30).length, oldest = Math.max(0, ...xs.map(x => x.days ?? 0))
    if (dom || !xs.length) return xs.length ? (old ? `${old === xs.length ? 'All' : `${old} of them`} ${old === 1 ? 'has' : 'have'} waited more than a month; the oldest ${oldest} days.` : `None has waited more than a month; the oldest ${oldest} days.`) : `${ws[0]!.value} ${ws[0]!.unit}; ${ws[0]!.say}`
    const top = mostOf(xs)
    return `${old} have waited more than a month${top ? `, and ${nameOf(top.domain)} owes ${top.own.length} of all` : ''}.`
  },
  slots: (ws, dom, d) => {
    const agent = agentOf(dom, d)
    const xs = debtsOf(ws), of = (s: string) => xs.filter(x => x.state === s).length, paying = of('在做'), sign = of('待你签收')
    const oldest = [...xs].sort((a, b) => (b.days ?? -1) - (a.days ?? -1))[0]
    return [
      look(ws, worstRow, oldest ? `nothing is in the red; the oldest, ${oldest.id}, has waited ${oldest.days ?? '–'} days` : 'nothing is in the red'),
      xs.length ? slot('Better or worse', `${xs.filter(x => x.days != null && x.days < 7).length} new this week`, 'how many were paid is not counted') : slot('Better or worse', null, 'no earlier count is kept'),
      paying ? slot('Who moves it', `${paying} ${paying === 1 ? 'is' : 'are'} being paid`, sign ? `${sign} more ${sign === 1 ? 'waits' : 'wait'} for you to sign off` : `${of('未开始')} not started`) : sign ? slot('Who moves it', 'You', `${sign} ${sign === 1 ? 'waits' : 'wait'} for you to sign off`) : agent(xs.length ? `${of('未开始')} not started` : undefined),
    ]
  },
}

/** Fewer judged than this in either week and the two shares say nothing about each other. */
const ENOUGH = 5
/** The audit's verdicts of this week beside those of the week before. */
function weekOnWeek(dom: string | null, d: ScopeData): Slot {
  const all = (read(d.verdicts)?.readings ?? []).filter(r => r.name === 'audit_conclusions')
  if (!d.verdicts?.ok || all.some(r => r.value == null)) return slot('Better or worse', null, 'the verdicts were not read')
  const rows = all.filter(r => (dom == null || domainOfSeat(r.labels?.line ?? '') === dom))
  const week = (of: 'value' | 'prev') => { const n = (...said: string[]) => rows.filter(r => said.includes((of === 'prev' ? r.prev_labels ?? r.labels : r.labels)?.verdict ?? '')).reduce((a, r) => a + (r[of] ?? 0), 0); return { met: n('达到'), of: n('达到', '部分', '没达到') } }
  const now = week('value'), was = week('prev'), few = (n: number) => (n ? `only ${n}` : 'nothing was')
  if (was.of < ENOUGH || now.of < ENOUGH) return slot('Better or worse', null, was.of < ENOUGH ? `${few(was.of)} judged the week before` : `${few(now.of)} judged this week`)
  const a = now.met * was.of, b = was.met * now.of
  return slot('Better or worse', a === b ? 'The same' : a > b ? 'Better' : 'Worse', `${now.met} of ${now.of} came true, ${was.met} of ${was.of} the week before`)
}

const history: ClassRule = {
  asks: 'how many came true, of how many judged',
  counts: w => (w.draw.as === 'verdicts' ? { n: w.draw.verdicts.filter(v => v.verdict === 'met').length, of: w.draw.verdicts.length } : null),
  reads: ({ n, of }) => ({ what: `${n} of ${of} judged this week came true`, tone: graded(n, of) }),
  says: ws => {
    const p = prodOf(ws), judged = sumOf(ws, 'verdicts').length
    const said = neverChecked(p)
    return p.unchecked ? (judged ? `The bigger hole: ${said.replace(/^At least/, 'at least')}` : said) : ws.find(w => w.tone)?.say ?? ws[0]!.say},
  slots: (ws, dom, d) => {
    const p = prodOf(ws), on = p.met + p.partly + p.booked + p.unchecked, miss = ws.flatMap(w => (w.draw.as === 'verdicts' ? w.draw.verdicts : [])).find(v => v.verdict === 'missed')
    const lines = (read(d.lines)?.lines ?? []).filter(l => dom == null || domainOfSeat(l.id) === dom).map(l => l.acceptance as { verify_overdue?: number; next_verify_due?: string | null } | undefined)
    const over = lines.reduce((n, a) => n + (a?.verify_overdue ?? 0), 0), next = lines.map(a => a?.next_verify_due).filter((x): x is string => !!x).sort()[0]
    return [
      look(ws, w => (w.draw.as === 'verdicts' && miss ? [miss.text, 'did not come true'] : worstRow(w)), p.unchecked ? `${p.unchecked} of ${on} on PROD were never checked` : on ? `${on} on PROD` : ''),
      weekOnWeek(dom, d),
      slot('Who moves it', 'Audit', over ? `${plural(over, 'check')} overdue${next ? `, the next due ${dayOf(next)}` : ''}` : next ? `next check due ${dayOf(next)}` : 'no check is booked'),
    ]},
}

/** A class with no rule of its own: each widget one. */
const plain = (kind: BandKind): ClassRule => ({
  asks: 'itself',
  counts: () => ({ n: 1 }),
  reads: ({ n }) => ({ what: n === 1 ? CLASS_BY_ID[kind].name : `${CLASS_BY_ID[kind].name} widgets` }),
  says: ws => ws[0]!.say,
  slots: (ws, dom, d) => [look(ws, worstRow, 'nothing here is wrong'), slot('Better or worse', null, 'no earlier value is kept'), agentOf(dom, d)()],
})

const RULES: Readonly<Record<string, ClassRule>> = { now, health, build, debt, history }
export const ruleOf = (kind: BandKind): ClassRule => RULES[kind] ?? plain(kind)

/** Why a widget does not stand: what the standard asks that it does not give; null: it is plugged in right. */
export function refusal(w: Widget): string | null {
  const rule = CLASS_BY_ID[w.kind] ? ruleOf(w.kind) : null
  if (!rule) return `no class is called ${String(w.kind)}`
  if (!w.id || !w.name || !w.say) return `it has no ${!w.id ? 'id' : !w.name ? 'name' : 'sentence'}`
  if (!SHAPES.includes(w.draw?.as) || (w.draw.as === 'own' && typeof w.draw.view !== 'function')) return 'it has no drawing'
  if (w.count === undefined && !rule.counts(w)) return `it does not say ${rule.asks}`
  return rule.wants?.(w) ?? null
}

/** What one widget counts for in its class: its own word, else its drawing's rows. */
export const countOf = (w: Widget): Count | null => (w.count !== undefined ? w.count : ruleOf(w.kind).counts(w))

/* ---------- how a page may be sorted ---------- */
/** domain: the domains' order, what is of several domains first (what a page starts with); the others by what a widget says. */
export type Sort = 'domain' | 'urgent' | 'goal'
export const SORTS: readonly { id: Sort; name: string }[] = [{ id: 'domain', name: 'The domain’s order' }, { id: 'urgent', name: 'Most urgent first' }, { id: 'goal', name: 'Furthest from goal first' }]
const tier = (w: Widget) => (w.stops?.length ? 0 : w.late ? 1 : w.fault ? 2 : w.tone === 'warn' ? 3 : w.met === null ? 5 : 4)
const near = (w: Widget) => { const c = countOf(w); return w.met === null ? 5 : w.draw.as === 'share' ? w.draw.good / w.draw.of : w.met != null ? shareAt(w) : c?.of ? c.n / c.of : 4 }
/** Where a widget goes under a sort, the lowest first; alike ones keep the domains' order. */
export const sortBy = (sort: Sort): ((w: Widget) => number) => (sort === 'urgent' ? tier : sort === 'goal' ? near : () => 0)
/** The one number of a class over any widgets of it: their counts added up; null: none of them is counted. */
export function totalOf(kind: BandKind, ws: readonly Widget[]): Total | null {
  const cs = ws.flatMap(w => countOf(w) ?? [])
  if (!cs.length) return null
  const n = cs.reduce((a, c) => a + c.n, 0), part = cs.some(c => c.of != null), of = cs.reduce((a, c) => a + (c.of ?? 0), 0)
  const own = ruleOf(kind).share, at = own ? own(ws) : part && of ? n / of : null
  if (own && at == null) return null
  const share = at != null ? { text: floored(at), unit: '%' } : { text: String(n) }
  return { count: part ? { n, of } : { n }, ...share, ...ruleOf(kind).reads({ n, of }, ws) }
}
/** The three words beside a class's page, whatever stands on it. */
export const slotsOf = (kind: BandKind, ws: readonly Widget[], dom: string | null, d: ScopeData): Slot[] =>
  (ws.length ? ruleOf(kind).slots(ws, dom, d) : [slot('Needs a look', 'Nothing', `no ${CLASS_BY_ID[kind].name} widget yet`), slot('Better or worse', null, 'nothing is counted here'), agentOf(dom, d)()])
