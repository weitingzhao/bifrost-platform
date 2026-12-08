import { describe, expect, it } from 'vitest'
import { CELLS, SUB, columnsAt, familyOf, layout } from '../cardLayout'
import type { CardSummary, Family } from '../cardTypes'

/*
 * 2026-12-07, the widget standard (bifrost-ui 9ee8e6e, VISUAL-LANGUAGE.md Widgets; ui-design m_01M99M6Z76): four
 * families on one grid, the breakpoint table written once in the frame, a row that is not full shared equally, a card
 * that never grows. It replaces the per-size spans, the seven-small row (sevenRow), the last row's split (fillRow, CI
 * line m_01M98NGYQ6) and All clear in the last row's free columns (clearSpan). These cases hold the arithmetic.
 */

const card = (size: CardSummary['size'], over: Partial<CardSummary> = {}): CardSummary => ({ id: 'x', name: 'x', scope: '', at: null, every: '', main: { value: '1', unit: '' }, say: '', state: 'clear', exceptions: [], chart: null, href: '', source: 'system', size, ...over })
const it6 = (fams: Family[]) => fams.map((family, i) => ({ id: `c${i}`, family }))
const at = (ps: ReturnType<typeof layout>, id: string) => { const p = ps.find(q => q.id === id)!; return [p.row, p.rows, p.x, p.span] }

describe('the frame grid', () => {
  it('takes its columns from the breakpoint table', () => {
    expect([2000, 1100, 1099, 761, 760, 390].map(columnsAt)).toEqual([6, 6, 4, 4, 2, 2])
    expect(CELLS[6]).toEqual({ S: [1, 1], M: [2, 1], L: [3, 2], XL: [6, 2] })
    expect(CELLS[4].L).toEqual([4, 2]); expect(CELLS[4].XL).toEqual([4, 3])
    expect(CELLS[2].L).toEqual([2, 3]); expect(CELLS[2].XL).toEqual([2, 4])
  })

  it('names each card a family: its own, else the one its size stood for', () => {
    expect(familyOf(card('s'))).toBe('S')
    expect(familyOf(card('s', { exceptions: [{ text: 'a', key: 'you' } as never] }))).toBe('M')
    expect(familyOf(card('m'))).toBe('M')
    expect(familyOf(card('list'))).toBe('L')
    expect(familyOf(card('hero'))).toBe('L')
    expect(familyOf(card('hero', { table: { rows: [] } as never }))).toBe('XL')
    expect(familyOf(card('hero', { table: { rows: [] } as never, keyFirst: true }))).toBe('L')
    expect(familyOf(card('m', { family: 'XL' }))).toBe('XL')
    expect(familyOf(card('s', { zero: true }))).toBe('clear')
  })

  it('packs whole cards in order and shares a row that is not full', () => {
    const ps = layout(it6(['L', 'M', 'M', 'M', 'M']), 6)
    expect(at(ps, 'c0')).toEqual([0, 2, 0, 30])
    // Beside the L, one M a row: each takes the three columns left.
    expect(at(ps, 'c1')).toEqual([0, 1, 30, 30])
    expect(at(ps, 'c2')).toEqual([1, 1, 30, 30])
    // A row of two M: half each.
    expect(at(ps, 'c3')).toEqual([2, 1, 0, 30])
    expect(at(ps, 'c4')).toEqual([2, 1, 30, 30])
    // A full row stays as packed; one small card alone in the last row takes it all.
    const small = layout(it6(['S', 'S', 'S', 'S', 'S', 'S', 'S']), 6)
    expect(small.filter(p => p.row === 0).map(p => p.span)).toEqual([10, 10, 10, 10, 10, 10])
    expect(at(small, 'c6')).toEqual([1, 1, 0, SUB])
    // An L with nothing beside it takes the row.
    expect(at(layout(it6(['L']), 6), 'c0')).toEqual([0, 2, 0, SUB])
  })

  it('puts an open card\'s detail, XL, under its band; two in one band oldest first', () => {
    const ps = layout(it6(['M', 'M', 'M', 'M']), 6, [['c2', 'd2'], ['c0', 'd0']])
    expect(at(ps, 'd2')).toEqual([1, 2, 0, SUB])
    expect(at(ps, 'd0')).toEqual([3, 2, 0, SUB])
    expect(at(ps, 'c3')).toEqual([5, 1, 0, SUB])
    // Under an L's whole band, not the medium card's own row; at two columns XL is four rows.
    const band = layout(it6(['L', 'M']), 6, [['c1', 'd1']])
    expect(at(band, 'd1')).toEqual([2, 2, 0, SUB])
    const phone = layout(it6(['L', 'M']), 2, [['c1', 'd1']])
    expect(at(phone, 'c0')).toEqual([0, 3, 0, SUB])
    expect(at(phone, 'd1')).toEqual([4, 4, 0, SUB])
  })
})

// 2026-12-07, widget standard 0.122.0 rule 2 (ui-design's review of the fixture shots, m_01M99NNENP): Debt and Stuck
// in delivery stood as two-row cards holding one line. A short card keeps its family's columns and takes one row.
describe('a card not read', () => {
  it('keeps its columns and takes one row', () => {
    const [p] = layout([{ id: 'debt', family: 'L', short: true }], 6)
    expect([p!.rows, p!.span]).toEqual([1, SUB])
    const [q] = layout([{ id: 'stuck', family: 'M', short: true }], 2)
    expect([q!.rows, q!.span]).toEqual([1, SUB])
  })
})
