import { describe, expect, it } from 'vitest'
import { pagesOf } from '@/api/briefPages'
import { layout } from '../cards/cardLayout'

// 2026-12-08, BRIEF-SPEC 5i: widgets grouped in one place of a summary, drawn L or XL.
describe('groups', () => {
  it('reads groups from the platform', () => {
    const pages = pagesOf({ pages: { sdk: { blocks: ['plugin-conclusion', 'group-1'], groups: { 'group-1': { title: 'Use', size: 'L', blocks: ['services-hooks', 'services-skills'] }, 'bad': { size: 'L', blocks: [] }, 'group-2': { size: 'M', blocks: [] } } } } }).pages
    expect(Object.keys(pages.sdk!.groups!)).toEqual(['group-1'])
  })

  it('keeps a group at its family\'s width and as many rows as it holds, never widened to fill a row', () => {
    const ps = layout([{ id: 'group-1', family: 'L', rows: 1, keep: true }], 6)
    expect(ps[0]).toMatchObject({ x: 0, span: 30, rows: 1 })
  })
})
