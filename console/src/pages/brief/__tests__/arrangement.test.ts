import { describe, expect, it } from 'vitest'
import { pagesOf } from '@/api/briefPages'
import { addGroup, arrangementOf, moveTo, setGroup, takeOff, widgetsOf } from '../../../sdk/arrangement'
import { applyLayout, parseBriefHash } from '../briefSpec'
import { layout } from '../cards/cardLayout'

// 2026-12-08, BRIEF-SPEC 5i (Owner): widgets grouped in one place of a summary, drawn L or XL, the cards inside in the
// page's own cells; dragged in and out while editing; a widget is in one place only.
describe('groups', () => {
  const base = arrangementOf({ blocks: ['a', 'b', 'group-1', 'c'], groups: { 'group-1': { title: 'G', size: 'L', blocks: ['x', 'y'] } } }, [])

  it('reads every widget where its group stands', () => {
    expect(widgetsOf(base)).toEqual(['a', 'b', 'x', 'y', 'c'])
    expect(arrangementOf(undefined, ['a', 'b'])).toEqual({ order: ['a', 'b'], groups: {} })
  })

  it('moves a widget into a group, out of it, and among a group\'s widgets; never a group into a group', () => {
    expect(moveTo(base, 'a', { into: 'group-1' }).groups['group-1']!.blocks).toEqual(['x', 'y', 'a'])
    expect(moveTo(base, 'a', { into: 'group-1' }).order).toEqual(['b', 'group-1', 'c'])
    const out = moveTo(base, 'x', { to: 'a', after: false })
    expect(out.order).toEqual(['x', 'a', 'b', 'group-1', 'c'])
    expect(out.groups['group-1']!.blocks).toEqual(['y'])
    expect(moveTo(base, 'c', { to: 'x', after: true }).groups['group-1']!.blocks).toEqual(['x', 'c', 'y'])
    expect(moveTo(base, 'group-1', { to: 'a', after: false }).order).toEqual(['group-1', 'a', 'b', 'c'])
    expect(moveTo(base, 'group-1', { to: 'x', after: false })).toBe(base)
    expect(moveTo(base, 'a', { to: 'nowhere', after: false })).toBe(base)
  })

  it('ungroups in place, takes a widget off from anywhere, adds and changes groups', () => {
    expect(takeOff(base, 'group-1')).toEqual({ order: ['a', 'b', 'x', 'y', 'c'], groups: {} })
    expect(widgetsOf(takeOff(base, 'y'))).toEqual(['a', 'b', 'x', 'c'])
    const { a, key } = addGroup(base)
    expect(key).toBe('group-2')
    expect(a.order.at(-1)).toBe('group-2')
    expect(setGroup(a, 'group-2', { size: 'XL', title: 'Use' }).groups['group-2']).toEqual({ title: 'Use', size: 'XL', blocks: [] })
  })

  it('reads groups from the platform and lays a kept summary\'s cards out with its groups\' widgets', () => {
    const pages = pagesOf({ pages: { sdk: { blocks: ['sdk-conclusion', 'group-1'], groups: { 'group-1': { title: 'Use', size: 'L', blocks: ['services-hooks', 'services-skills'] }, 'bad': { size: 'L', blocks: [] }, 'group-2': { size: 'M', blocks: [] } } } } }).pages
    expect(Object.keys(pages.sdk!.groups!)).toEqual(['group-1'])
    const spec = applyLayout(parseBriefHash('#brief?preset=sdk'), pages)
    expect(spec.cards).toEqual(['sdk-conclusion', 'services-hooks', 'services-skills'])
    expect(spec.arrangement?.order).toEqual(['sdk-conclusion', 'group-1'])
  })

  it('keeps a group at its family\'s width and as many rows as it holds, never widened to fill a row', () => {
    const ps = layout([{ id: 'group-1', family: 'L', rows: 1, keep: true }], 6)
    expect(ps[0]).toMatchObject({ x: 0, span: 30, rows: 1 })
  })
})
