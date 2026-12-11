import { describe, expect, it } from 'vitest'
import { underBase } from '@/api/serverContact'
import { elsewhere, ours } from '../where'

const CONSOLE = [{ id: 'ops', name: 'Ops Console', at: 'https://ops.test/', pages: [] }]

describe('the Lobby at its own address', () => {
  it('has every #brief address itself, and sends any other on to the Console while it is connected', () => {
    expect(['', '#', '#brief', '#brief?preset=ci&by=ci-chief', '#frame?w=ci-now', '#you', '#briefing', '#work?x=brief'].map(ours)).toEqual([true, true, true, true, true, false, false, false])
    expect(['#brief', '#you', '#delivery/runs?x=1', '#briefing'].map(h => elsewhere(h, CONSOLE))).toEqual([null, 'https://ops.test/#you', 'https://ops.test/#delivery/runs?x=1', 'https://ops.test/#briefing'])
    expect([elsewhere('#you', []), elsewhere('#you', [{ ...CONSOLE[0]!, id: 'another' }])]).toEqual([null, null])
  })
  it('asks its own server for the platform, whatever serves the root of the host', () => {
    expect(['/api/v1/x?a=1', '/health', '/engine/v1/live', '/lobby/widgets.json', 'https://x/api/'].map(p => underBase(p, '/lobby'))).toEqual(['/lobby/api/v1/x?a=1', '/lobby/health', '/lobby/engine/v1/live', '/lobby/widgets.json', 'https://x/api/'])
    expect(underBase('/api/v1/x', '')).toBe('/api/v1/x')
  })
})
