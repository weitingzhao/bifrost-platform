import type { Target, TopologyResponse } from '@/api/matrixTypes'
import type { RuntimeMapSelection } from '@/domains/foundation/runtime-map/contracts'

export function tenantSuggestedQuestion(topology: TopologyResponse | undefined, selection: RuntimeMapSelection): string | undefined {
  if (selection?.kind === 'target' && selection.id.startsWith('api-')) {
    return `Matrix target ${selection.id} is failing in ${topology?.environment ?? 'env'}. List likely root causes and a read-only verification checklist, using the topology and matrix as read.`
  }
  return undefined
}

export function tenantFailureQuestion(fails: Target[], env?: string): string | undefined {
  if (fails.length > 0 && fails.every(t => t.id.startsWith('api-'))) {
    return `All or most Trade API matrix targets are failing on ${env ?? 'this environment'}. Propose ordered root-cause checks from the topology and matrix as read, without write actions.`
  }
  return undefined
}
