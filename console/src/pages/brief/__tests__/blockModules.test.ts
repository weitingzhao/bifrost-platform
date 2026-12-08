// Provenance: sdk-widget-shell/I6 (2026-12-08), Brief spec 3b: the framework walks one table of block modules; these
// pin what the table promises, so a module that breaks it fails here rather than on a page.
import { describe, expect, it } from 'vitest'
import { BLOCKS, MODULES, READINGS_FOR, isBlockId, isOwnCard } from '../blockModules'
import { UI_BLOCKS } from '../blockRegistry'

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

  it('keeps the card blocks the if chain had (CI five, the line blocks and brief-use draw no card of their own)', () => {
    const plain = BLOCKS.filter(id => !isOwnCard(id))
    expect(plain.sort()).toEqual(['brief-use', 'ci-duration', 'ci-failures', 'ci-highlights', 'ci-queue', 'ci-runs', 'line-alive', 'line-plan', 'lines-plan', 'needs-owner'])
    expect(isBlockId('plan-items')).toBe(false)
  })
})
