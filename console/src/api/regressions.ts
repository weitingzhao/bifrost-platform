import { readThroughEngine } from '@/api/engineGroupRead'

/** A known regression on main, as GET /api/v1/bus/regressions answers it. */
export type Regression = { repo: string; introduced: string; impact: string; by: string; known_at: string }

/** The regressions recorded on repo's main and not yet fixed. */
export const fetchOpenRegressions = async (repo: string, signal?: AbortSignal): Promise<Regression[]> => {
  const value = await readThroughEngine<{ regressions?: unknown }>('bus', 'regressions', { repo, open: '1' }, signal)
  if (!Array.isArray(value.regressions)) throw new Error('Known regressions: the answer has no list')
  return value.regressions as Regression[]
}
