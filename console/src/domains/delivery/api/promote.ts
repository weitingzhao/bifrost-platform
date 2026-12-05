import { readThroughEngine } from '@/api/engineGroupRead'
import type { StgSmokeResponse } from './deliveryTypes'

export async function fetchStgSmoke(): Promise<StgSmokeResponse> {
  return readThroughEngine('delivery', 'stg-smoke', {})
}
