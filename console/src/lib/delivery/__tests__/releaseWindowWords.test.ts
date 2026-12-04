import { describe, expect, it } from 'vitest'
import { heldSubject, heldWords, holderName, windowLeft } from '../releaseWindowWords'

const NOW = Date.parse('2026-12-02T20:00:00Z')

// Origin: 2026-12-02 PROD phone check item 9 — CI and Releases led with the holder's run name
// (bifrost-deliver-platform-1796257025); the headline says what is releasing and the time left instead. Audit verdict
// b57d257c (2026-12-04): the headline is signed at its end; a delivery run by kind, so its run id stays out.
describe('releaseWindowWords', () => {
  it('names the repositories without the bifrost- prefix, and reads the run name only when what is empty', () => {
    expect(heldSubject({ who: 'agent-8', what: 'bifrost-platform' })).toBe('platform')
    expect(heldSubject({ who: 'agent-8', what: 'bifrost-platform, bifrost-ui,bifrost-trade-infra' })).toBe('platform, ui and trade-infra')
    expect(heldSubject({ who: 'bifrost-deliver-platform-1796257025', what: '' })).toBe('platform')
    expect(heldSubject({ who: 'ada@host', what: '' })).toBe('a release')
  })

  it('says the time left in minutes, hours past an hour, and an expiry that has passed', () => {
    expect(windowLeft(new Date(NOW + 4 * 60_000).toISOString(), NOW)).toBe('window 4 min left')
    expect(windowLeft(new Date(NOW + 65 * 60_000).toISOString(), NOW)).toBe('window 1 h 5 min left')
    expect(windowLeft(new Date(NOW - 1).toISOString(), NOW)).toBe('window past its expiry')
    expect(windowLeft(null, NOW)).toBe('')
    expect(heldWords({ who: 'bifrost-deliver-platform-1796257025', expires_at: new Date(NOW + 4 * 60_000).toISOString() }, NOW))
      .toBe('platform is releasing, window 4 min left · held by its delivery run')
  })

  // STG 9bccad318 review (2026-12-04): a session holder printed its whole id and took two lines at 390 px.
  it('shortens a session holder to its prefix-free short id; a plain name stays', () => {
    expect(holderName('thread:local_fe87c412-5d3d-4247-a3b4-be7cd3cf8561')).toBe('local_fe87c412')
    expect(holderName('local_fe87c412-5d3d-4247-a3b4-be7cd3cf8561')).toBe('local_fe87c412')
    expect(holderName('roster:8-comm')).toBe('8-comm')
    expect(holderName('agent-8-comm')).toBe('agent-8-comm')
  })
})
