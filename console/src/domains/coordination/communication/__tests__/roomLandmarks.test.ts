// 2026-12-02 (Agents design review): every room looked the same; each now shows the City landmark of its domain,
// eight styles at most, the plain room for a member with no domain.
import { expect, it } from 'vitest'
import { TOWN_LANDMARKS } from '@bifrost/ui/city/library/towns'
import OWNERSHIP from '../../../../../domain-ownership.json'
import { ROOM_SHARES, roomLandmark } from '../roomLandmarks'

it('gives each domain the landmark City draws for it, five sharing another to keep eight styles', () => {
  expect(roomLandmark('compute')).toBe('nuclear')
  expect(roomLandmark('audit')).toBe('measuring-office')
  expect(roomLandmark('lineage')).toBe('planning-office')
  const domains = Object.keys((OWNERSHIP as { facilities: Record<string, unknown> }).facilities).concat(Object.keys(ROOM_SHARES))
  const styles = new Set(domains.map(roomLandmark).filter(Boolean))
  expect(styles.size).toBeLessThanOrEqual(8)
  // Every style is a landmark the engine's catalogue draws (nothing new is drawn for Agents).
  for (const s of styles) expect(TOWN_LANDMARKS[s!]).toBeTypeOf('function')
  // Control: a member with no domain (the Owner, an unregistered session) has the plain room.
  expect(roomLandmark('owner')).toBeUndefined()
  expect(roomLandmark('no-such-domain')).toBeUndefined()
})
