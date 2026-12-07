import { describe, expect, it } from 'vitest'
import { linePlanBlock, type LedgerLine } from '../lineBlocks'
import { parseBriefHash } from '../briefSpec'
import { briefCards } from '../briefCards'
import { clearSpan, fillRow, sevenRow } from '../cards/cardLayout'
import { type CardSummary, sizeOf } from '../cards/cardTypes'
import { headAsks, headParts } from '../headParts'
import { UI_BLOCKS } from '../blockRegistry'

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
    expect(h.title).toBe('5-approvals · board')
    // 2026-12-07, 8-5-ci-brief task m_01M97MF0: the CI report is named CI/CD; an acronym keeps its capitals (not "ci/cd").
    const ciSpec = parseBriefHash('#brief?preset=ci')
    expect(headParts(ciSpec, [], briefCards(ciSpec, [b], at)).title).toMatch(/(^| · )CI\/CD$/)
    expect(h.tags[0]!.label).toMatch(/system$/)
    expect(h.tags.some(t => t.line)).toBe(true)
    const ci = { ...b, id: 'ci-trend' as const, plan: undefined, title: 'CI by day' }
    expect(headParts(parseBriefHash('#brief?b=ci-trend'), [ci], null).usesDays).toBe(true)
  })
})

// 10-cockpit/I39 (2026-12-06): the registry carried each block's ask and no page drew it. The head's Ask row lists the
// page's blocks with the registry's words, so a change to the registry changes the page.
describe('Ask row', () => {
  // Owner 12-06: a drawn card carries its own ask in its head; the row keeps only what draws no card head.
  it('leaves out the cards drawn with a head and keeps the ones folded into All clear, with the registry\'s words', () => {
    const s = parseBriefHash('#brief?preset=plan&line=5-approvals')
    const cards = briefCards(s, [plan()], at)!
    const h = headParts(s, [], cards)
    const folded = cards.cards.filter(c => sizeOf(c) === 'clear')
    expect(h.asks.map(a => a.id)).toEqual([...new Set(folded.map(c => c.id))].filter(id => UI_BLOCKS.find(b => b.id === id)?.ask.length))
    for (const a of h.asks) expect(a.ask).toEqual(UI_BLOCKS.find(b => b.id === a.id)!.ask)
  })

  // I42 #5: on PROD Needs you was 0 and folded into the All clear row under Line's note, while the row said it first.
  it('says a card folded into the All clear row after the cards drawn above it', () => {
    const card = (id: string, over: Partial<CardSummary> = {}): CardSummary => ({ id, name: id, scope: '', at: null, every: '', main: { value: '1', unit: '' }, say: '', state: 'clear', exceptions: [], chart: null, href: '', source: 'system', size: 'm', ...over })
    const s = parseBriefHash('#brief?preset=plan&line=10-cockpit')
    const cards = { cards: [card('plan-needs-you', { size: 's', zero: true }), card('plan-note', { source: 'line' })], view: null }
    expect(headParts(s, [], cards).asks.map(a => a.id).filter(id => id === 'plan-needs-you' || id === 'plan-note')).toEqual(['plan-needs-you'])
  })

  it('follows the registry and leaves out what it does not know', () => {
    const b = UI_BLOCKS.find(x => x.ask.length)!
    expect(headAsks([b.id, b.id, 'no-such-block'])).toEqual([{ id: b.id, name: b.name, ask: b.ask }])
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

  // 2026-12-07, CI line m_01M98NGYQ6: on the CI report rhythm sat under issues and merges stood alone in its row, four
  // columns empty, because the rows grow with their cards and dense packing no longer lines them up.
  it('splits the last row between the medium and small cards that leave part of it empty', () => {
    const ci = [card('m', { id: 'conclusion', wide: true }), card('hero', { id: 'issues' }), card('hero', { id: 'stuck' }), card('m', { id: 'rhythm' }), card('m', { id: 'merges' }), card('s', { id: 'needs', zero: true })]
    expect(fillRow(ci)).toEqual(['rhythm', 'merges'])
    // Whole rows are left as they are, and so is a row All clear fills or the seven small cards share.
    expect(fillRow([card('hero'), card('m', { id: 'a' }), card('m', { id: 'b' }), card('m', { id: 'c' })])).toEqual([])
    expect(fillRow([card('hero'), card('m', { id: 'a' }), card('m', { id: 'b' }), card('m', { id: 'c' }), card('m', { id: 'd' })])).toEqual(['d'])
    const preset = [card('hero'), card('list'), card('m'), card('m'), card('m'), ...Array.from({ length: 7 }, (_, i) => card('s', { id: `s${i}` }))]
    expect(fillRow(preset)).toEqual([])
    expect(fillRow([...preset, card('s', { id: 's7' }), card('s', { id: 'z', zero: true })])).toEqual([])
  })
})
