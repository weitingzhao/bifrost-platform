// 2026-12-08, widget-inventory (sdk-widget-shell; the Owner asked for one block that says how many widgets there are,
// which keep the standard): the counts come from the registry only.
import { describe, expect, it } from 'vitest'
import type { RegisteredBlock } from '../blockRegistry'
import { briefDigest } from '../briefModel'
import { lacks, weak, widgetBlock } from '../widgetBlocks'

const blk = (id: string, line: string, extra: Partial<RegisteredBlock> = {}): RegisteredBlock => ({
  id, product: 'brief', kind: 'block', families: ['S', 'XL'], name: id, answers: 'a', ask: ['x'], ask_source: 'guessed', url: `#brief?b=${id}`, owner: 'ui', line, reads: [], ...extra,
})
const SUMMARY = { main: 'm', say: 's', state: 'st', exceptions: 'e', reads: [], chart: 'c', size: 'hero' as const }
const BLOCKS = [blk('a-one', 'l1', { ask_source: 'said', summary: SUMMARY }), blk('a-two', 'l1'), blk('b-one', 'l2', { summary: SUMMARY })]

describe('widget-inventory', () => {
  // Brief spec v1.3 1a (Owner 12-08: have-or-lack first, how good apart): a guessed ask is not a lack.
  it('says what a block lacks apart from where it falls short', () => {
    expect(lacks(BLOCKS[0])).toEqual([])
    expect(lacks(BLOCKS[1])).toEqual(['no card'])
    expect(weak(BLOCKS[1])).toEqual(['asks guessed'])
    expect(lacks(blk('c', 'l3', { ask: [] }))).toEqual(['no card', 'no ask'])
    expect(weak(blk('c', 'l3', { ask: [] }))).toEqual([])
  })

  // 2026-12-10, m_01M9HBH2HN: a section of a Console page and a panel of Trade's are not the SDK's, and are not counted.
  it('counts the registered ones and no others, the lines that lack the most first', () => {
    const b = widgetBlock('widget-inventory', undefined, 0, BLOCKS, { lack: 1, of: 3 })
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '2', unit: 'of 3 widgets', aside: 'with every part' }, gauge: { good: 2, of: 3 }, say: '1 lacks a part; l1 has the most of them.' })
    expect(b.card?.exceptions.map(e => [e.text, e.aside])).toEqual([['l1', '1 short of a part']])
    expect(b.rows.map(r => r[0].text)).toEqual(['l1', 'l2'])
    expect(b.figures?.find(f => f.label === 'have every part')?.value).toBe('2/3')
    expect(b.figures?.find(f => f.label === 'asks from the Owner\'s words')?.value).toBe('1/2')
    expect(b.notes?.some(n => n.startsWith('standard: bifrost-ui docs/VISUAL-LANGUAGE.md'))).toBe(true)
    expect(widgetBlock('widget-inventory', undefined, 0, BLOCKS).card).toMatchObject({ state: 'unmeasured', main: { value: '–' } })
    expect(widgetBlock('widget-inventory', undefined, 0, [BLOCKS[0]], { lack: 0, of: 1 }).card).toMatchObject({ state: 'clear', say: 'Every widget has every part.', exceptions: [] })
  })

  it('narrows to one line with what each block lacks, and how good once it lacks nothing', () => {
    const b = widgetBlock('widget-inventory', 'l1', 0, BLOCKS)
    expect(b.rows.map(r => [r[0].text, r[3].text, r[4].text])).toEqual([['a-one', 'every part', 'good'], ['a-two', 'no card', '–']])
    expect(b.filters?.find(f => f.on)?.label).toBe('l1')
  })

  it('gives the agent the whole table and the standard in the text face', () => {
    const t = briefDigest('head', [widgetBlock('widget-inventory', undefined, 0, BLOCKS)])
    expect(t).toContain('l2')
    expect(t).toContain('widgetContract.test')
  })
})
