import { serverFetch } from '@/api/serverContact'
import { readThroughEngine } from '@/api/engineGroupRead'
import type { StgSmokeResponse } from './deliveryTypes'

export async function fetchStgSmoke(): Promise<StgSmokeResponse> {
  return readThroughEngine('delivery', 'stg-smoke', {}, async () => {
    const r = await serverFetch('/api/v1/delivery/stg/smoke')
    if (!r.ok) throw new Error(`stg smoke: HTTP ${r.status}`)
    return r.json() as Promise<StgSmokeResponse>
  })
}
