/*
 * How one tab's page area is cut (LANE-UIDESIGN): a tree whose leaves are pages and whose inner nodes cut a space in
 * two, side by side (row) or one above the other (column), each half cut again as wanted. Exactly one leaf is the
 * main page, the one the address shows (MAIN); every other leaf is a page of its own address, frameless.
 * Pure: the frame draws the tree and keeps one per tab in the viewer's layout.
 */

export const MAIN = '@main'
export const LEAVES_MAX = 6
const SHARE_MIN = 0.15

export type Leaf = { k: 'leaf'; id: string; href: string }
export type Cut = { k: 'cut'; id: string; dir: 'row' | 'column'; share: number; a: SplitNode; b: SplitNode }
export type SplitNode = Leaf | Cut
/** Where a page dropped on a leaf goes: to that side of it. */
export type Edge = 'left' | 'right' | 'top' | 'bottom'

let seq = 0
const nid = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`

/** A tab with no cuts: the main page alone. */
export const single = (): Leaf => ({ k: 'leaf', id: 'main', href: MAIN })

export const leaves = (t: SplitNode): Leaf[] => (t.k === 'leaf' ? [t] : [...leaves(t.a), ...leaves(t.b)])
export const leafOf = (t: SplitNode, id: string): Leaf | undefined => leaves(t).find(l => l.id === id)
export const mainOf = (t: SplitNode): Leaf => leaves(t).find(l => l.href === MAIN)!

function map(t: SplitNode, f: (n: SplitNode) => SplitNode | null): SplitNode {
  const m = f(t)
  if (m) return m
  if (t.k === 'leaf') return t
  const a = map(t.a, f), b = map(t.b, f)
  return a === t.a && b === t.b ? t : { ...t, a, b }
}

/** Cut a leaf and put `href` on the given side of it; already open in this tab, or full, nothing changes. */
export function splitLeaf(t: SplitNode, id: string, edge: Edge, href: string): SplitNode {
  const all = leaves(t)
  if (!href.startsWith('#') || all.length >= LEAVES_MAX || all.some(l => l.href === href) || !all.some(l => l.id === id)) return t
  const fresh: Leaf = { k: 'leaf', id: nid('p'), href }
  const first = edge === 'left' || edge === 'top'
  return map(t, n => (n.k === 'leaf' && n.id === id
    ? { k: 'cut', id: nid('c'), dir: edge === 'left' || edge === 'right' ? 'row' : 'column', share: 0.5, a: first ? fresh : n, b: first ? n : fresh }
    : null))
}

/** Close a leaf: its sibling takes the space. The main page does not close here (its tab does). */
export function closeLeaf(t: SplitNode, id: string): SplitNode {
  if (t.k === 'leaf') return t
  const target = leafOf(t, id)
  if (!target || target.href === MAIN) return t
  return map(t, n => (n.k === 'cut' && n.a.k === 'leaf' && n.a.id === id ? n.b : n.k === 'cut' && n.b.k === 'leaf' && n.b.id === id ? n.a : null))
}

/** A cut's first half as a share of it, kept between 15% and 85%. */
export const setShare = (t: SplitNode, id: string, share: number): SplitNode =>
  map(t, n => (n.k === 'cut' && n.id === id ? { ...n, share: Math.min(1 - SHARE_MIN, Math.max(SHARE_MIN, share)) } : null))

/** A leaf moved to another address (a link followed in it, or a row chosen while it was focused). */
export const setLeafHref = (t: SplitNode, id: string, href: string): SplitNode =>
  map(t, n => (n.k === 'leaf' && n.id === id && n.href !== MAIN ? { ...n, href } : null))

/** A leaf becomes the main page (the caller moves the address to its page); the old main takes its place. */
export function makeMain(t: SplitNode, id: string, mainHref: string): SplitNode {
  const target = leafOf(t, id)
  if (!target || target.href === MAIN) return t
  const old = mainOf(t)
  return map(t, n => (n.k === 'leaf' && n.id === id ? { ...n, href: MAIN } : n.k === 'leaf' && n.id === old.id ? { ...n, href: mainHref } : null))
}

/** Whatever was kept, made safe: a malformed tree, or one without exactly one main page, is no tree (the main alone). */
export function parseTree(v: unknown, depth = 0): SplitNode | null {
  const t = node(v, depth)
  if (!t) return null
  const all = leaves(t)
  if (all.length > LEAVES_MAX || all.filter(l => l.href === MAIN).length !== 1) return null
  return t.k === 'leaf' ? null : t
}

function node(v: unknown, depth: number): SplitNode | null {
  if (!v || typeof v !== 'object' || depth > LEAVES_MAX) return null
  const o = v as Record<string, unknown>
  if (typeof o.id !== 'string' || !o.id) return null
  if (o.k === 'leaf') return typeof o.href === 'string' && (o.href === MAIN || o.href.startsWith('#')) ? { k: 'leaf', id: o.id, href: o.href } : null
  if (o.k !== 'cut') return null
  const a = node(o.a, depth + 1), b = node(o.b, depth + 1)
  if (!a || !b) return null
  const share = typeof o.share === 'number' && Number.isFinite(o.share) ? Math.min(1 - SHARE_MIN, Math.max(SHARE_MIN, o.share)) : 0.5
  return { k: 'cut', id: o.id, dir: o.dir === 'column' ? 'column' : 'row', share, a, b }
}

/** Take a leaf out of the tree (the main page too): what is left, and the leaf. Taking the only leaf leaves nothing. */
export function detach(t: SplitNode, id: string): { rest: SplitNode | null; leaf: Leaf | null } {
  const leaf = leafOf(t, id) ?? null
  if (!leaf) return { rest: t, leaf: null }
  if (t.k === 'leaf') return { rest: null, leaf }
  const rest = map(t, n => (n.k === 'cut' && n.a.k === 'leaf' && n.a.id === id ? n.b : n.k === 'cut' && n.b.k === 'leaf' && n.b.id === id ? n.a : null))
  return { rest, leaf }
}

/** Move a leaf to a side of another one, keeping the leaf itself (its id, so the page in it is not loaded again). */
export function moveLeaf(t: SplitNode, id: string, target: string, edge: Edge): SplitNode {
  if (id === target) return t
  const { rest, leaf } = detach(t, id)
  if (!rest || !leaf || !leafOf(rest, target)) return t
  const first = edge === 'left' || edge === 'top'
  return map(rest, n => (n.k === 'leaf' && n.id === target
    ? { k: 'cut', id: nid('c'), dir: edge === 'left' || edge === 'right' ? 'row' : 'column', share: 0.5, a: first ? leaf : n, b: first ? n : leaf }
    : null))
}

/** Where each leaf and each cut's divider sit, as fractions of the page area. The frame draws every leaf at the top
 * level in these boxes, so changing the cuts moves the boxes and never remounts a page (a moved frame would reload). */
export type Box = { x: number; y: number; w: number; h: number }
export function boxesOf(t: SplitNode, box: Box = { x: 0, y: 0, w: 1, h: 1 }): { leaves: (Box & { leaf: Leaf })[]; cuts: (Box & { cut: Cut })[] } {
  if (t.k === 'leaf') return { leaves: [{ ...box, leaf: t }], cuts: [] }
  const row = t.dir === 'row'
  const a: Box = row ? { ...box, w: box.w * t.share } : { ...box, h: box.h * t.share }
  const b: Box = row ? { ...box, x: box.x + a.w, w: box.w - a.w } : { ...box, y: box.y + a.h, h: box.h - a.h }
  const A = boxesOf(t.a, a), B = boxesOf(t.b, b)
  return { leaves: [...A.leaves, ...B.leaves], cuts: [{ ...box, cut: t }, ...A.cuts, ...B.cuts] }
}

/** The side of a box nearest a point (fractions inside the box): the edge a drop there cuts. */
export function nearestEdge(x: number, y: number): Edge {
  const d: [Edge, number][] = [['left', x], ['right', 1 - x], ['top', y], ['bottom', 1 - y]]
  return d.reduce((m, e) => (e[1] < m[1] ? e : m))[0]
}
