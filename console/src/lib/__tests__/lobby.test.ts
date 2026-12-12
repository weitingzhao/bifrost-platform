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
    expect(['#workforce', '#works'].map(h => lobbyAddress(h, at('/')))).toEqual([null, null])
  })
  it('never goes round: a host with no Lobby answers its path with the Console', () => { expect(lobbyAddress('#brief', at('/lobby/'))).toBeNull() })
})
