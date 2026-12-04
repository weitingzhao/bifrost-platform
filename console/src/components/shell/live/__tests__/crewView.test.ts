// LANE-UIDESIGN 2026-12-03, Owner walk of Crew: the sidebar could only list by domain, with no pin or own groups.
import { describe, expect, it } from 'vitest'
import { EMPTY_VIEW, isUnder, leadTree, linesOf, moveUnder, newGroup, readView, removeGroup, resetMove, toggleArchived, toggleInGroup, togglePinned } from '../crewView'

const p = (seat: string, invited_by?: string, awake = 'awake') => ({ seat, name: seat, invited_by, awake: { value: awake } })

describe('crewView', () => {
  // Owner walk 2026-12-03: the coordinator showed one person under it; the tree followed who brought whom in.
  it('draws the tree by reports_to once the map gives it', () => {
    const q = (seat: string, reports_to?: string, invited_by?: string) => ({ seat, name: seat, reports_to, invited_by, awake: { value: 'awake' } })
    expect(leadTree([q('ui', 'boss', 'other'), q('boss'), q('other')]).map(([x, d]) => [x.seat, d])).toEqual([['boss', 0], ['ui', 1], ['other', 0]])
  })
  it('reads a broken or old store as the empty view', () => {
    expect(readView('{')).toEqual(EMPTY_VIEW)
    expect(readView(JSON.stringify({ pinned: ['a'] }))).toEqual({ ...EMPTY_VIEW, pinned: ['a'] })
  })
  it('pins, groups and ungroups by seat', () => {
    let v = togglePinned(EMPTY_VIEW, 'a')
    expect(v.pinned).toEqual(['a'])
    v = newGroup(v, ' Today ', 'a', 'g1')
    v = toggleInGroup(v, 'g1', 'b')
    expect(v.groups).toEqual([{ id: 'g1', name: 'Today', seats: ['a', 'b'] }])
    expect(removeGroup(v, 'g1').groups).toEqual([])
    expect(togglePinned(v, 'a').pinned).toEqual([])
  })
  it('lists a seat over two domains once, awake first', () => {
    expect(linesOf([p('b', undefined, 'asleep'), p('a'), p('b', undefined, 'asleep')]).map(x => x.seat)).toEqual(['a', 'b'])
  })
  it('puts the people a lead brought in under it, across domains', () => {
    expect(leadTree([p('k', 'lead'), p('solo'), p('lead'), p('kk', 'k')]).map(([x, d]) => [x.seat, d])).toEqual([['lead', 0], ['k', 1], ['kk', 2], ['solo', 0]])
  })
})

// Owner walk 2026-12-03: the sidebar dots said only awake or not; Claude's sidebar says working and waiting.
import { toneOfPerson } from '../CrewSidebar'
describe('crew dots', () => {
  const base = { awake: { value: 'awake' }, live: null } as unknown as Parameters<typeof toneOfPerson>[0]
  it('says the live turn first, then awake', () => {
    expect(toneOfPerson({ ...base, live: { status: 'in_turn' } } as typeof base)).toBe('run')
    expect(toneOfPerson({ ...base, live: { status: 'waiting_owner' } } as typeof base)).toBe('warn')
    expect(toneOfPerson({ ...base, live: { status: 'idle' } } as typeof base)).toBeUndefined()
    expect(toneOfPerson(base)).toBe('ok')
  })
})

// 2026-12-03 Crew review: the hierarchy could not be rearranged and archived lines stayed listed; moves and archive are the viewer's own.
describe('moving lines and archiving', () => {
  const P = (seat: string, reports_to?: string) => ({ seat, name: seat, reports_to, awake: { value: 'awake' } })
  const ppl = [P('boss'), P('a', 'boss'), P('b', 'a')]
  it('puts a line under another and the tree follows', () => {
    const v = moveUnder(EMPTY_VIEW, ppl, 'b', 'boss')
    expect(v.moved).toEqual({ b: 'boss' })
    expect(leadTree(ppl, v.moved).map(([p, d]) => `${p.seat}:${d}`)).toEqual(['boss:0', 'a:1', 'b:1'])
  })
  it('refuses a move that makes a loop, or under itself', () => {
    expect(moveUnder(EMPTY_VIEW, ppl, 'boss', 'b')).toBe(EMPTY_VIEW)
    expect(moveUnder(EMPTY_VIEW, ppl, 'a', 'a')).toBe(EMPTY_VIEW)
    expect(isUnder(ppl, {}, 'b', 'boss')).toBe(true)
  })
  it('moves to the top and back to the roster', () => {
    const v = moveUnder(EMPTY_VIEW, ppl, 'a', null)
    expect(leadTree(ppl, v.moved)[0][0].seat).toBe('a')
    expect(resetMove(v, 'a').moved).toEqual({})
  })
  it('archives (unpinning) and restores; old views read as domain', () => {
    const v = toggleArchived({ ...EMPTY_VIEW, pinned: ['a'] }, 'a')
    expect(v).toMatchObject({ archived: ['a'], pinned: [] })
    expect(toggleArchived(v, 'a').archived).toEqual([])
    expect(readView(JSON.stringify({ by: 'line' })).by).toBe('domain')
    expect(readView(JSON.stringify({ moved: { a: 'boss', b: null, c: 3 }, archived: ['x', 1] }))).toMatchObject({ moved: { a: 'boss', b: null }, archived: ['x'] })
  })
})
