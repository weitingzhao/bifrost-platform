import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'

/**
 * GET /api/v1/bus/effect — what the bus's work does, each reading computed
 * from its source when asked (2026-11-17, ISSUE-29: what the communication
 * work does could not be seen). A reading the platform could not take carries
 * `unmeasured` instead of a value.
 */
/** `when` is absent on an item with `n` when the engine is not serving (the engine words it from `n`). */
export type BusEffectItem = { what: string; when?: string; n?: number; ref?: string }
export type BusEffectRow = {
  key: string
  label: string
  /** Worded by the UI engine from the platform's facts; absent on the platform's own answer. */
  value?: string
  /** What the value is compared with: a baseline the system took at a time, or the previous window; absent when there is none. */
  before?: string
  before_kind?: 'baseline' | 'previous'
  how: string
  unmeasured?: string
  items?: BusEffectItem[]
}
export type BusEffect = { generated_at: string; env: string; rows: BusEffectRow[] }

export async function fetchBusEffect(): Promise<BusEffect> {
  const body = await readThroughEngine('bus', 'effect', {}, async () =>
    (await (await authedFetch('bus effect', '/api/v1/bus/effect')).json()) as BusEffect)
  return { ...body, rows: body.rows ?? [] }
}
