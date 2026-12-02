import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'

/** One judgement of the PROD head-release loop, as GET /api/v1/delivery/prod-judgements answers it (headrelease.ProdJudgement). */
export type ProdJudgement = {
  at: string
  /** The repository the judgement judged; "" for records kept before the platform recorded it (or a field it did not send). */
  repo: string
  result: string
  record: { verdict?: string; from?: string; to?: string; commits?: number | string; failing?: string[]; reasons?: Record<string, string>; run?: string; text?: string }
}
export type ProdJudgements = { mode: string; judgements: ProdJudgement[] }

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** The newest judgements of the last 7 days, newest first. */
export const fetchProdJudgements = async (signal?: AbortSignal): Promise<ProdJudgements> => {
  const value: unknown = await readThroughEngine<unknown>('delivery', 'prod-judgements', { limit: '5' },
    async () => (await authedFetch('PROD judgements', '/api/v1/delivery/prod-judgements?limit=5', { signal })).json(), signal)
  if (!record(value) || typeof value.mode !== 'string' || !Array.isArray(value.judgements)
    || !value.judgements.every(j => record(j) && typeof j.at === 'string' && typeof j.result === 'string' && record(j.record)
      && (j.repo === undefined || typeof j.repo === 'string'))) {
    throw new Error('PROD judgements: incomplete answer; why PROD was held is not known')
  }
  const judgements = (value.judgements as Record<string, unknown>[]).map(j => ({ ...j, repo: typeof j.repo === 'string' ? j.repo : '' }))
  return { ...(value as unknown as ProdJudgements), judgements: judgements as unknown as ProdJudgement[] }
}

