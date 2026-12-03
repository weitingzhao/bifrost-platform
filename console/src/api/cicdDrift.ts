import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'

/*
 * GET /api/v1/delivery/cicd-drift (api/internal/cicddrift): the newest pass comparing what infra main defines under
 * k8s/cicd/ with the cluster's objects of the same name, and the actuation policy the apply pipeline reads
 * (ConfigMap bifrost-actuation-policy) with the platform's copy (TD-616).
 */

export type CicdObject = { kind: string; name: string; file?: string }
export type CicdDiffer = CicdObject & { paths: string[] }
export type CicdPolicy = { read: boolean; same: boolean; error?: string }
export type CicdDriftRecord = {
  infra_commit: string; read_at: string; compared: number
  differ_count: number; not_live_count: number
  differ: CicdDiffer[]; not_live: CicdObject[]
  policy: CicdPolicy; policy_same: boolean
}
/** recorded false: no pass has been written yet; every: how often a pass runs. */
export type CicdDrift = { recorded: boolean; every: string; at?: string; record?: CicdDriftRecord }

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

export async function fetchCicdDrift(signal?: AbortSignal): Promise<CicdDrift> {
  const value: unknown = await readThroughEngine('delivery', 'cicd-drift', {}, async () =>
    await (await authedFetch('cicd drift', '/api/v1/delivery/cicd-drift', { signal })).json() as unknown, signal)
  if (!record(value) || typeof value.recorded !== 'boolean') throw new Error('cicd drift: the answer has no recorded flag')
  if (value.recorded) {
    const r = value.record
    if (!record(r) || typeof r.differ_count !== 'number' || typeof r.not_live_count !== 'number' || !Array.isArray(r.differ)
      || !Array.isArray(r.not_live) || !record(r.policy) || typeof r.policy_same !== 'boolean') {
      throw new Error('cicd drift: the record is incomplete')
    }
  }
  return value as CicdDrift
}
