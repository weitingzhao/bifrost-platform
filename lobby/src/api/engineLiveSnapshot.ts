import type { EngineLive } from '@/api/engineLive'

/*
 * The engine's list of what it serves (GET /engine/v1/live), held once for every grouped read. Kept apart from the
 * reads themselves, with no runtime imports, so the test setup can seed it without loading the network modules.
 * undefined: not read yet; null: no engine in this environment; otherwise the engine's list.
 */
let snapshot: EngineLive | null | undefined
let generation = 0

/** Hold the engine's answer (null: no engine; undefined: read it again on next use). */
export function setEngineLiveSnapshot(live: EngineLive | null | undefined): void {
  snapshot = live
  generation += 1
}

export const engineLiveSnapshot = (): EngineLive | null | undefined => snapshot

/** Bumped on every set, so a read in flight under an older one does not overwrite a newer answer. */
export const engineLiveGeneration = (): number => generation
