// Split review 2026-12-03: the page area could only be cut one way for every page at once; a tree cuts each part again,
// side by side or one above the other, with exactly one main page.
import { describe, expect, it } from 'vitest'
import { LEAVES_MAX, MAIN, boxesOf, closeLeaf, detach, leaves, mainOf, makeMain, moveLeaf, nearestEdge, parseTree, setLeafHref, setShare, single, splitLeaf, type Cut } from '../splitTree'

describe('splitTree', () => {
  it('cuts a leaf on the side a page is dropped on, then cuts a half again the other way', () => {
    let t = splitLeaf(single(), 'main', 'right', '#a')
    expect(t).toMatchObject({ k: 'cut', dir: 'row', a: { href: MAIN }, b: { href: '#a' } })
    const a = leaves(t)[1]
    t = splitLeaf(t, a.id, 'top', '#b')
    expect(t).toMatchObject({ k: 'cut', dir: 'row', b: { k: 'cut', dir: 'column', a: { href: '#b' }, b: { href: '#a' } } })
    expect(leaves(t).map(x => x.href)).toEqual([MAIN, '#b', '#a'])
  })
  it('opens a page once per tab and stops at the most leaves', () => {
    let t = splitLeaf(single(), 'main', 'left', '#a')
    expect(splitLeaf(t, 'main', 'right', '#a')).toBe(t)
    expect(splitLeaf(t, 'nope', 'right', '#b')).toBe(t)
    for (let i = 0; i < LEAVES_MAX + 2; i++) t = splitLeaf(t, 'main', 'bottom', `#p${i}`)
    expect(leaves(t)).toHaveLength(LEAVES_MAX)
  })
  it('closes a leaf into its sibling and never closes the main page', () => {
    const t = splitLeaf(splitLeaf(single(), 'main', 'right', '#a'), 'main', 'bottom', '#b')
    const b = leaves(t).find(x => x.href === '#b')!
    expect(leaves(closeLeaf(t, b.id)).map(x => x.href)).toEqual([MAIN, '#a'])
    expect(closeLeaf(t, mainOf(t).id)).toBe(t)
    expect(closeLeaf(closeLeaf(t, b.id), leaves(t).find(x => x.href === '#a')!.id).k).toBe('leaf')
  })
  it('makes a leaf the main page, keeps shares in range, and moves a leaf by its address', () => {
    const t = splitLeaf(single(), 'main', 'right', '#a') as Cut
    const a = leaves(t)[1]
    expect(leaves(makeMain(t, a.id, '#home')).map(x => x.href)).toEqual(['#home', MAIN])
    expect((setShare(t, t.id, 2) as Cut).share).toBe(0.85)
    expect(leaves(setLeafHref(t, a.id, '#c'))[1].href).toBe('#c')
    expect(setLeafHref(t, 'main', '#c')).toBe(t)
  })
  it('reads back only a sound tree: one main page, known shapes, not too many leaves', () => {
    const t = splitLeaf(single(), 'main', 'right', '#a')
    expect(parseTree(JSON.parse(JSON.stringify(t)))).toEqual(t)
    expect(parseTree({ k: 'cut', id: 'c', dir: 'row', share: 0.5, a: { k: 'leaf', id: 'x', href: '#a' }, b: { k: 'leaf', id: 'y', href: '#b' } })).toBeNull()
    expect(parseTree(single())).toBeNull()
    expect(parseTree('junk')).toBeNull()
  })
  // Split review 2026-12-03: a part could not be moved once placed, every cut reloaded the pages, and the top and
  // bottom drop zones were a narrow strip; parts move keeping their leaf, boxes are laid out flat, the nearest side wins.
  it('moves a part to a side of another, keeping the leaf, and takes the main page out too', () => {
    let t = splitLeaf(splitLeaf(single(), 'main', 'right', '#a'), 'main', 'bottom', '#b')
    const a = leaves(t).find(x => x.href === '#a')!, b = leaves(t).find(x => x.href === '#b')!
    t = moveLeaf(t, b.id, a.id, 'top')
    expect(t).toMatchObject({ dir: 'row', a: { href: MAIN }, b: { dir: 'column', a: { id: b.id }, b: { id: a.id } } })
    expect(moveLeaf(t, a.id, a.id, 'left')).toBe(t)
    expect(leaves(moveLeaf(t, 'main', a.id, 'bottom')).map(x => x.href)).toEqual(['#b', '#a', MAIN])
    expect(detach(single(), 'main')).toEqual({ rest: null, leaf: single() })
  })
  it('lays out boxes and dividers as fractions and picks the nearest side of a point', () => {
    const t = setShare(splitLeaf(single(), 'main', 'right', '#a'), (splitLeaf(single(), 'main', 'right', '#a') as Cut).id, 0.5)
    const { leaves: ls, cuts } = boxesOf(splitLeaf(t, 'main', 'bottom', '#b'))
    expect(ls.map(l => [l.leaf.href, l.x, l.y, l.w, l.h])).toEqual([[MAIN, 0, 0, 0.5, 0.5], ['#b', 0, 0.5, 0.5, 0.5], ['#a', 0.5, 0, 0.5, 1]])
    expect(cuts).toHaveLength(2)
    expect([nearestEdge(0.1, 0.5), nearestEdge(0.9, 0.5), nearestEdge(0.5, 0.05), nearestEdge(0.5, 0.97)]).toEqual(['left', 'right', 'top', 'bottom'])
  })
})
