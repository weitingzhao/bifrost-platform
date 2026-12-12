import { describe, expect, it } from 'vitest'
import { lobbyAddress } from '../lobby'

describe('an address of the Lobby, opened at the Console', () => {
  const at = (pathname: string, search = '') => ({ pathname, search })
  it('leads to the same page of the Lobby', () => {
    expect(lobbyAddress('#brief?preset=ci&by=ci-chief', at('/', '?r=1'))).toBe('/lobby/?r=1#brief?preset=ci&by=ci-chief')
    expect(lobbyAddress('brief', at('/'))).toBe('/lobby/#brief')
    expect(['#you', '', '#briefing', '#delivery/runs?x=1'].map(h => lobbyAddress(h, at('/')))).toEqual([null, null, null, null])
  })
  it('sends Work, which read the old plan tree, to every line\'s plan', () => {
    expect(['#work', '#work?section=goals&goal=G1', 'work'].map(h => lobbyAddress(h, at('/', '?r=1')))).toEqual(Array(3).fill('/lobby/?r=1#brief?b=lines-plan'))
    expect(['#work?tab=live&root=R6', '#work?section=plan&node=x', '#work?section=goals'].map(h => lobbyAddress(h, at('/')))).toEqual(Array(3).fill('/lobby/#brief?b=lines-plan'))
    expect(['#workforce', '#works'].map(h => lobbyAddress(h, at('/')))).toEqual([null, null])
  })
  it('keeps Work\'s pages that do not read the plan tree', () => {
    expect(['activity', 'delivery', 'commit-lineage', 'delivery-boundaries', 'ci', 'report'].map(s => lobbyAddress(`#work?section=${s}`, at('/')))).toEqual(Array(6).fill(null))
    expect(lobbyAddress('#work?section=delivery&line=I1', at('/'))).toBeNull()
  })
  it('never goes round: a host with no Lobby answers its path with the Console', () => { expect(lobbyAddress('#brief', at('/lobby/'))).toBeNull() })
})
