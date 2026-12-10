/*
 * The pages' side of the widgets: which there are, which a scope holds, and what they add up to. It names no widget:
 * one plugged in with a class and a home domain (host.ts) stands on its domain's page and in the lobby by that alone. A class has one counting rule, run over counts and never over percentages, so a domain's number is its share
 * of the lobby's; what no domain owns counts in the lobby alone. A read that is missing is said, never counted as none.
 */

import { type BandKind, CLASS_BY_ID, CLASS_IDS } from './classes'
import { DOMAINS, type Plug, PLUGS, SPARES } from './host'
import type { Scope } from './scope'
import { type Slot, type Total, ruled, stood as shown, countOf, refusal, ruleOf, slot, slotsOf, totalOf } from './scopeClasses'
import { trustOf, trusted } from './trust'
import { type Data, type Tone, type Widget, byDomain, inRed, inWords, nameOf, upTo } from './widget'

/** A widget that is not there: of a domain, or of any that its rows belong to. */
type Missing = { id: string; home: string | null; split: boolean; /** Why it was not read. */ why?: string }
/** A class's widgets: whole, as the lobby shows them, and by domain. reading: those that have not answered; dark:
 *  those that could not be read, why: the first one's reason. */
export type Kept = { whole: Widget[]; parts: Widget[]; reading: Missing[]; dark: Missing[]; why: string | null; refused: { id: string; name: string; why: string }[]; spare: Widget[] }
export type Widgets = Record<BandKind, Kept>
export function widgetsOf(d: Data, plugs: readonly Plug[] = PLUGS, spares: readonly Plug[] = SPARES): Widgets {
  const stood = (w: Widget, p: Plug) => { const s = ruled(partly(dated(w, d.now)), p); return shown(trusted(s, trustOf(s, p, d))) }
  const out = Object.fromEntries(CLASS_IDS.map(k => [k, { whole: [], parts: [], reading: [], dark: [], why: null, refused: [], spare: [] } as Kept])) as Widgets
  for (const p of plugs) {
    const k = out[p.class], { id, home } = p
    const put = (w: Widget, ...to: Widget[][]) => { const no = refusal(w); if (!no) for (const list of to) list.push(w); else if (to.includes(k.whole)) k.refused.push({ id, name: w.name || id, why: no }) }
    const made = p.make(d), missing = { id, home, split: !!p.split }
    if (made === undefined) k.reading.push(missing)
    else if (typeof made === 'string') { k.why ??= made; k.dark.push({ ...missing, why: made }) }
    else if (!('rows' in made && 'of' in made)) put(stood({ ...made as Widget, id, domain: home }, p), k.whole, k.parts)
    else if (made.rows.length) {
      put(stood({ ...made.of(made.rows as never[], null), id, domain: null, split: true }, p), k.whole)
      for (const [domain, own] of byDomain(made.rows)) put(stood({ ...made.of(own as never[], domain), id, domain, split: true }, p), k.parts)
    }
  }
  for (const p of spares) {
    const made = p.make(d), to = out[p.class].spare
    if (typeof made === 'string') { if (d.spare?.includes(p.id)) to.push({ ...waiting(p), unit: 'not read', say: made }) }
    else if (made && !('of' in made)) to.push({ ...stood(made, p), count: null })
  }
  return out
}

/** How long after its number was so a widget says up to when it is. */
const OLD = 10 * 60_000
/** A widget whose number is of before it was read, saying up to when. */
function dated(w: Widget, now: number): Widget {
  if (w.upTo === undefined || now - w.upTo <= OLD) return w
  const at = upTo(w.upTo, now), to = `To ${at}: `
  return { ...w, to: `to ${at}`, say: `${to}${w.say}`, ...(w.whole ? { whole: `${to}${w.whole}` } : {}) }
}

/** A widget some of whose reads did not answer. That it found nothing is not known then; what it found is the least there is. */
function partly(w: Widget): Widget {
  if (!w.unread?.length || w.dark) return w
  const all = [...new Set(w.unread)], what = all.length > 3 ? `${all.slice(0, 2).join(', ')} and ${all.length - 2} more` : all.join(', ')
  if (w.kind !== 'health' && /^0(?![\d.])/.test(w.value)) return inWords({ ...w, dark: true, value: '–', unit: 'not read', say: `Not read: ${what}.`, whole: undefined, count: null, tone: undefined, stops: undefined } as unknown as Widget)
  const not = `Not all of it was read (${what}). `
  return { ...w, say: `${not}${w.say}`, ...(w.whole ? { whole: `${not}${w.whole}` } : {}) }
}

/** A widget a person put on a page, until it is read. */
export const waiting = (p: Plug): Widget => inWords({ id: p.id, kind: p.class, domain: p.home, name: p.tab ?? p.name, value: '–', unit: '', say: 'Reading it now.', count: null })

const place = (w: Widget) => { const i = DOMAINS.findIndex(d => d.id === w.domain); return w.split ? -1 : i < 0 ? DOMAINS.length : i }
/** The widgets of a class in a scope: those of several domains first, then domain by domain, each in its registry's order. */
export const pick = (all: Widgets, { kind, dom }: Pick<Scope, 'kind' | 'dom'>): Widget[] => (dom == null ? all[kind].whole : all[kind].parts.filter(w => w.domain === dom)).map((w, i) => ({ w, i })).sort((a, b) => place(a.w) - place(b.w) || a.i - b.i).map(x => x.w)

/** A widget that a person put on a page it does not belong to: this domain's part of it, else all of it. It is shown and not counted. */
export function guest(all: Widgets, id: string, dom: string | null): Widget | undefined {
  const spare = CLASS_IDS.flatMap(k => all[k].spare).find(w => w.id === id)
  if (spare) return spare
  const kind = CLASS_IDS.find(k => all[k].whole.some(w => w.id === id))
  return kind && ((dom ? all[kind].parts.find(w => w.id === id && w.domain === dom) : undefined) ?? all[kind].whole.find(w => w.id === id))
}

/** The widgets picked out of a page, or every one when none of them is there. */
export const chosen = <T extends { id: string }>(ws: readonly T[], only: readonly string[] | undefined): readonly T[] => { const own = only ? ws.filter(w => only.includes(w.id)) : []; return own.length ? own : ws }

/** These widgets alone, as if there were no other: what a page a person made counts. */
export function within(all: Widgets, ids: readonly string[]): Widgets {
  const of = <T extends { id: string }>(xs: readonly T[]) => xs.filter(x => ids.includes(x.id))
  return Object.fromEntries(CLASS_IDS.map(k => [k, { ...all[k], whole: of(all[k].whole), parts: of(all[k].parts), reading: of(all[k].reading), dark: of(all[k].dark), refused: [] } as Kept])) as Widgets
}

/** A class's number in a scope, over the widgets picked when some are. What is still being read is said to be, and
 *  nothing is called good while some of it is not read. */
export type Counted = { ws: readonly Widget[]; total: Total | null; /** Something of it is in the red, counted or not. */ red: boolean; reading: number; dark: number; /** What of it is not read yet, in words. */ left: string }
export function numberOf(all: Widgets, kind: BandKind, dom: string | null, only?: readonly string[]): Counted {
  const of = pick(all, { kind, dom }), ws = chosen(of, only), t = totalOf(kind, ws)
  const here = (x: Missing) => (dom == null || x.split || x.home === dom) && (ws === of || only!.includes(x.id))
  const reading = all[kind].reading.filter(here).length, dark = all[kind].dark.filter(here).length + ws.filter(w => w.dark).length
  const what = [reading ? `${reading} still being read` : '', dark ? `${dark} not read` : ''].filter(Boolean).join(', ')
  return { ws, red: ws.some(inRed), reading, dark, left: what, total: t && what ? { ...t, what: `${t.what}, ${what}`, ...(t.tone === 'ok' ? { tone: undefined } : {}) } as Total : t }
}

/** What a narrowed number is a part of, each step out from it: the domain's, then everything's. tab: the last one alone. */
export function widerThan(all: Widgets, kind: BandKind, dom: string | null, only?: readonly string[]): { wide?: string; tab?: string } {
  const own = numberOf(all, kind, dom, only), steps: string[] = []
  let last = own
  const step = (name: string, n: Counted) => { if (n.total && !n.reading && last.total && JSON.stringify(n.total.count) !== JSON.stringify(last.total.count)) { steps.push(`${name} ${textOf(n.total)}`); last = n } }
  if (dom != null && own.ws.length < numberOf(all, kind, dom).ws.length) step(nameOf(dom), numberOf(all, kind, dom))
  if (dom != null || own.ws.length < all[kind].whole.length) step('all', numberOf(all, kind, null))
  return own.total && steps.length ? { wide: steps.join(' · '), tab: steps.at(-1)! } : {}
}

/** Nothing to look at is of what was read alone. */
export const lookLeft = (slots: Slot[], left: string): Slot[] => (left ? slots.map(s => (s.head === 'Needs a look' && s.value === 'Nothing' ? { ...s, note: `of what was read; ${left}` } : s)) : slots)
export const textOf = (t: Total | null) => (t ? `${t.text}${t.unit ?? ''}` : '–')

/* ---------- a page: what stands in the frame ---------- */
export type PageView = { reading: boolean; why: string | null; /** Some of what the number counts is still being read. */ partial?: boolean; big: string; /** The class's number over everything, where the page shows part of it. */ wide?: string; unit?: string; tone?: Tone; what: string; say: string; slots: Slot[]; widgets: Widget[]; refused: { name: string; why: string }[] }

/** The page at a scope: the frame's words, the widgets to draw; order: the order they are shown in. */
export function pageOf(all: Widgets, scope: Scope, d: Data, order: readonly string[] = []): PageView {
  const { kind, dom, only } = scope
  const spot = (w: Widget) => { const i = order.indexOf(w.id); return i < 0 ? Infinity : i }
  const num = numberOf(all, kind, dom, only)
  const here = num.ws.map((w, i) => ({ w, i, at: spot(w) })).sort((a, b) => (a.at === b.at ? a.i - b.i : a.at - b.at)).map(x => x.w)
  const { why } = all[kind], reading = num.reading > 0, t = num.total
  const wide = t ? widerThan(all, kind, dom, only) : {}
  const frame = { slots: lookLeft(slotsOf(kind, here, dom, d), num.left), refused: dom == null ? all[kind].refused : [] }
  if (reading && !here.some(w => countOf(w))) return { ...frame, reading: true, why: null, big: '–', what: 'Reading the system', say: '', slots: frame.slots.map(s => slot(s.head, null, '')), widgets: here }
  if (why && !all[kind].whole.length) return { ...frame, reading: false, why, big: '–', what: 'not read', say: why, slots: frame.slots.map(s => slot(s.head, null, why)), widgets: [] }
  const name = CLASS_BY_ID[kind].name
  if (!here.length) return { ...frame, reading: false, why: null, big: '–', what: 'nothing yet', say: `${dom ? nameOf(dom) : 'No domain'} has nothing under ${name} yet.`, widgets: [] }
  if (!t) return { ...frame, reading: false, why: null, big: kind === 'health' || here.some(w => w.dark) ? '–' : '', what: here.some(w => w.dark) ? 'not read' : kind === 'health' ? 'no goal set' : 'Not counted', say: here.length === 1 ? here[0]!.say : ruleOf(kind).says(here, dom, d, num.left), widgets: here }
  return { ...frame, ...wide, ...(reading ? { partial: true } : {}), reading: false, why: null, big: t.text, ...(t.unit ? { unit: t.unit } : {}), ...(t.tone ? { tone: t.tone } : {}), what: t.what, say: ruleOf(kind).says(here, dom, d, num.left), widgets: here }
}
