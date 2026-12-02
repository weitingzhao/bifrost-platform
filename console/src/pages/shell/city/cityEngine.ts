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

export const ENGINE_DISTRICT_PATH = '/engine/v1/district'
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
