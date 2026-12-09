import { type BriefGroup, type BriefPageDef, isGroupKey } from '../../api/briefPageShape'

/*
 * A summary's arrangement (BRIEF-SPEC 5f, 5i): its places in order, each a widget or a group, and the groups' widgets.
 * A widget is in one place only. Moving, taking off, grouping and ungrouping are worked out here, apart from the page,
 * so they are tested without a browser.
 */

export type Arrangement = { order: string[]; groups: Record<string, BriefGroup> }

/** Where a dragged widget or group goes: before or after a place (a widget anywhere, or a group), or into a group. */
export type Target = { to: string; after: boolean } | { into: string }

/** The arrangement a page keeps, else the default list with no group. */
export function arrangementOf(def: BriefPageDef | undefined, fallback: readonly string[]): Arrangement {
  if (!def) return { order: [...fallback], groups: {} }
  const groups = def.groups ?? {}
  return { order: def.blocks.filter(b => !isGroupKey(b) || b in groups), groups }
}

/** Every widget in reading order: a group's widgets where the group stands. */
export function widgetsOf(a: Arrangement): string[] {
  return a.order.flatMap(id => (isGroupKey(id) ? a.groups[id]?.blocks ?? [] : [id]))
}

/** The group a widget is in, if any. */
export function groupOf(a: Arrangement, id: string): string | null {
  for (const [g, d] of Object.entries(a.groups)) if (d.blocks.includes(id)) return g
  return null
}

const copy = (a: Arrangement): Arrangement => ({ order: [...a.order], groups: Object.fromEntries(Object.entries(a.groups).map(([k, g]) => [k, { ...g, blocks: [...g.blocks] }])) })

/** a without id in any place (a group taken off goes with its widgets: ungroup keeps them). */
function without(a: Arrangement, id: string): Arrangement {
  const out = copy(a)
  out.order = out.order.filter(x => x !== id)
  for (const g of Object.values(out.groups)) g.blocks = g.blocks.filter(x => x !== id)
  return out
}

/** a with id moved to t; a group goes only among the page's places, never into a group. Unchanged when t names id
 *  itself or a place that is not there. */
export function moveTo(a: Arrangement, id: string, t: Target): Arrangement {
  if ('into' in t) {
    if (isGroupKey(id) || !(t.into in a.groups) || a.groups[t.into]!.blocks.includes(id)) return a
    const out = without(a, id)
    out.groups[t.into]!.blocks.push(id)
    return out
  }
  if (t.to === id) return a
  const host = a.order.includes(t.to) ? null : groupOf(a, t.to)
  if (!a.order.includes(t.to) && host == null) return a
  if (isGroupKey(id) && host != null) return a
  const out = without(a, id)
  const list = host == null ? out.order : out.groups[host]!.blocks
  const at = list.indexOf(t.to) + (t.after ? 1 : 0)
  list.splice(at, 0, id)
  return out
}

/** a with a widget taken off; a group ungrouped: its widgets stand where it stood. */
export function takeOff(a: Arrangement, id: string): Arrangement {
  if (!isGroupKey(id)) return without(a, id)
  const out = copy(a)
  const at = out.order.indexOf(id)
  const kids = out.groups[id]?.blocks ?? []
  if (at >= 0) out.order.splice(at, 1, ...kids)
  delete out.groups[id]
  return out
}

/** a with a new empty group at the end; its key is the next free group-<n>. */
export function addGroup(a: Arrangement, title = 'Group', size: 'L' | 'XL' = 'L'): { a: Arrangement; key: string } {
  let n = 1
  while (`group-${n}` in a.groups) n++
  const key = `group-${n}`
  const out = copy(a)
  out.order.push(key)
  out.groups[key] = { title, size, blocks: [] }
  return { a: out, key }
}

/** a with a group's title or size changed. */
export function setGroup(a: Arrangement, key: string, change: { title?: string; size?: 'L' | 'XL' }): Arrangement {
  if (!(key in a.groups)) return a
  const out = copy(a)
  out.groups[key] = { ...out.groups[key]!, ...change }
  return out
}
