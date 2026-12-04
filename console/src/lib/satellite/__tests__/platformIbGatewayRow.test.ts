import { describe, expect, it } from 'vitest'
import { resolveSharedRocketRow } from '@/lib/satellite/socketHealthSemantics'

// 2026-12-04, engine line's letter (ZONE-2): the Console judged the IB gateway again from lamp and components and
// wrote its own three sentences, differing from the platform's branches. The engine (6ae8ec75) writes the sentence;
// the row shows its reachability and detail as given.
describe('Platform IB Gateway row', () => {
  it('shows the engine reachability and detail, not its own judgement', () => {
    const row = resolveSharedRocketRow({
      prod: { socket: { platform_ib_gateway: { reachability: 'degraded', lamp: 'green', detail: '1/2 components live · check TWS slots', raw: { lamp: 'green', components: { a: { connected: true }, b: { connected: true } } } } } },
    })
    expect(row.reach).toBe('degraded')
    expect(row.detail).toBe('1/2 components live · check TWS slots')
  })
  it('a gateway not read is unknown', () => {
    const row = resolveSharedRocketRow({})
    expect(row.reach).toBe('unknown')
    expect(row.detail).toBe('not read')
  })
})
