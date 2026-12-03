import { readCityQuery } from '@/domains/owner/city/gen2/content/looks'
import { readCommunicationLook } from '@/domains/coordination/communication/looks'
import type { ConsoleLocation } from '@/lib/shell/consoleRoutes'
import { cityScreenHolds, type LoopOnlyRoute } from '@/lib/shell/loopFrame'

export type FullScreen = 'signals' | 'agents' | 'city'

/** Which world screen takes the whole window, if any. A Loop page of its own (loopOnly) keeps the last classic
 *  location underneath; that location never draws a full screen over it. */
export function fullScreenOf(location: ConsoleLocation, hash: string, loopOnly: LoopOnlyRoute | null, loop: boolean): FullScreen | null {
  if (loopOnly != null || location.kind !== 'shell') return null
  const query = hash.split('?')[1] ?? ''
  if (location.id === 'observation') return 'signals'
  if (location.id === 'collaboration' && readCommunicationLook(query).look === 'agents') return 'agents'
  if (cityScreenHolds(location.id, location.id === 'city' ? readCityQuery(query).look : null, loop)) return 'city'
  return null
}
