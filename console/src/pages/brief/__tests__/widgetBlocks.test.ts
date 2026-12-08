// 2026-12-08, widget-inventory (sdk-widget-shell; the Owner asked for one block that says how many widgets there are,
// which keep the standard and which no standard reaches): the counts come from the registry and the outside baseline only.
import { describe, expect, it } from 'vitest'
import type { RegisteredBlock } from '../blockRegistry'
import { briefDigest } from '../briefModel'
import { lacks, outsideByFolder, weak, widgetBlock } from '../widgetBlocks'

const blk = (id: string, line: string, extra: Partial<RegisteredBlock> = {}): RegisteredBlock => ({
  id, product: 'brief', kind: 'block', families: ['S', 'XL'], name: id, answers: 'a', ask: ['x'], ask_source: 'guessed', url: `#brief?b=${id}`, owner: 'ui', line, reads: [], ...extra,
})
const SUMMARY = { main: 'm', say: 's', state: 'st', exceptions: 'e', reads: [], chart: 'c', size: 'hero' as const }
const BLOCKS = [blk('a-one', 'l1', { ask_source: 'said', summary: SUMMARY }), blk('a-two', 'l1'), blk('b-one', 'l2', { summary: SUMMARY })]
const OUTSIDE = { 'components/cluster/A.tsx': 3, 'components/cluster/B.tsx': 1, 'pages/shell/C.tsx': 2 }

describe('widget-inventory', () => {
  // Brief spec v1.3 1a (Owner 12-08: have-or-lack first, how good apart): a guessed ask is not a lack.
  it('says what a block lacks apart from where it falls short', () => {
    expect(lacks(BLOCKS[0])).toEqual([])
    expect(lacks(BLOCKS[1])).toEqual(['no card'])
    expect(weak(BLOCKS[1])).toEqual(['asks guessed'])
    expect(lacks(blk('c', 'l3', { ask: [] }))).toEqual(['no card', 'no ask'])
    expect(weak(blk('c', 'l3', { ask: [] }))).toEqual([])
  })

  it('groups the sections outside the registry by folder, most first', () => {
    expect(outsideByFolder(OUTSIDE)).toEqual([
      { folder: 'components/cluster', sections: 4, files: 2 },
      { folder: 'pages/shell', sections: 2, files: 1 },
    ])
  })

  it('counts registered and outside on the card, and lists lines then folders', () => {
    const b = widgetBlock('widget-inventory', undefined, 0, BLOCKS, OUTSIDE)
    expect(b.card?.main).toMatchObject({ value: '9', unit: 'widgets', aside: '3 registered · 6 outside' })
    expect(b.card?.state).toBe('watch')
    expect(b.card?.exceptions.map(e => e.text)).toEqual(['components/cluster', 'pages/shell'])
    expect(b.rows.map(r => r[0].text)).toEqual(['Registered, by line', 'l1', 'l2', 'Outside the registry, by folder (OpsSection)', 'components/cluster', 'pages/shell'])
    expect(b.figures?.find(f => f.label === 'have every part')?.value).toBe('2/3')
    // Spec 1a: have or lack over every widget drawn, the 6 outside counting as lacking.
    expect(b.figures?.find(f => f.label === 'of every widget drawn')?.value).toBe('2/9')
    expect(b.card?.say).toMatch(/^2 of 9 widgets drawn keep the standard/)
    expect(b.figures?.find(f => f.label === 'asks from the Owner\'s words')?.value).toBe('1/2')
    expect(b.notes?.some(n => n.startsWith('standard: bifrost-ui docs/VISUAL-LANGUAGE.md'))).toBe(true)
  })

  it('narrows to one line with what each block lacks, and how good once it lacks nothing', () => {
    const b = widgetBlock('widget-inventory', 'l1', 0, BLOCKS, OUTSIDE)
    expect(b.rows.map(r => [r[0].text, r[3].text, r[4].text])).toEqual([['a-one', 'every part', 'good'], ['a-two', 'no card', '–']])
    expect(b.filters?.find(f => f.on)?.label).toBe('l1')
  })

  it('gives the agent the whole table and the standard in the text face', () => {
    const t = briefDigest('head', [widgetBlock('widget-inventory', undefined, 0, BLOCKS, OUTSIDE)])
    expect(t).toContain('pages/shell')
    expect(t).toContain('widgetInventory.test')
  })
})
