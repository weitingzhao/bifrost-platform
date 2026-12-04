// LANE-UIDESIGN shell v5 (2026-12-03): each viewer keeps pins, archive, section stacks and dock; whatever was kept is
// made safe on read (a hand-edited or old value must not break the shell).
import { describe, expect, it } from 'vitest'
import { defaultStack } from '../inboxModel'
import { DEFAULT_LAYOUT, SIDE_MAX, addSection, archive, layoutKey, loadLayout, moveSection, parseLayout, removeSection, resetStack, saveLayout, setSide, stackOf, togglePin, AROUND_MAX, AROUND_MIN, closeTab, editTree, followTab, mergeTab, popOut, moveTab, newTab, setAround, treeOf, type ViewerLayout } from '../viewerLayout'
import { MAIN, leaves, splitLeaf } from '../splitTree'

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m } }

describe('parseLayout', () => {
  it('gives the defaults for nothing or garbage', () => {
    expect(parseLayout(null)).toEqual(DEFAULT_LAYOUT)
    expect(parseLayout('{not json')).toEqual(DEFAULT_LAYOUT)
  })
  it('drops unknown sources and duplicate ids, clamps the sidebar', () => {
    const l = parseLayout(JSON.stringify({ stacks: { loop: [{ src: 'need' }, { src: 'nope' }, { src: 'need' }] }, side: { width: 9999, at: 'right' } }))
    expect(l.stacks.loop.map(x => x.src)).toEqual(['need'])
    expect(l.side).toEqual({ width: SIDE_MAX, at: 'right', open: true })
  })
})

describe('per viewer', () => {
  it('keeps two principals apart', () => {
    const s = mem()
    saveLayout(s, 'alice', togglePin(DEFAULT_LAYOUT, 'card:1'))
    expect(loadLayout(s, 'alice').pins).toEqual(['card:1'])
    expect(loadLayout(s, 'bob').pins).toEqual([])
    expect(layoutKey(null)).toMatch(/:guest$/)
  })
})

describe('edits', () => {
  it('adds, moves, removes and resets a stack', () => {
    let l = addSection(DEFAULT_LAYOUT, 'work', 'alerts')
    expect(stackOf(l, 'work').at(-1)?.src).toBe('alerts')
    l = moveSection(l, 'work', 'alerts', 0)
    expect(stackOf(l, 'work')[0].src).toBe('alerts')
    l = removeSection(l, 'work', 'alerts')
    expect(stackOf(l, 'work').some(x => x.src === 'alerts')).toBe(false)
    expect(stackOf(resetStack(l, 'work'), 'work')).toEqual(defaultStack('work'))
  })
  it('unpins what it archives, keeps at most three in the dock and none twice, clamps the sidebar', () => {
    const l = archive(togglePin(DEFAULT_LAYOUT, 'x'), 'x')
    expect(l.pins).toEqual([])
    expect(l.archived).toEqual(['x'])
    const kept = parseLayout(JSON.stringify({ shortcuts: { dock: ['a', 'b', 'c', 'd'], behind: ['a', 'e'] } })).shortcuts
    expect(kept).toEqual({ dock: ['a', 'b', 'c'], behind: ['e'] })
    expect(setSide(DEFAULT_LAYOUT, { width: 10 }).side.width).toBe(220)
  })
})

// 2026-12-03 Crew review: the right rail was fixed, panes only sat side by side, and one pane held one page.
describe('tabs, stacked panes and the right rail', () => {
  const L = (o: Partial<ViewerLayout> = {}): ViewerLayout => ({ ...structuredClone(DEFAULT_LAYOUT), ...o })
  it('the shown tab follows the address, or shows the tab already there', () => {
    let l = followTab(L(), '#crew')
    expect(l).toMatchObject({ tabs: ['#crew'], tab: 0 })
    l = newTab(l, '#work')
    expect(l).toMatchObject({ tabs: ['#crew', '#work'], tab: 1 })
    l = followTab(l, '#work?section=ci')
    expect(l).toMatchObject({ tabs: ['#crew', '#work?section=ci'], tab: 1 })
    expect(followTab(l, '#crew').tab).toBe(0)
  })
  it('closes to the right neighbour, never the last tab', () => {
    const l = L({ tabs: ['#a', '#b', '#c'], tab: 1 })
    expect(closeTab(l, 1)).toMatchObject({ tabs: ['#a', '#c'], tab: 1 })
    expect(closeTab(l, 0)).toMatchObject({ tabs: ['#b', '#c'], tab: 0 })
    expect(closeTab(L({ tabs: ['#a'], tab: 0 }), 0).tabs).toEqual(['#a'])
  })
  it('moves a tab and keeps the same one shown', () => {
    expect(moveTab(L({ tabs: ['#a', '#b', '#c'], tab: 0 }), 0, 2)).toMatchObject({ tabs: ['#b', '#c', '#a'], tab: 2 })
  })
  it('keeps the rail width and tabs across a reload, clamped', () => {
    const back = parseLayout(JSON.stringify({ around: { width: 9999 }, tabs: ['#a', 'bad', '#b'], tab: 7 }))
    expect(back).toMatchObject({ around: { width: AROUND_MAX }, tabs: ['#a', '#b'], tab: 1, trees: [null, null] })
    expect(parseLayout(null)).toMatchObject({ tabs: [], trees: [] })
    expect(setAround(L(), 10).around.width).toBe(AROUND_MIN)
  })
  // Split review 2026-12-03: one global direction for every tab could not cut a page area as wanted; each tab keeps
  // its own cuts, and they move, close and reload with their tab.
  // Split review 2026-12-03: a tab dragged into another tab's cut stayed a tab too, so its page showed twice and the
  // tab strip no longer said what was open. The tab moves into the cut and closes.
  it('moves a tab dropped into a cut and closes it; the shown tab or a page already there changes nothing', () => {
    const l = L({ tabs: ['#crew', '#activity', '#audit'], tab: 2, trees: [null, null, null] })
    const m = mergeTab(l, 0, 'main', 'left')
    expect(m).toMatchObject({ tabs: ['#activity', '#audit'], tab: 1 })
    expect(leaves(treeOf(m)).map(x => x.href)).toEqual(['#crew', MAIN])
    expect(mergeTab(l, 2, 'main', 'left')).toBe(l)
    expect(mergeTab(m, 0, 'nope', 'left')).toBe(m)
  })
  it('pops a part out of the cut into its own tab after the shown one; the main page stays', () => {
    let l = followTab(L(), '#crew')
    l = editTree(l, t => splitLeaf(t, 'main', 'right', '#audit'))
    const part = leaves(treeOf(l)).find(x => x.href === '#audit')!
    const out = popOut(l, part.id)
    expect(out).toMatchObject({ tabs: ['#crew', '#audit'], tab: 1, trees: [null, null] })
    expect(popOut(l, 'main')).toBe(l)
  })
  it('keeps each tab its own cuts, in step with the tabs, across a reload', () => {
    let l = followTab(L(), '#crew')
    l = editTree(l, t => splitLeaf(t, 'main', 'right', '#audit'))
    expect(leaves(treeOf(l)).map(x => x.href)).toEqual([MAIN, '#audit'])
    l = newTab(l, '#work')
    expect(treeOf(l).k).toBe('leaf')
    l = moveTab(l, 1, 0)
    expect(l.trees.map(t => t?.k ?? null)).toEqual([null, 'cut'])
    const back = parseLayout(JSON.stringify(l))
    expect(back.trees[1] && leaves(back.trees[1]).map(x => x.href)).toEqual([MAIN, '#audit'])
    expect(closeTab(l, 1).trees).toEqual([null])
    // A bad tab dropped on reload takes its tree with it.
    expect(parseLayout(JSON.stringify({ tabs: ['bad', '#b'], trees: [l.trees[1], null] })).trees).toEqual([null])
  })
})
