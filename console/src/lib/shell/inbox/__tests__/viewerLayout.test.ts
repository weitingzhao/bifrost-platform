// LANE-UIDESIGN shell v5 (2026-12-03): each viewer keeps pins, archive, section stacks and dock; whatever was kept is
// made safe on read (a hand-edited or old value must not break the shell).
import { describe, expect, it } from 'vitest'
import { defaultStack } from '../inboxModel'
import { DEFAULT_LAYOUT, SIDE_MAX, addSection, archive, layoutKey, loadLayout, moveSection, parseLayout, removeSection, resetStack, saveLayout, setSide, stackOf, togglePin, openBeside, closePane, swapPane, setShares, PANES_MAX } from '../viewerLayout'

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

// LANE-UIDESIGN shell v5 (2026-12-03): panes beside the main page, at most two, the main one never twice.
describe('panes', () => {
  it('opens beside, not twice and not the main page; full, the last one makes way', () => {
    let l = openBeside(DEFAULT_LAYOUT, '#work?section=ci', '#command')
    expect(openBeside(l, '#work?section=ci', '#command')).toBe(l)
    expect(openBeside(l, '#command', '#command')).toBe(l)
    l = openBeside(l, '#releases', '#command')
    l = openBeside(l, '#crew?section=people', '#command')
    expect(l.panes).toEqual([{ href: '#work?section=ci' }, { href: '#crew?section=people' }])
    expect(parseLayout(JSON.stringify({ panes: [{ href: '#a' }, { href: '#b' }, { href: '#c' }] })).panes).toHaveLength(PANES_MAX - 1)
  })
  it('swaps a pane with the main page, closes one, and keeps shares in range', () => {
    const l = openBeside(DEFAULT_LAYOUT, '#releases', '#command')
    expect(swapPane(l, 0, '#command').panes).toEqual([{ href: '#command' }])
    expect(swapPane(l, 5, '#command')).toBe(l)
    expect(closePane(l, 0).panes).toEqual([])
    expect(setShares(l, [9, 0, 1]).shares).toEqual([5, 0.2, 1])
  })
})
