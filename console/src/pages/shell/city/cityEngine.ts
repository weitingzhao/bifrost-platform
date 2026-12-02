import { useEffect, useState } from 'react'
import { authHeaders } from '@/api/client'
import { serverFetch } from '@/api/serverContact'
import { SseParser } from '@/domains/foundation/bus/sseParser'
import type { Traffic, TrafficRead } from '@/domains/owner/city/gen2/content/traffic'
import type { Trip } from '@bifrost/ui/city/traffic'
import { engineQueryKey, engineUnreachableText, readEngine } from '@/api/engine'
import { ENGINE_HARDWARE_PATH } from '@/domains/foundation/observation-access/engineHardware'
import { HARDWARE_QUERIES, type HardwareReads, type PromPoint, type TopoNode } from '@/domains/owner/city/gen2/content/hardware'
import type { PromAlert } from '@/domains/owner/city/gen2/content/alerts'
import type { DomainHoldings } from '@/domains/owner/city/gen2/content/domainOwns'
import type { CiDomainGraph } from '@/api/ciDomains'
import type { UnitReads } from '@/domains/owner/city/gen2/content/unitRooms'

type UnitPoint = NonNullable<UnitReads[string][string]>[number]

/*
 * City reading through the UI engine (bifrost-engine, /engine/v1/). An environment reads a group through the engine
 * when the engine's live answer lists that route (engineServes, the same switch Signals and Agents use); where it does
 * not (no engine, or an engine without the route) City reads the platform directly, as before. The engine passes the
 * platform's answers through in its v1 envelope, so they become the same models and the content code does not change.
 * The engine gives facts and shapes; City's words, layout, colours and icons stay in City.
 */

/** One engine read's data: "engine unreachable: …" when the engine cannot be read, never a quiet fall back. */
export async function engineGet<T>(model: string, path: string, query?: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const a = await readEngine<T>(path, { query, signal })
  if (!a.reached) throw new Error(engineUnreachableText(a))
  if (a.model !== model) throw new Error(`engine ${model}: not a v1 ${model} answer`)
  if (a.data == null) {
    const why = a.evidence.filter(e => e.outcome !== 'read').map(e => `${e.source}: ${e.detail ?? e.outcome}`).join('; ')
    throw new Error(`engine ${model}: ${why || 'no data'}`)
  }
  return a.data
}

/** The engine's hardware answer, the fields City takes (bifrost-engine src/hardware.ts). */
type EngineHardwareData = { topology: TopoNode[] | null; prom: Record<string, PromPoint[] | null> | null; alerts: PromAlert[] | null }

/** The hardware as the direct read gives it (readHardware), and the firing alerts, from one engine read. */
export type HardwareViaEngine = { hardware: HardwareReads; alerts: PromAlert[] | null }

export function hardwareOfEngine(d: EngineHardwareData): HardwareViaEngine {
  const prom = Object.fromEntries(Object.keys(HARDWARE_QUERIES).map(k => [k, d.prom?.[k] ?? null])) as HardwareReads['prom']
  return { hardware: { topology: d.topology ?? null, prom }, alerts: d.alerts ?? null }
}

export const hardwareEngineKey = () => engineQueryKey(ENGINE_HARDWARE_PATH)

export async function readHardwareViaEngine(signal?: AbortSignal): Promise<HardwareViaEngine> {
  return hardwareOfEngine(await engineGet<EngineHardwareData>('hardware', ENGINE_HARDWARE_PATH, undefined, signal))
}

import { ENGINE_DISTRICT_PATH } from '@/domains/foundation/catalog/api/domainHoldings'
export { ENGINE_DISTRICT_PATH }
export const ENGINE_TECHTREE_PATH = '/engine/v1/techtree'

/** What one domain owns, as the map's domain read gives it (fetchDomainPage); the engine passes it through as holdings. */
export const readDistrictViaEngine = async (id: string): Promise<DomainHoldings> =>
  (await engineGet<{ holdings: DomainHoldings }>('district', ENGINE_DISTRICT_PATH, { id })).holdings

/** Who stands on whom between domains, as the CI page reads it (fetchCiDomains), passed through by the engine. */
export const readTechtreeViaEngine = (repo: string, signal?: AbortSignal): Promise<CiDomainGraph> =>
  engineGet<CiDomainGraph>('techtree', ENGINE_TECHTREE_PATH, { repo }, signal)

export const ENGINE_UNITS_PATH = '/engine/v1/units'

/**
 * Every unit's details (the rooms' CPU, memory and disk readings), as readUnits gives them: unit → detail → points, null
 * where the read failed (its reason is in the engine's evidence). The engine answers every detail of content/units by
 * the same ids; a detail it does not answer is null, so the room says it is not read.
 */
export async function readUnitsViaEngine(ids: Readonly<Record<string, readonly string[]>>, signal?: AbortSignal): Promise<UnitReads> {
  const d = await engineGet<{ units: Record<string, Record<string, UnitPoint[] | null>> | null }>('units', ENGINE_UNITS_PATH, undefined, signal)
  return Object.fromEntries(Object.entries(ids).map(([u, details]) => [u, Object.fromEntries(details.map(id => [id, d.units?.[u]?.[id] ?? null]))]))
}

export const ENGINE_TRAFFIC_PATH = '/engine/v1/traffic'

/** One trip as the engine streams it (bifrost-engine src/traffic.ts): the delivery and both ends' domains, or null. */
export type EngineTrip = { communication: string; id: string; type: string; consumer: string; at: string; from: string | null; to: string | null }

/** The engine's trips as City's traffic (tripsOf's rule): one drive per delivery; an end the map does not serve is counted, not drawn. */
export function tripsOfEngine(arrived: readonly EngineTrip[], places: ReadonlySet<string>): Traffic {
  const trips: Trip[] = []
  let unplaced = 0
  const seen = new Set<string>()
  for (const t of arrived) {
    if (seen.has(t.communication)) continue
    seen.add(t.communication)
    if (!t.from || !t.to || !places.has(t.from) || !places.has(t.to)) { unplaced++; continue }
    trips.push({ id: t.communication, kind: 'event', from: [t.from], to: [t.to], what: `${t.type} → ${t.consumer}` })
  }
  return { trips, unplaced }
}

const TRIP_CAP = 500
const RETRY_MS = 2000

/**
 * The traffic from the engine's stream (GET /engine/v1/traffic, SSE: hello, trip, state; a heartbeat comment): the
 * trips newest first, how the stream stands, resumed from the last trip id. The engine's reader replaces the
 * Console's own (BUS_CLIENT console), so City opens one stream or the other, never both (useCityContent): off, it opens nothing.
 */
export function useEngineTraffic(places: ReadonlySet<string>, enabled: boolean): TrafficRead {
  const [arrived, setArrived] = useState<EngineTrip[]>([])
  const [conn, setConn] = useState<{ connection: string; detail: string | null }>({ connection: 'connecting', detail: null })
  useEffect(() => {
    if (!enabled) return
    const abort = new AbortController()
    let cursor: string | undefined
    void (async () => {
      while (!abort.signal.aborted) {
        try {
          const headers = authHeaders()
          if (cursor) headers.set('Last-Event-ID', cursor)
          const r = await serverFetch('/engine/v1/traffic', { headers, signal: abort.signal, cache: 'no-store' })
          if (!r.ok || !r.body) throw new Error(`engine unreachable: HTTP ${r.status}`)
          const parser = new SseParser(), reader = r.body.getReader(), dec = new TextDecoder()
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            for (const m of parser.push(dec.decode(value, { stream: true })).messages) {
              const body = JSON.parse(m.data) as unknown
              if (m.event === 'trip') setArrived(list => [body as EngineTrip, ...list].slice(0, TRIP_CAP))
              else if (m.event === 'state') setConn(body as { connection: string; detail: string | null })
              else if (m.event === 'hello') setConn({ connection: 'live', detail: null })
            }
            cursor = parser.lastEventId ?? cursor
          }
          setConn({ connection: 'reconnecting', detail: 'the engine ended the stream' })
        } catch (error) {
          if (abort.signal.aborted) return
          const why = error instanceof Error ? error.message : String(error)
          setConn({ connection: 'reconnecting', detail: why.startsWith('engine unreachable') ? why : `engine unreachable: ${why}` })
        }
        await new Promise(res => setTimeout(res, RETRY_MS))
      }
    })()
    return () => abort.abort()
  }, [enabled])
  return { ...tripsOfEngine(arrived, places), ...conn }
}
