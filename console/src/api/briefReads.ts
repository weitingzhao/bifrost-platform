import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'
import type { Evaluation, HookSets } from '@/pages/brief/briefModel'

/*
 * The brief's reads (#brief): the evaluation readout with the window before beside it, and the hosts' reported hooks
 * and skills. Both through the engine where it serves them (bus · evaluation, agents · agent-hooks), the platform's
 * answer unchanged; the catalogs of MCP tools and actions are their own pages' reads (governanceMcp, actions).
 */
export async function fetchBriefEvaluation(days: number, names: readonly string[], signal?: AbortSignal, compare = true): Promise<Evaluation> {
  const params: Record<string, string> = { days: String(days), name: names.join(',') }
  if (compare) params.compare = '1'
  const body = await readThroughEngine<unknown>('bus', 'evaluation', params, async () => {
    const r = await authedFetch('evaluation readings', `/api/v1/readings/evaluation?${new URLSearchParams(params)}`, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal)
  if (body == null || typeof body !== 'object' || !Array.isArray((body as Evaluation).readings)) throw new Error('evaluation readings: unexpected answer')
  return body as Evaluation
}

export async function fetchHookSets(signal?: AbortSignal): Promise<HookSets> {
  const body = await readThroughEngine<unknown>('agents', 'agent-hooks', {}, async () => {
    const r = await authedFetch('host hooks', '/api/v1/agent/hosts/hooks', signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal)
  if (body == null || typeof body !== 'object' || !Array.isArray((body as HookSets).hosts)) throw new Error('host hooks: unexpected answer')
  return body as HookSets
}
