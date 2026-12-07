import { type CardSummary, sizeOf } from './cardTypes'

/*
 * Where the cards go on the six-column grid at 1440: the arithmetic CardGrid draws from (kept apart from the components
 * so the page reloads in place while it is edited).
 */

/** The columns All clear takes on six columns: the free ones of the last row when it has some, else a row of its own.
 *  A hero or a list is 3 columns by 2 rows, a medium card 2, a small one 1; the grid packs dense, so the cells add up. */
export function clearSpan(cards: CardSummary[]): string {
  const cells = cellsOf(cards) - (sevenRow(cards).length ? 1 : 0)
  const free = (6 - (cells % 6)) % 6
  return free >= 2 ? `span ${free}` : '1 / -1'
}

const cellsOf = (cards: CardSummary[]) => cards.reduce((n, c) => n + ({ hero: 6, list: 6, m: 2, s: 1, clear: 0 } as const)[sizeOf(c)], 0)

/** The small cards that share one row seven across: the last seven, when one small card would otherwise stand alone
 *  in the last row (design review 12-06 B6: Decisions by itself in row 5 beside All clear). The cells before them then
 *  fill whole rows, so the seven start a row of their own. */
export function sevenRow(cards: CardSummary[]): string[] {
  const small = cards.filter(c => sizeOf(c) === 's')
  return cellsOf(cards) % 6 === 1 && small.length >= 7 ? small.slice(-7).map(c => c.id) : []
}

/** The cards that share the last row of the medium and small cards after the last hero or list, splitting its columns
 *  between them: when they leave part of that row empty and no All clear row fills it (there is none, or it takes a row
 *  of its own). CI line m_01M98NGYQ6, 12-07: rhythm under issues and merges alone in its row, four columns empty beside
 *  it. Rows are counted in order, six columns, a wide medium card three. None when the seven small cards share a row. */
export function fillRow(cards: CardSummary[]): string[] {
  const clear = cards.some(c => sizeOf(c) === 'clear')
  if (sevenRow(cards).length || (clear && clearSpan(cards) !== '1 / -1')) return []
  const sized = cards.map(c => ({ c, size: sizeOf(c) })).filter(x => x.size !== 'clear')
  const last = sized.map(x => x.size === 'hero' || x.size === 'list').lastIndexOf(true)
  let row: CardSummary[] = []
  let used = 0
  for (const { c, size } of sized.slice(last + 1)) {
    const w = size === 's' ? 1 : c.wide ? 3 : 2
    if (used + w > 6) { row = []; used = 0 }
    row.push(c)
    used += w
  }
  return used > 0 && used < 6 ? row.map(c => c.id) : []
}
