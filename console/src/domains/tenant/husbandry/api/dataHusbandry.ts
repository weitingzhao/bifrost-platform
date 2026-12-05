import { readThroughEngine } from '@/api/engineGroupRead'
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

/** Through the engine (group catalog). */
export async function fetchDataHusbandry(): Promise<DataHusbandrySnapshot> {
  return readThroughEngine('catalog', 'data-husbandry', {})
}
