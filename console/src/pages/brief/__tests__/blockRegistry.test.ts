// 2026-12-05, LANE-BLOCK-REGISTRY (ZONE-2 s2): the plan page's section names moved from planView.ts into
// console/ui-blocks.json; a section missing there would draw its bare id as its head.
import { describe, expect, it } from 'vitest'
import { UI_BLOCKS, UI_PRODUCTS, sectionInfo } from '../blockRegistry'
import { PLAN_SECTIONS, SECTION_INFO } from '../planView'
import { CI_SECTIONS, BLOCKS } from '../briefSpec'

describe('block registry', () => {
  it('names every plan section', () => {
    for (const s of PLAN_SECTIONS) {
      expect(SECTION_INFO[s].answers, s).not.toBe('')
      expect(SECTION_INFO[s].name, s).not.toBe(s)
    }
  })

  it('names every CI section and every brief block', () => {
    const ci = sectionInfo('ci', CI_SECTIONS)
    for (const s of CI_SECTIONS) expect(ci[s].answers, s).not.toBe('')
    const brief = sectionInfo('brief', BLOCKS)
    for (const b of BLOCKS) expect(brief[b].answers, b).not.toBe('')
  })

  it('keeps ids unique, under their product, and every product block registered', () => {
    const ids = UI_BLOCKS.map(b => b.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const b of UI_BLOCKS) expect(b.id.startsWith(`${b.product}.`), b.id).toBe(true)
    for (const p of UI_PRODUCTS) for (const id of p.blocks) expect(ids, `${p.id}: ${id}`).toContain(id)
  })
})
