// 2026-12-08, widget-inventory (sdk-widget-shell; the Owner asked for one block that says how many widgets there are,
// which keep the standard and which no standard reaches): the counts come from the registry and the outside baseline only.
import { describe, expect, it } from 'vitest'
import type { RegisteredBlock } from '../blockRegistry'
import { briefDigest } from '../briefModel'
import { misses, outsideByFolder, widgetBlock } from '../widgetBlocks'

const blk = (id: string, line: string, extra: Partial<RegisteredBlock> = {}): RegisteredBlock => ({
  id, product: 'brief', kind: 'block', families: ['S', 'XL'], name: id, answers: 'a', ask: ['x'], ask_source: 'guessed', url: `#brief?b=${id}`, owner: 'ui', line, reads: [], ...extra,
})
const SUMMARY = { main: 'm', say: 's', state: 'st', exceptions: 'e', reads: [], chart: 'c', size: 'hero' as const }
const BLOCKS = [blk('a-one', 'l1', { ask_source: 'said', summary: SUMMARY }), blk('a-two', 'l1'), blk('b-one', 'l2', { summary: SUMMARY })]
const OUTSIDE = { 'components/cluster/A.tsx': 3, 'components/cluster/B.tsx': 1, 'pages/shell/C.tsx': 2 }

describe('widget-inventory', () => {
  it('says what a block misses of the standard', () => {
    expect(misses(BLOCKS[0])).toEqual([])
    expect(misses(BLOCKS[1])).toEqual(['no card', 'asks guessed'])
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
    expect(b.figures?.find(f => f.label === 'keep the whole standard')?.value).toBe('1/3')
    expect(b.notes?.some(n => n.startsWith('standard: bifrost-ui docs/VISUAL-LANGUAGE.md'))).toBe(true)
  })

  it('narrows to one line with what each block misses', () => {
    const b = widgetBlock('widget-inventory', 'l1', 0, BLOCKS, OUTSIDE)
    expect(b.rows.map(r => [r[0].text, r[3].text])).toEqual([['a-one', 'keeps it'], ['a-two', 'no card, asks guessed']])
    expect(b.filters?.find(f => f.on)?.label).toBe('l1')
  })

  it('gives the agent the whole table and the standard in the text face', () => {
    const t = briefDigest('head', [widgetBlock('widget-inventory', undefined, 0, BLOCKS, OUTSIDE)])
    expect(t).toContain('pages/shell')
    expect(t).toContain('widgetInventory.test')
  })
})
