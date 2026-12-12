import { describe, expect, it } from 'vitest'
import { DOMAINS, groupFaults } from '../scopeDomains'

// sdk-audit m_01M9KQAWZX: the domains are the map's; the Lobby's groups of them are data, each of the map's in one group.
describe('the groups against the map', () => {
  const mapOf = DOMAINS.flatMap(d => d.map ?? [])
  it('give each group one of the map’s domains at least, and none of them twice', () => {
    expect(DOMAINS.filter(d => !d.map?.length).map(d => d.id)).toEqual([])
    expect(mapOf.length).toBe(new Set(mapOf).size)
  })
  it('say a domain in no group, one in two, a group of none, and one the map has not', () => {
    expect(groupFaults([{ id: 'a', map: ['x', 'y'] }, { id: 'b', map: ['y'] }, { id: 'c' }, { id: 'd', map: ['q'] }], ['x', 'y', 'z'])).toEqual([
      "c: none of the map's domains is in it", "d: none of the map's domains is in it", 'y: in a and b', 'z: in no group', 'd: q is not on the map',
    ])
    expect(groupFaults(DOMAINS, mapOf)).toEqual([])
  })
})
