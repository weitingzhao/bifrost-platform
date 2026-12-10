import { describe, expect, it } from 'vitest'
import { underBase } from '@/api/serverContact'
import { elsewhere } from '../where'

describe('the Lobby at its own address', () => {
  it('has every #brief address itself, and sends any other on to the Console', () => {
    expect(['', '#', '#brief', '#brief?preset=ci&by=ci-chief'].map(elsewhere)).toEqual([null, null, null, null])
    expect([elsewhere('#you'), elsewhere('#delivery/runs?x=1'), elsewhere('#briefing')]).toEqual(['/#you', '/#delivery/runs?x=1', '/#briefing'])
  })
  it('asks its own server for the platform, whatever serves the root of the host', () => {
    expect(['/api/v1/x?a=1', '/health', '/engine/v1/live', '/lobby/widgets.json', 'https://x/api/'].map(p => underBase(p, '/lobby'))).toEqual(['/lobby/api/v1/x?a=1', '/lobby/health', '/engine/v1/live', '/lobby/widgets.json', 'https://x/api/'])
    expect(underBase('/api/v1/x', '')).toBe('/api/v1/x')
  })
})
