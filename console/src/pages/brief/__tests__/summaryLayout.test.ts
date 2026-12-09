import { describe, expect, it } from 'vitest'
import { ownKey, pagesOf } from '@/api/briefPages'
import { applyLayout, briefHash, defaultLayout, layoutKey, parseBriefHash } from '../briefSpec'

// 2026-12-08, BRIEF-SPEC 5f (Owner): which widgets a summary shows is the user's to set, kept, not fixed in code; the
// user makes summaries of their own from the registered widgets. A preset's registered list is its default.
describe('the user\'s own summaries', () => {
  const sdk = parseBriefHash('#brief?preset=sdk')

  it('keeps the preset\'s list where the user kept none, and draws the kept list in its order where they did', () => {
    // Kept none: the preset's list as it was, standing in the preset's own groups (BRIEF-SPEC 5k).
    const plain = applyLayout(sdk, {})
    expect(plain.cards).toBe(sdk.cards)
    expect(plain.blocks).toBe(sdk.blocks)
    expect(Object.values(plain.arrangement?.groups ?? {}).map(g => g.title)).toEqual([
      "By layer: the SDK card's four rows, adding up to it", 'Standard: do the widgets keep it, and read fast', 'Services for agents'])
    expect(briefHash(plain)).toBe('#brief?preset=sdk')
    const kept = applyLayout(sdk, { sdk: { blocks: ['widget-inventory', 'services-hooks'] } })
    expect(kept.cards).toEqual(['widget-inventory', 'services-hooks'])
    expect(kept.layout).toEqual(['widget-inventory', 'services-hooks'])
    // The address of a kept summary is the summary's alone: the list is not written into it.
    expect(briefHash(kept)).toBe('#brief?preset=sdk')
  })

  it('opens a summary of the user\'s own by its key, empty until the user adds to it', () => {
    const mine = parseBriefHash('#brief?page=my-morning')
    expect(mine.page).toBe('my-morning')
    expect(mine.blocks).toEqual([])
    expect(layoutKey(mine)).toBe('my-morning')
    expect(defaultLayout(mine)).toEqual([])
    const drawn = applyLayout(mine, { 'my-morning': { title: 'Morning', blocks: ['sdk-conclusion', 'not-a-widget'] } })
    expect(drawn.cards).toEqual(['sdk-conclusion'])
    expect(drawn.pageTitle).toBe('Morning')
    expect(briefHash(drawn)).toBe('#brief?page=my-morning')
    expect(parseBriefHash('#brief?page=../x').ignored).toBe(1)
  })

  it('reads only well-formed pages from the platform, and names a new summary from its title', () => {
    expect(pagesOf({ pages: { sdk: { blocks: ['a', 'B C', 3] }, 'Bad!': { blocks: [] }, 'my-x': { title: 'X', blocks: [] } }, version: 2 }))
      .toEqual({ pages: { sdk: { blocks: ['a'] }, 'my-x': { title: 'X', blocks: [] } }, version: 2 })
    expect(ownKey('Morning look', [])).toBe('my-morning-look')
    expect(ownKey('Morning look', ['my-morning-look'])).toBe('my-morning-look-2')
    expect(ownKey('早上', [])).toBe('my-summary')
  })
})

// 2026-12-08, BRIEF-SPEC 5h (Owner): a summary's cards are dragged to move them while it is edited; the head says its
// window short.
describe('moving cards and the short window', () => {
  it('puts a dragged card before or after the one it was dropped on, and leaves a list it is not in alone', async () => {
    const { moveIn } = await import('../cards/arrange')
    expect(moveIn(['a', 'b', 'c', 'd'], 'd', 'b', false)).toEqual(['a', 'd', 'b', 'c'])
    expect(moveIn(['a', 'b', 'c', 'd'], 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveIn(['a', 'b'], 'x', 'a', false)).toEqual(['a', 'b'])
    expect(moveIn(['a', 'b'], 'a', 'a', true)).toEqual(['a', 'b'])
  })

  it('says the window in a few words, the whole sentence on hover', async () => {
    const { windowShort } = await import('../briefText')
    const spec = parseBriefHash('#brief?preset=sdk')
    expect(windowShort(spec, '2026-12-01T06:00:00Z', '2026-12-08T06:00:00Z')).toBe('7d · Dec 1–7 vs before')
    expect(windowShort(spec, '2026-11-28T06:00:00Z', '2026-12-05T06:00:00Z')).toBe('7d · Nov 28 – Dec 4 vs before')
    expect(windowShort(spec)).toBe('7d vs before')
  })
})
