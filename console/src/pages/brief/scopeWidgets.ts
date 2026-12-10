/*
 * The pages' side of the widgets: which there are, which a scope holds, and what they add up to. It names no widget: a
 * block with a class and a home domain is one (the registry), and stands on its domain's page and in the lobby by that
 * alone. A class has one counting rule, run over counts and never over percentages, so a domain's number is its share
 * of the lobby's; what no domain owns counts in the lobby alone. A read that is missing is said, never counted as none.
 */

import { CLASS_BY_ID, CLASS_IDS, UI_BLOCKS, UI_PRESETS, pageLine, type BandKind, type RegisteredBlock } from './blockRegistry'
import { isPlanCard, isSummaryWidget } from './briefSpec'
import type { Scope } from './scope'
import { DOMAINS, DOMAIN_BY_ID, domainOfSeat } from './scopeDomains'
import { cardWidget } from './widgets/card'
import { type Slot, type Total, countOf, refusal, ruleOf, slot, slotsOf, totalOf } from './scopeClasses'
import { type ScopeData, type Tone, type Widget, type WidgetModule, byDomain, nameOf } from './widgets/widget'

/** A block's home domain: the one it is counted in; null: none, so it counts in the lobby alone. */
export const homeOf = (b: RegisteredBlock): string | null => (b.home !== undefined ? b.home : domainOfSeat(b.line))
/** Every block that is a widget: of a class, not a scene nor a part of another block's page, and no reason given not to. */
export const WIDGET_BLOCKS: readonly RegisteredBlock[] = UI_BLOCKS.filter(b => b.class && b.kind === 'block' && b.product === 'brief' && !b.no_widget && (b.home === null || !b.no_summary))
const COUNTED: ReadonlySet<string> = new Set(WIDGET_BLOCKS.map(b => b.id))
/** The other blocks a person may still find and put on a page: shown there, and counted nowhere. One that reads a line's
 *  plan (line) needs a page that has a line. */
export const SPARE_BLOCKS: readonly (RegisteredBlock & { class: BandKind; plan: boolean })[] = UI_BLOCKS.flatMap(b => (b.class && b.kind === 'block' && !COUNTED.has(b.id) && isSummaryWidget(b.id) ? [{ ...b, class: b.class, plan: isPlanCard(b.id) }] : []))
/** The line a domain's blocks are read for. */
export const domainLine = (dom: string): string | null => {
  const d = DOMAIN_BY_ID.get(dom)!, p = UI_PRESETS.find(x => x.id === d.preset)
  return (p && pageLine(p)) ?? d.seats.find(s => !s.endsWith('*')) ?? null
}


const MODULES: ReadonlyMap<string, WidgetModule> = new Map(Object.values(import.meta.glob<{ default: WidgetModule }>('./widgets/*.widget.ts', { eager: true })).map(m => [m.default.block, m.default]))

/** The blocks a widget is drawn from, its own first. */
export const blocksOf = (id: string): string[] => [id, ...(MODULES.get(id)?.with ?? [])]
/** The blocks whose cards a domain's widgets are drawn from. */
export const cardIdsOf = (dom: string | null): string[] => [...new Set(WIDGET_BLOCKS.filter(b => homeOf(b) === dom).flatMap(b => blocksOf(b.id)))]

/** A class's widgets: whole, as the lobby shows them, and by domain. reading: the homes of the blocks that have not answered; why: the first that
 *  could not be read. */
export type Kept = { whole: Widget[]; parts: Widget[]; reading: (string | null)[]; why: string | null; refused: { name: string; why: string }[]; spare: Widget[] }
export type Widgets = Record<BandKind, Kept>
export function widgetsOf(d: ScopeData, blocks: readonly RegisteredBlock[] = WIDGET_BLOCKS, modules: ReadonlyMap<string, WidgetModule> = MODULES): Widgets {
  const out = Object.fromEntries(CLASS_IDS.map(k => [k, { whole: [], parts: [], reading: [], why: null, refused: [], spare: [] } as Kept])) as Widgets
  for (const b of blocks) {
    const k = out[b.class!], card = d.cards.get(b.id), why = d.dark.get(b.id)
    const m = modules.get(b.id), home = homeOf(b)
    const put = (w: Widget, ...to: Widget[][]) => { const no = refusal(w); if (!no) for (const list of to) list.push(w); else if (to.includes(k.whole)) k.refused.push({ name: w.name || b.id, why: no }) }
    const made = !m ? (card ? cardWidget(card, b.class!, home) : undefined) : 'make' in m ? m.make(d, card) : m.rows(d, card)
    const at = (w: Widget): Widget => ({ ...w, id: b.id, domain: home })
    if (made === undefined) { if (why == null) k.reading.push(home); else k.why ??= why }
    else if (typeof made === 'string') k.why ??= made
    else if (!Array.isArray(made)) put(at(made), k.whole, k.parts)
    else if (made.length && m && 'of' in m) {
      put({ ...m.of(made, d, null), id: b.id, domain: null, split: true }, k.whole)
      for (const [domain, own] of byDomain(made as { domain: string | null }[])) put({ ...m.of(own, d, domain), id: b.id, domain, split: true }, k.parts)
    }
  }
  for (const b of SPARE_BLOCKS) {
    const card = d.cards.get(b.id), why = d.dark.get(b.id)
    if (card) out[b.class].spare.push({ ...cardWidget(card, b.class, homeOf(b)), count: null })
    else if (why && d.spare?.includes(b.id)) out[b.class].spare.push({ ...waiting(b), unit: 'not read', say: why })
  }
  return out
}

/** A widget a person put on a page, until its block is read. */
export const waiting = (b: RegisteredBlock): Widget => ({ id: b.id, kind: b.class!, domain: homeOf(b), name: b.tab ?? b.name, value: '–', unit: '', say: 'Reading it now.', count: null, draw: { as: 'word' } })

const PLACE = new Map(DOMAINS.map((d, i) => [d.id, i]))
const place = (w: Widget) => (w.split ? -1 : w.domain == null ? DOMAINS.length : PLACE.get(w.domain) ?? DOMAINS.length)
/** The widgets of a class in a scope: those of several domains first, then domain by domain, each in its registry's order. */
export const pick = (all: Widgets, { kind, dom, wid }: Scope): Widget[] => (dom == null ? all[kind].whole : all[kind].parts.filter(w => w.domain === dom)).filter(w => wid == null || w.id === wid).map((w, i) => ({ w, i })).sort((a, b) => place(a.w) - place(b.w) || a.i - b.i).map(x => x.w)

/** A widget that a person put on a page it does not belong to: this domain's part of it, else all of it. It is shown and not counted. */
export function guest(all: Widgets, id: string, dom: string | null): Widget | undefined {
  const spare = CLASS_IDS.flatMap(k => all[k].spare).find(w => w.id === id)
  if (spare) return spare
  const kind = CLASS_IDS.find(k => all[k].whole.some(w => w.id === id))
  return kind && ((dom ? all[kind].parts.find(w => w.id === id && w.domain === dom) : undefined) ?? all[kind].whole.find(w => w.id === id))
}

export const textOf = (t: Total | null) => (t ? `${t.text}${t.unit ?? ''}` : '–')

/* ---------- a page: what stands in the frame ---------- */
export type Door = { id: string; name: string; value: string; tone?: Tone; to: Scope; on: boolean; none?: boolean }
export type PageView = { reading: boolean; why: string | null; big: string; unit?: string; tone?: Tone; what: string; say: string; doors: Door[]; stray: string | null; slots: Slot[]; widgets: Widget[]; refused: { name: string; why: string }[] }

/** The page at a scope: the frame's words, the ways one level down, the widgets to draw; order: the order they are shown in. */
export function pageOf(all: Widgets, scope: Scope, d: ScopeData, order: readonly string[] = []): PageView {
  const { kind, dom, wid } = scope
  const spot = (w: Widget) => { const i = order.indexOf(w.id); return i < 0 ? Infinity : i }
  const here = pick(all, { kind, dom, wid: null }).map((w, i) => ({ w, i, at: spot(w) })).sort((a, b) => (a.at === b.at ? a.i - b.i : a.at - b.at)).map(x => x.w), one = wid ? here.find(w => w.id === wid) : undefined
  const { why } = all[kind], reading = all[kind].reading.some(h => h == null || dom == null || h === dom)
  const t = totalOf(kind, here)
  const domSlots = slotsOf(kind, one ? [one] : here, dom, d)
  const doors: Door[] = dom == null
    ? [{ id: 'all', name: 'All', value: '', to: { kind, dom: null, wid: null }, on: true }, ...DOMAINS.map(x => { const own = pick(all, { kind, dom: x.id, wid: null }), n = totalOf(kind, own); return { id: x.id, name: x.name, value: n ? textOf(n) : '', ...(n?.wrong && n.tone === 'bad' ? { tone: 'bad' as const } : {}), to: { kind, dom: x.id, wid: null }, on: false, none: !own.length } })]
    : [{ id: 'all', name: `All of ${nameOf(dom)}`, value: '', to: { kind, dom, wid: null }, on: !one }, ...here.map(w => ({ id: w.id, name: w.name, value: w.value, ...(w.tone === 'bad' ? { tone: w.tone } : {}), to: { kind, dom, wid: w.id }, on: w.id === wid }))]
  const loose = dom == null ? totalOf(kind, all[kind].parts.filter(w => w.domain == null)) : null
  const stray = loose && (loose.count.of ?? loose.count.n) ? textOf(loose) : null
  const frame = { doors, stray, slots: domSlots, refused: dom == null ? all[kind].refused : [] }
  if (one) return { ...frame, reading: false, why: null, big: one.value.replace(/%$/, ''), ...(one.value.endsWith('%') ? { unit: '%' } : {}), ...(one.tone ? { tone: one.tone } : one.met ? { tone: 'ok' as const } : {}), what: one.unit || one.name, say: one.say.replace(/^[a-z](?=[a-z]* )/, x => (kind === 'now' ? x : x.toUpperCase())), widgets: [one] }
  if (reading && !here.some(w => countOf(w))) return { ...frame, reading: true, why: null, big: '–', what: 'Reading the system', say: '', slots: frame.slots.map(s => slot(s.head, null, '')), widgets: here }
  if (why && !all[kind].whole.length) return { ...frame, reading: false, why, big: '–', what: 'not read', say: why, slots: frame.slots.map(s => slot(s.head, null, why)), widgets: [] }
  const name = CLASS_BY_ID[kind].name
  if (!here.length) return { ...frame, reading: false, why: null, big: '–', what: 'nothing yet', say: `${dom ? nameOf(dom) : 'No domain'} has nothing under ${name} yet.`, widgets: [] }
  if (!t) return { ...frame, reading: false, why: null, big: '–', what: 'not counted', say: ruleOf(kind).says(here, dom, d), widgets: here }
  return { ...frame, reading: false, why: null, big: t.text, ...(t.unit ? { unit: t.unit } : {}), ...(t.tone ? { tone: t.tone } : {}), what: t.what, say: ruleOf(kind).says(here, dom, d), widgets: here }
}
