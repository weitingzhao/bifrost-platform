// Provenance: sdk-widget-shell/I6 (2026-12-08), Brief spec 3b: the framework walks one table of block modules; these
// pin what the table promises, so a module that breaks it fails here rather than on a page.
import { describe, expect, it } from 'vitest'
import { BLOCKS, MODULES, READINGS_FOR, isBlockId, isOwnCard } from '../blockModules'
import { UI_BLOCKS } from '../blockRegistry'
import { needsOwnerBlock } from '../ownerBlocks'
import { lineAliveBlock } from '../aliveBlocks'
import { linePlanBlock } from '../lineBlocks'
import { lineCapabilitiesBlock } from '../capabilityBlocks'
import { widgetBlock } from '../widgetBlocks'

describe('block module table', () => {
  it('names each block once across modules', () => {
    const ids = MODULES.flatMap(m => [...m.ids])
    expect(new Set(ids).size).toBe(ids.length)
    expect(BLOCKS).toEqual(ids)
  })

  it('has every block registered in ui-blocks.json', () => {
    const registered = new Set(UI_BLOCKS.map(b => b.id))
    expect(BLOCKS.filter(id => !registered.has(id))).toEqual([])
  })

  it('gives every block a reading list and no reading list to a block it does not draw', () => {
    expect(Object.keys(READINGS_FOR).sort()).toEqual([...BLOCKS].sort())
  })

  // 2026-12-09, the 12 blocks' cards (UI 秘书's task under ADDING-A-BLOCK v2.0): the line blocks and brief-use now work
  // their own cards out; the CI five are drawn in the CI page's own cards.
  it('keeps the card blocks the if chain had (only the CI five draw no card of their own)', () => {
    const plain = BLOCKS.filter(id => !isOwnCard(id))
    expect(plain.sort()).toEqual(['ci-duration', 'ci-failures', 'ci-highlights', 'ci-queue', 'ci-runs'])
    expect(isBlockId('plan-items')).toBe(false)
  })
})

// Provenance: the I6 review (12-08) found the text face naming blocks; each block now says its text-face rule itself.
describe('text-face rules a block declares', () => {
  it('keeps every row of the plan, capabilities and widget blocks, and the name line of needs-owner and line-alive', () => {
    expect(linePlanBlock(null, undefined).wholeInText).toBe(true)
    expect(lineCapabilitiesBlock(undefined, null).wholeInText).toBe(true)
    expect(widgetBlock('widget-inventory', null).wholeInText).toBe(true)
    expect(needsOwnerBlock({}, undefined, null).nameSubInText).toBe(true)
    expect(lineAliveBlock(undefined, null).nameSubInText).toBe(true)
  })
})
