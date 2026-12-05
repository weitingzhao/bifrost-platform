import type { Block } from '@bifrost/ui/city/cards'
import type { Panel } from '@bifrost/ui/city/content'
import type { Trip } from '@bifrost/ui/city/traffic'

/**
 * The bus's deliveries as the City's traffic (ISSUE-9: the communication line first, the first kind of vehicle). The
 * UI engine reads the communication line's contract and stream and places both ends (pages/shell/city/cityEngine.ts):
 *   from   the topic's domain, as the bus registry declares it
 *   to     the domain of the client whose receipt came: the reader that took it
 *   when   a receipt on the stream: the delivery happened
 * A delivery whose topic or reader declares no domain, or a domain the map does not serve, is counted, not drawn
 * (it is coupling nobody has placed yet: the comm line's to place, the map's to see).
 */
export type Traffic = { trips: Trip[]; unplaced: number }

/** How the stream stands, as the engine's traffic stream says it. */
export type TrafficRead = Traffic & { connection: string; detail: string | null }

/** The town's traffic card: what the roads show and what they do not (never an empty road read as quiet). */
export function trafficPanel(read: TrafficRead): Panel {
  const live = read.connection === 'live'
  const stream: Block = {
    kind: 'facts',
    rows: [
      { label: 'Stream', value: { text: read.connection, tone: live ? 'ok' : read.connection === 'connecting' ? 'pending' : 'unknown' }, note: read.detail ?? '' },
      { label: 'Deliveries seen', value: read.trips.length, note: { text: 'since opened', title: 'Since this page opened, from a reader the bus registry places; one inside a single domain is that district’s own business, not driven on the town.' } },
      { label: 'Not placed', value: read.unplaced ? { text: read.unplaced, tone: 'warn' } : 0, note: { text: 'no domain', title: 'A topic or reader that declares no domain the map serves.' } },
    ],
  }
  const note: Block = { kind: 'note', text: 'A coral bus is one event taken by one reader, from the topic’s domain to the reader’s. The stream starts when the page opens; nothing before it is replayed.' }
  return { id: 'traffic', title: 'Traffic', dock: 'left', cards: [stream, note] }
}
