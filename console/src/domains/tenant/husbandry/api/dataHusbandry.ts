import { readThroughEngine } from '@/api/engineGroupRead'
import { serverFetch } from '@/api/serverContact'
export type HusbandryLaneView = {
  id: string
  label: string
  verdict: string
  detail: string
  source?: string
}

export type DataHusbandrySnapshot = {
  generated_at: string
  overall: string
  detail: string
  lanes: HusbandryLaneView[]
  note?: string
}

/** Through the engine (group catalog) where it serves the read, else the platform route directly. */
export async function fetchDataHusbandry(): Promise<DataHusbandrySnapshot> {
  return readThroughEngine('catalog', 'data-husbandry', {}, async () => {
    const r = await serverFetch('/api/v1/data-husbandry')
    if (!r.ok) throw new Error(`data-husbandry: HTTP ${r.status}`)
    return r.json() as Promise<DataHusbandrySnapshot>
  })
}
