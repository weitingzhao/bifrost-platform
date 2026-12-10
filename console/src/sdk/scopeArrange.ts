import { type BriefPageDef, isGroupKey } from './pageShape'
import { type Arrangement, type Target, addGroup, arrangementOf, moveTo, setGroup, takeOff, widgetsOf as idsOf } from './arrangement'
import type { Sort } from './scopeClasses'
import type { Scope } from './scope'

/*
 * How a person arranged a page (a class in a scope): an order with groups, what they took off, and a sort if they chose
 * one. It says what is shown and where, never what is counted. A widget the arrangement does not know is new and comes
 * last, so what was taken off is kept as taken off. Worked out here, apart from the page, to be tested without one.
 */

/** The key a person's arrangement of a page is kept under (agentrt brief pages): its class and its scope. */
export const pageKey = ({ kind, dom, own }: Pick<Scope, 'kind' | 'dom' | 'own'>): string => own ?? `${kind}-${dom ?? 'all'}`

/** A page as it is shown: its places in order, and whose order that is ('own': the person's). */
export type Laid = { a: Arrangement; off: string[]; by: Sort | 'own' }

/** The page's places with no sort over them: what a change that is not a sort is made to, so the person's own order is kept under it. */
export const unsorted = (d: BriefPageDef | undefined): BriefPageDef | undefined => { if (!d?.sort) return d; const { sort: _, ...rest } = d; return rest }
const SORTED: readonly string[] = ['domain', 'urgent', 'goal']
const sortOf = (d: BriefPageDef | undefined): Sort | null => (d?.sort && SORTED.includes(d.sort) ? (d.sort as Sort) : null)

/** ids: the page's widgets in the domains' order. rank: where a widget goes under a sort; null: it is not on the page now. */
export function laidOut(def: BriefPageDef | undefined, ids: readonly string[], rank: (sort: Sort, id: string) => number | null): Laid {
  if (!def) return { a: { order: [...ids], groups: {} }, off: [], by: 'domain' }
  const off = def.off ?? [], kept = arrangementOf(def, [])
  const a: Arrangement = { order: kept.order.filter(x => !off.includes(x)), groups: Object.fromEntries(Object.entries(kept.groups).map(([k, g]) => [k, { ...g, blocks: g.blocks.filter(b => !off.includes(b)) }])) }
  const known = new Set(idsOf(a))
  a.order.push(...ids.filter(x => !known.has(x) && !off.includes(x)))
  const sort = sortOf(def)
  if (!sort) return { a, off, by: 'own' }
  const at = (id: string): [number, number] => { const i = ids.indexOf(id); return [rank(sort, id) ?? Infinity, i < 0 ? Infinity : i] }
  const less = (x: [number, number], y: [number, number]) => (x[0] === y[0] ? (x[1] === y[1] ? 0 : x[1] - y[1]) : x[0] - y[0])
  // A group goes where its first widget would.
  for (const g of Object.values(a.groups)) g.blocks.sort((x, y) => less(at(x), at(y)))
  const spot = (id: string): [number, number] => (isGroupKey(id) ? (a.groups[id]?.blocks.map(at).sort(less)[0] ?? [Infinity, Infinity]) : at(id))
  return { a: { order: a.order.map(id => ({ id, s: spot(id) })).sort((x, y) => less(x.s, y.s)).map(x => x.id), groups: a.groups }, off, by: sort }
}

const def = (a: Arrangement, off: readonly string[], sort: Sort | null | undefined): BriefPageDef => ({ blocks: a.order, ...(Object.keys(a.groups).length ? { groups: a.groups } : {}), ...(off.length ? { off: [...off] } : {}), ...(sort ? { sort } : {}) })
/** The sort a change that moves nothing leaves in force: the one the person chose. */
const keptSort = (was: BriefPageDef | undefined) => sortOf(was)

/** Each change a person makes, as the page kept after it. Moving or grouping makes the order their own. */
export const moved = (l: Laid, id: string, t: Target): BriefPageDef => def(moveTo(l.a, id, t), l.off, null)
export const grouped = (l: Laid): BriefPageDef => def(addGroup(l.a).a, l.off, null)
export const groupSet = (l: Laid, was: BriefPageDef | undefined, key: string, change: { title?: string; size?: 'L' | 'XL' }): BriefPageDef => def(setGroup(l.a, key, change), l.off, keptSort(was))
export const takenOff = (l: Laid, was: BriefPageDef | undefined, id: string): BriefPageDef => def(takeOff(l.a, id), isGroupKey(id) || l.off.includes(id) ? l.off : [...l.off, id], keptSort(was))
/** Put on: at the end; one that was taken off is so no more. */
export const putOn = (l: Laid, was: BriefPageDef | undefined, id: string): BriefPageDef => def(idsOf(l.a).includes(id) ? l.a : { ...l.a, order: [...l.a.order, id] }, l.off.filter(x => x !== id), keptSort(was))
/** Sorted; own: back to the order kept before the sort. */
export const sorted = (l: Laid, was: BriefPageDef | undefined, by: Sort | 'own'): BriefPageDef => (by === 'own' ? def(was ? arrangementOf(was, []) : l.a, l.off, null) : { ...def(was ? { order: was.blocks, groups: was.groups ?? {} } : l.a, l.off, by) })
/** An agent's proposal as a page kept: what it leaves out of the page's own widgets is taken off. */
export const proposedDef = (p: BriefPageDef, ids: readonly string[]): BriefPageDef => { const a = arrangementOf(p, []), on = new Set(idsOf(a)); return def(a, ids.filter(x => !on.has(x)), null) }
