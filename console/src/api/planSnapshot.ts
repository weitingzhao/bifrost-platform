import { authedFetch } from './client'
import { readThroughEngine } from './engineGroupRead'
import { parsePlanSnapshot, type PlanSnapshot } from './planSnapshotSchema'
export { parsePlanSnapshot } from './planSnapshotSchema'
export type { PlanSnapshot, PlanNode, PlanItem, PlanEdge, PlanWork, ExternalWork } from './planSnapshotSchema'

/** The engine's id pattern for plan-view's recent_cursor (bifrost-engine agentsReads.ts). */
const ENGINE_ID = /^[A-Za-z0-9:._-]{1,128}$/

export async function fetchPlanSnapshot(root: string, signal?: AbortSignal, cursor = ''): Promise<PlanSnapshot> {
  const query = new URLSearchParams({ root })
  if (cursor) query.set('recent_cursor', cursor)
  const platformRead = async (): Promise<unknown> => (await authedFetch('Plan view', `/api/v1/agentrt/plan-view?${query}`, { signal })).json()
  // The engine takes a cursor of at most 128 id characters; a longer one (the platform's base64 cursor can be) reads the platform.
  const value = cursor === '' || ENGINE_ID.test(cursor)
    ? await readThroughEngine<unknown>('agents', 'plan-view', { root, recent_cursor: cursor || undefined }, platformRead, signal)
    : await platformRead()
  return parsePlanSnapshot(value, root)
}
