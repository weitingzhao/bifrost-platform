/**
 * The bus's observe route's shapes (GET /api/v1/bus/observe), read by Signals' Flows, and a receipt as the stream
 * passes it on (useBusStream).
 */

/** A receipt as the stream passes it on (event: rcpt). */
export type BusReceipt = { id: string; consumer: string; at: string }

/** GET /api/v1/bus/observe: the team at work (bus/observe). */
export type ObserveLink = { from: string; to: string; kind: 'letter' | 'card'; count: number; ack_p50_s?: number; unacked: number; oldest_open?: string; open_asks?: number; oldest_ask?: string }
export type ObserveSeat = {
  id: string; letters_out: number; letters_in: number; ack_p50_s?: number; unacked: number
  asks_waiting?: number; asks_owed?: number
  last_status?: string; cards_open?: number; card_wait_p50_s?: number
}
export type BusRate = { minutes: number; events: number; per_minute: number; by_type: Record<string, number> }
export type TopicListen = { type: string; published: number; readers: string[]; heard: number; followed: number; display_only?: boolean }
export type BusListening = { hours: number; topics: TopicListen[]; heard_share?: number; closed_share?: number; caused_share?: number; counted?: number; watched?: number; notes?: string[] }

/** A topic that published and nobody heard. A display-only topic (published to be watched, registry display_only) is never deaf. */
export function isDeaf(t: TopicListen | undefined): boolean {
  return t != null && !t.display_only && t.published > 0 && t.heard === 0
}
export type BusObserve = {
  hours: number; generated_at: string; seats: ObserveSeat[]; links: ObserveLink[]; unmeasured: { what: string; why: string }[]
  rate?: BusRate; listening?: BusListening
}
