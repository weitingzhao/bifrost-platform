import { describe, expect, it } from 'vitest'
import { linePlanBlock, type LedgerLine } from '../lineBlocks'
import { parseBriefHash } from '../briefSpec'
import { briefCards } from '../briefCards'
import { clearSpan, sevenRow } from '../cards/cardLayout'
import type { CardSummary } from '../cards/cardTypes'
import { headParts } from '../headParts'

// 2026-12-05, task m_01M947C1CQ: on PROD the brief head took five lines (Brief, the window, the contents, the block's
// name again, the ledger time) and the preset plan ran 226 px past a 1440x900 screen. The head is one line now and
// All clear takes the free columns of the last card row.

const at = Date.parse('2026-12-05T06:00:00Z')
const ledger: LedgerLine = { id: '5-approvals', goals: [{ id: '5-approvals/G1', title: 'phone approvals' }], items: [], done: { count: 0, recent: [] }, last_write: '2026-12-05T05:30:00Z' } as unknown as LedgerLine
const plan = () => linePlanBlock('5-approvals', { ok: true, data: ledger }, at)

describe('brief head', () => {
  it('names a one-block page by its block, once, with no window on a plan page', () => {
    const b = plan()
    const h = headParts(parseBriefHash('#brief?b=line-plan&line=5-approvals&form=full'), [b], null)
    expect(h.title).toBe(b.title)
    expect(h.usesDays).toBe(false)
    expect(h.tags.map(t => t.label)).toEqual(['1 system'])
  })

  it('names a preset page by the line and the preset, and says the window only when a block reads days', () => {
    const b = plan()
    const s = parseBriefHash('#brief?preset=plan&line=5-approvals')
    const h = headParts(s, [], briefCards(s, [b], at))
    expect(h.title).toBe('5-approvals · plan')
    expect(h.tags[0]!.label).toMatch(/system$/)
    expect(h.tags.some(t => t.line)).toBe(true)
    const ci = { ...b, id: 'ci-trend' as const, plan: undefined, title: 'CI by day' }
    expect(headParts(parseBriefHash('#brief?b=ci-trend'), [ci], null).usesDays).toBe(true)
  })
})

describe('All clear placement', () => {
  const card = (size: CardSummary['size'], over: Partial<CardSummary> = {}): CardSummary => ({ id: 'x', name: 'x', scope: '', at: null, every: '', main: { value: '1', unit: '' }, say: '', state: 'clear', exceptions: [], chart: null, href: '', source: 'system', size, ...over })
  it('takes the free columns of the last row, or a row of its own', () => {
    // The preset plan on PROD: hero, list, three medium, seven small (one row of six plus one).
    // Design review 12-06 B6: the seven small cards share one row, so All clear takes a row of its own.
    const preset = [card('hero'), card('list'), card('m'), card('m'), card('m'), ...Array.from({ length: 7 }, (_, i) => card('s', { id: `s${i}` }))]
    expect(sevenRow(preset)).toEqual(['s0', 's1', 's2', 's3', 's4', 's5', 's6'])
    expect(clearSpan(preset)).toBe('1 / -1')
    expect(clearSpan(preset.slice(0, 11))).toBe('1 / -1')
    expect(sevenRow(preset.slice(0, 11))).toEqual([])
    // Eight small cards: one row of six and two, All clear beside them.
    expect(clearSpan([...preset, card('s', { id: 's7' })])).toBe('span 4')
    expect(clearSpan([...preset.slice(0, 11), card('s'), card('s', { zero: true })])).toBe('1 / -1')
  })
})
