import { queryOptions, useQuery } from '@tanstack/react-query'
import { authedFetch } from '@/api/client'
import { snapshotOf } from '../runtime-observation/read'
import { capturedFromEngine, ENGINE_HARDWARE_PATH, type EngineHardware } from './engineHardware'

/** Host adapter only. The engine receives ObservationSnapshot v1, never credentials or HTTP payloads.
 * The hardware and its monitoring alerts are read through the UI engine (GET /engine/v1/hardware, engineHardware.ts);
 * where no engine answers, the read fails with that reason instead of falling back to a second copy of the reads. */
export function hardwareObservationOptions() {
  return queryOptions({
    queryKey: ['runtime-observation', 'hardware', 'engine'] as const,
    queryFn: async ({ signal }) => {
      const reads = capturedFromEngine(await (await authedFetch('Runtime observation', ENGINE_HARDWARE_PATH, { signal })).json() as EngineHardware)
      // Cancellation must not publish a partial snapshot.
      signal.throwIfAborted()
      return snapshotOf(reads, 'live')
    },
    staleTime: 30_000,
    refetchInterval: 30_000,
  })
}

/** Opt in to hardware + monitoring alerts only; no communication, operations, menus or workflow actions. */
export function useHardwareObservation() {
  return useQuery(hardwareObservationOptions())
}

export { domainStatusObservationOptions, LIGHTS_ONLY, useDomainStatusObservation } from './domainStatus'
