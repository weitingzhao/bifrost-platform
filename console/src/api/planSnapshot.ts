import { readThroughEngine } from './engineGroupRead'
import { parsePlanSnapshot, type PlanSnapshot } from './planSnapshotSchema'
export { parsePlanSnapshot } from './planSnapshotSchema'
export type { PlanSnapshot, PlanNode, PlanItem, PlanEdge, PlanWork, ExternalWork } from './planSnapshotSchema'

/** The plan view through the engine's agents/plan-view; the engine takes the platform's recent_cursor (base64url, up to
 *  1024 characters) as it is. */
export async function fetchPlanSnapshot(root: string, signal?: AbortSignal, cursor = ''): Promise<PlanSnapshot> {
  const value = await readThroughEngine<unknown>('agents', 'plan-view', { root, recent_cursor: cursor || undefined }, signal)
  return parsePlanSnapshot(value, root)
}
