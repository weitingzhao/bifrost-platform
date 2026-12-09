import { type CardSummary, type Family, sizeOf } from './cardTypes'

/*
 * The frame's grid (bifrost-ui docs/VISUAL-LANGUAGE.md, Widgets): where every widget goes, worked out here once, so a
 * widget never sets a size, a breakpoint or a row of its own. Kept apart from the components so the page reloads in place
 * while it is edited, and so the arithmetic is tested without a browser.
 *
 * A widget is drawn in a family, a fixed number of cells; the columns come from the width (the breakpoint table); the
 * cards are packed whole, in order, into the first place they fit (dense); a row that is not full shares its empty
 * columns equally among the one-row cards in it. A card never grows to its content.
 */

/** 3 is a group's inside at six columns (an L group: BRIEF-SPEC 5i); the page itself is 6, 4 or 2. */
export type Columns = 6 | 4 | 3 | 2

/** The breakpoint table: 6 columns from 1100 px, 4 from 761 to 1099, 2 at 760 and below. */
export const BREAKPOINTS: readonly { min: number; cols: Columns }[] = [{ min: 1100, cols: 6 }, { min: 761, cols: 4 }, { min: 0, cols: 2 }]

export function columnsAt(width: number): Columns {
  return BREAKPOINTS.find(b => width >= b.min)!.cols
}

/** Each family's cells (columns × rows) at each column count. */
export const CELLS: Record<Columns, Record<Family, readonly [number, number]>> = {
  6: { S: [1, 1], M: [2, 1], L: [3, 2], XL: [6, 2] },
  4: { S: [1, 1], M: [2, 1], L: [4, 2], XL: [4, 3] },
  3: { S: [1, 1], M: [2, 1], L: [3, 2], XL: [3, 2] },
  2: { S: [1, 1], M: [2, 1], L: [2, 3], XL: [2, 4] },
}

/** The frame draws on SUB tracks: each column count divides it, and so does any equal share of a row's columns. */
export const SUB = 60

/** A card's family: the one its block names, else the one its old size stood for. A zero with nothing to say (and an
 *  unread small card) folds into the All-clear row: 'clear'. A hero with a table that is not a board's key-first one
 *  holds a whole table: XL; any other hero, and a list, L; a medium card M; a small one S. */
export function familyOf(c: CardSummary): Family | 'clear' {
  const size = sizeOf(c)
  if (size === 'clear') return 'clear'
  if (c.family) return c.family
  if (size === 'hero') return c.table && !c.keyFirst ? 'XL' : 'L'
  if (size === 'list') return 'L'
  return size === 'm' ? 'M' : 'S'
}

/** One widget's place: row and rows in grid rows (from 0); x and span in SUB tracks. */
/** A card to place. short: it keeps its family's columns but takes one row (a card not read, the widget standard
 *  0.122.0: a not-read or errored card holds one line, so it does not stand half empty). */
export type LayoutItem = { id: string; family: Family; short?: boolean; /** A group (BRIEF-SPEC 5i): as many rows as it holds, its family's width, never widened to fill a row. */ rows?: number; keep?: boolean }
export type Place = { id: string; family: Family; row: number; rows: number; x: number; span: number; detail?: boolean }

type Packed = { id: string; family: Family; row: number; rows: number; col: number; cols: number; keep?: boolean }

/** Dense packing: each card, in order, at the first row and column where its cells are all free. */
function pack(items: readonly LayoutItem[], n: Columns): Packed[] {
  const taken: boolean[][] = []
  const free = (r: number, c: number, w: number, h: number) => {
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) if (taken[y]?.[x]) return false
    return true
  }
  const out: Packed[] = []
  for (const it of items) {
    const [w, tall] = CELLS[n][it.family]
    const h = it.short ? 1 : it.rows ?? tall
    for (let r = 0; ; r++) {
      let at = -1
      for (let c = 0; c + w <= n; c++) if (free(r, c, w, h)) { at = c; break }
      if (at < 0) continue
      for (let y = r; y < r + h; y++) { taken[y] ??= []; for (let x = at; x < at + w; x++) taken[y]![x] = true }
      out.push({ id: it.id, family: it.family, row: r, rows: h, col: at, cols: w, ...(it.keep ? { keep: true } : {}) })
      break
    }
  }
  return out
}

/** Spread a run of cards equally over the SUB tracks from a to b, the first ones taking what does not divide. */
function share(cards: readonly Packed[], a: number, b: number): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>()
  const each = Math.floor((b - a) / cards.length)
  let extra = (b - a) - each * cards.length
  let x = a
  for (const c of [...cards].sort((p, q) => p.col - q.col)) {
    const span = each + (extra-- > 0 ? 1 : 0)
    out.set(c.id, [x, span])
    x += span
  }
  return out
}

/**
 * Where each card goes at n columns, and each open card's detail (opened: [card, detail] in the order opened): a detail
 * is XL, under the band of rows its card sits in (the card's rows and every card's that overlaps them), oldest first.
 */
export function layout(items: readonly LayoutItem[], n: Columns, opened: readonly (readonly [string, string])[] = []): Place[] {
  const packed = pack(items, n)
  const u = SUB / n
  const places = new Map<string, Place>(packed.map(p => [p.id, { id: p.id, family: p.family, row: p.row, rows: p.rows, x: p.col * u, span: p.cols * u }]))
  const lastRow = Math.max(-1, ...packed.map(p => p.row + p.rows - 1))
  // A row that is not full: its one-row cards share what the taller cards leave of it, when that is one run.
  for (let r = 0; r <= lastRow; r++) {
    const tall = packed.filter(p => (p.rows > 1 || p.keep) && p.row <= r && r < p.row + p.rows)
    const one = packed.filter(p => p.rows === 1 && !p.keep && p.row === r)
    const used = [...tall, ...one].reduce((k, p) => k + p.cols, 0)
    if (!one.length || used >= n) continue
    const fixed = tall.flatMap(p => Array.from({ length: p.cols }, (_, i) => p.col + i))
    const left = fixed.length ? Math.min(...fixed) : n
    const right = fixed.length ? Math.max(...fixed) + 1 : 0
    // The taller cards stand at one side: the rest of the row is one run.
    const [a, b] = !fixed.length ? [0, n] : left === 0 && right - left === fixed.length ? [right, n] : right === n && right - left === fixed.length ? [0, left] : [-1, -1]
    if (a < 0) continue
    for (const [id, [x, span]] of share(one, a * u, b * u)) Object.assign(places.get(id)!, { x, span })
  }
  // A taller card alone in all its rows takes the whole width.
  for (const p of packed.filter(q => q.rows > 1 && !q.keep)) {
    const alone = packed.every(q => q === p || q.row + q.rows - 1 < p.row || q.row > p.row + p.rows - 1)
    if (alone) Object.assign(places.get(p.id)!, { x: 0, span: SUB })
  }
  // Details, bottom band first, so the bands above keep their rows while the ones below move down.
  const [, xlRows] = CELLS[n].XL
  const bandOf = (id: string): number => {
    const p = places.get(id)
    if (!p) return -1
    let a = p.row
    let b = p.row + p.rows - 1
    for (let moved = true; moved;) {
      moved = false
      for (const q of places.values()) {
        const qa = q.row
        const qb = q.row + q.rows - 1
        if (qb >= a && qa <= b && (qa < a || qb > b)) { a = Math.min(a, qa); b = Math.max(b, qb); moved = true }
      }
    }
    return b
  }
  const bands = new Map<number, string[]>()
  for (const [card, detail] of opened) {
    const b = bandOf(card)
    if (b < 0) continue
    bands.set(b, [...(bands.get(b) ?? []), detail])
  }
  const out = [...places.values()]
  for (const b of [...bands.keys()].sort((p, q) => q - p)) {
    const ds = bands.get(b)!
    for (const p of out) if (p.row > b) p.row += ds.length * xlRows
    ds.forEach((d, i) => out.push({ id: d, family: 'XL', row: b + 1 + i * xlRows, rows: xlRows, x: 0, span: SUB, detail: true }))
  }
  return out
}
