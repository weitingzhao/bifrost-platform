/*
 * The pages' side of the widgets: which there are, which a scope holds, and what they add up to. It names no widget: a
 * block with a class and a home domain is one (the registry), and stands on its domain's page and in the lobby by that
 * alone. A class has one counting rule, run over counts and never over percentages, so a domain's number is its share
 * of the lobby's; what no domain owns counts in the lobby alone. A read that is missing is said, never counted as none.
 */

import { CLASS_BY_ID, CLASS_IDS, UI_BLOCKS, UI_PRESETS, pageLine, type BandKind, type RegisteredBlock } from './blockRegistry'
import { isPlanCard, isSummaryWidget } from './briefSpec'
import { presetAddress } from './lobby'
import type { Scope } from './scope'
import { DOMAINS, DOMAIN_BY_ID, domainOfSeat } from './scopeDomains'
import { cardWidget } from './widgets/card'
import { type Slot, type Total, ruled, stood as shown, countOf, refusal, ruleOf, slot, slotsOf, totalOf } from './scopeClasses'
import { trustOf, trusted } from './trust'
import { type ScopeData, type Tone, type Widget, type WidgetModule, byDomain, inRed, nameOf } from './widgets/widget'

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

/** The pages that are no domain's (a Board, what is owed), for the domain chosen; none when all are. */
export const boardsOf = (dom: string | null): { name: string; href: string }[] => {
  const line = dom && domainLine(dom)
  return line ? UI_PRESETS.filter(p => !DOMAINS.some(d => d.preset === p.id)).map(p => ({ name: p.name, href: presetAddress(p, line) })) : []
}

const MODULES = new Map<string, WidgetModule>()
/** The widgets' own modules, put in by whoever can find their files: the page (widgetModules.ts) and get_brief (agentText.ts). */
export const plugIn = (modules: readonly WidgetModule[]): void => { for (const m of modules) MODULES.set(m.block, m) }

/** The blocks a widget is drawn from, its own first. */
export const blocksOf = (id: string): string[] => [id, ...(MODULES.get(id)?.with ?? [])]
/** The blocks whose cards a domain's widgets are drawn from. */
export const cardIdsOf = (dom: string | null): string[] => [...new Set(WIDGET_BLOCKS.filter(b => homeOf(b) === dom).flatMap(b => blocksOf(b.id)))]

/** A block whose widget is not there: of a domain, or of any that its rows belong to. */
type Missing = { id: string; home: string | null; split: boolean }
/** A class's widgets: whole, as the lobby shows them, and by domain. reading: the blocks that have not answered; dark:
 *  those that could not be read, why: the first one's reason. */
export type Kept = { whole: Widget[]; parts: Widget[]; reading: Missing[]; dark: Missing[]; why: string | null; refused: { name: string; why: string }[]; spare: Widget[] }
export type Widgets = Record<BandKind, Kept>
export function widgetsOf(d: ScopeData, blocks: readonly RegisteredBlock[] = WIDGET_BLOCKS, modules: ReadonlyMap<string, WidgetModule> = MODULES): Widgets {
  const stood = (w: Widget, b: RegisteredBlock) => { const s = ruled(w, b); return shown(trusted(s, trustOf(s, b, d))) }
  const out = Object.fromEntries(CLASS_IDS.map(k => [k, { whole: [], parts: [], reading: [], dark: [], why: null, refused: [], spare: [] } as Kept])) as Widgets
  for (const b of blocks) {
    const k = out[b.class!], card = d.cards.get(b.id), why = d.dark.get(b.id)
    const m = modules.get(b.id), home = homeOf(b)
    const put = (w: Widget, ...to: Widget[][]) => { const no = refusal(w); if (!no) for (const list of to) list.push(w); else if (to.includes(k.whole)) k.refused.push({ name: w.name || b.id, why: no }) }
    const made = !m ? (card ? cardWidget(card, b.class!, home) : undefined) : 'make' in m ? m.make(d, card) : m.rows(d, card)
    const at = (w: Widget): Widget => stood({ ...w, id: b.id, domain: home }, b)
    const missing = { id: b.id, home, split: !!m && 'of' in m }
    const gone = made === undefined ? why : typeof made === 'string' ? made : undefined
    if (gone != null) { k.why ??= gone; k.dark.push(missing) }
    else if (made === undefined) k.reading.push(missing)
    else if (typeof made === 'string') continue
    else if (!Array.isArray(made)) put(at(made), k.whole, k.parts)
    else if (made.length && m && 'of' in m) {
      put(stood({ ...m.of(made, d, null), id: b.id, domain: null, split: true }, b), k.whole)
      for (const [domain, own] of byDomain(made as { domain: string | null }[])) put(stood({ ...m.of(own, d, domain), id: b.id, domain, split: true }, b), k.parts)
    }
  }
  for (const b of SPARE_BLOCKS) {
    const card = d.cards.get(b.id), why = d.dark.get(b.id)
    if (card) out[b.class].spare.push({ ...stood(cardWidget(card, b.class, homeOf(b)), b), count: null })
    else if (why && d.spare?.includes(b.id)) out[b.class].spare.push({ ...waiting(b), unit: 'not read', say: why })
  }
  return out
}

/** A widget a person put on a page, until its block is read. */
export const waiting = (b: RegisteredBlock): Widget => ({ id: b.id, kind: b.class!, domain: homeOf(b), name: b.tab ?? b.name, value: '–', unit: '', say: 'Reading it now.', count: null, draw: { as: 'word' } })

const PLACE = new Map(DOMAINS.map((d, i) => [d.id, i]))
const place = (w: Widget) => (w.split ? -1 : w.domain == null ? DOMAINS.length : PLACE.get(w.domain) ?? DOMAINS.length)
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
export function pageOf(all: Widgets, scope: Scope, d: ScopeData, order: readonly string[] = []): PageView {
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
