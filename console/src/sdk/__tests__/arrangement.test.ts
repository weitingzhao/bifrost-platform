import { describe, expect, it } from 'vitest'
import { addGroup, arrangementOf, moveTo, setGroup, takeOff, widgetsOf } from '../arrangement'
import { moveIn } from '../drag'

// 2026-12-08, widgets grouped in one place of a summary, drawn L or XL, the cards inside in the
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
})

describe('moving', () => {
  it('puts a dragged card before or after the one it was dropped on, and leaves a list it is not in alone', () => {
    expect(moveIn(['a', 'b', 'c', 'd'], 'd', 'b', false)).toEqual(['a', 'd', 'b', 'c'])
    expect(moveIn(['a', 'b', 'c', 'd'], 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveIn(['a', 'b'], 'x', 'a', false)).toEqual(['a', 'b'])
    expect(moveIn(['a', 'b'], 'a', 'a', true)).toEqual(['a', 'b'])
  })
})
