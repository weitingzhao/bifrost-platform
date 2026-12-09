// 2026-12-05, LANE-BLOCK-REGISTRY (ZONE-2 s2): the plan page's section names moved from planView.ts into
// console/ui-blocks.json; a section missing there would draw its bare id as its head.
import { describe, expect, it } from 'vitest'
import { LAYERS, UI_BLOCKS, UI_PRODUCTS, sectionInfo } from '../blockRegistry'
import { PLAN_SECTIONS, SECTION_INFO } from '../planView'
import { CI_SECTIONS, BLOCKS } from '../briefSpec'
import { VIEW_SOURCE } from '../briefViews'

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
    // A block module of another product (the CI sections are product ci) answers in its own entry.
    for (const b of BLOCKS) expect(UI_BLOCKS.find(x => x.id === b)?.answers ?? '', b).not.toBe('')
  })

  it('keeps ids kebab-case and unique across blocks and products, and every product block registered', () => {
    const ids = UI_BLOCKS.map(b => b.id)
    const all = [...ids, ...UI_PRODUCTS.map(p => p.id)]
    expect(new Set(all).size).toBe(all.length)
    for (const id of all) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    for (const p of UI_PRODUCTS) for (const id of p.blocks) expect(ids, `${p.id}: ${id}`).toContain(id)
  })

  // 2026-12-05, LANE-BLOCK-REGISTRY: the skill catalog is generated from the registry; its views column was
  // written by hand before and must still say which blocks the page can draw as trend or share.
  it('says views only for blocks the page draws another way', () => {
    const drawn = Object.keys(VIEW_SOURCE).filter(b => b !== 'ci-queue') // ci-queue: per-day queue time is not measured, its rows are seconds
    const withViews = UI_BLOCKS.filter(b => b.views?.length).map(b => b.id)
    expect(withViews.sort()).toEqual(drawn.sort())
  })

  // 2026-12-05, LANE-BLOCK-REGISTRY: the plan page drew rounds above the goal they belong to; every plan block
  // now says the ledger layer it draws and the block it sits in, and the scanner counts the inverted ones.
  it('gives every plan block a known layer or none, and a within that is registered or the top', () => {
    const ids = new Set(UI_BLOCKS.map(b => b.id))
    for (const b of UI_BLOCKS.filter(b => b.product === 'plan')) {
      const [scheme, layer] = (b.shows ?? '').split('.')
      if (b.shows !== undefined) expect(Object.keys(LAYERS[scheme]?.parents ?? {}), b.id).toContain(layer)
      expect(b.within === null || ids.has(b.within as string), b.id).toBe(true)
    }
  })
})

// 2026-12-08, Brief spec v1.1 S6 (sdk-widget-shell; Owner: the lobby mixes every kind together): every preset names
// its lobby group, one of the known ones.
describe('lobby groups', () => {
  it('gives every preset a known group', async () => {
    const { UI_PRESETS, PRESET_GROUPS } = await import('../blockRegistry')
    for (const p of UI_PRESETS) expect(PRESET_GROUPS as readonly string[], p.id).toContain(p.group)
  })
})
