// Provenance: task m_01M9BQ79FVZJVESVGBRDHWJ514 (Owner 12-08 15:0x CT): the SDK page's head read "Sdk Widget Shell",
// the seat id spelled out, while the roster names it "SDK · Architecture". The head now says the roster title.
import { describe, expect, it } from 'vitest'
import { seatHeadName, seatName } from '../aliveBlocks'

describe('the name a page head gives a seat', () => {
  it('says the roster title when the seat card carries one', () => {
    expect(seatHeadName({ name: seatName('sdk-widget-shell') }, 'SDK · Architecture')).toBe('SDK · Architecture')
  })

  it('spells the id out when the roster gives no title (or a blank one)', () => {
    expect(seatHeadName({ name: seatName('3-4-verify-release-ci') }, undefined)).toBe('Verify Release CI')
    expect(seatHeadName({ name: seatName('6-compute') }, '  ')).toBe('Compute')
  })
})
