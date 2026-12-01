import type { MatrixResponse, Target, TopologyNode, TopologyResponse } from '@/api/matrixTypes'

import type { ScopeTag } from '../contracts'
export type { ScopeTag, RuntimeMapSelection } from '../contracts'

export type ScopeLayer = {
  tag: ScopeTag
  component: string
  technology: string
  notes: string
  /** Matrix target ids probed in this layer */
  targetIds: string[]
  /** Kept for the layer shape; a layer exists only because the matrix probes something in it. */
  plannedOnly: boolean
}

/**
 * The software layers are the matrix's own categories (GET /matrix Target.category), in the order the matrix lists
 * them. A layer the platform does not probe is not on this list: there is no hand-written catalogue of the stack.
 */
export function buildScopeLayers(matrix: MatrixResponse | undefined): ScopeLayer[] {
  const by = new Map<string, string[]>()
  for (const t of matrix?.targets ?? []) {
    const key = t.category || 'uncategorised'
    by.set(key, [...(by.get(key) ?? []), t.id])
  }
  return [...by.entries()].map(([tag, targetIds]) => ({
    tag,
    component: tag.replace(/_/g, ' '),
    technology: '',
    notes: '',
    targetIds,
    plannedOnly: false,
  }))
}


/**
 * A host's roles as the topology the platform serves says them (config/topology.yaml through GET /api/v1/topology),
 * never a description written into the console: "k3s_agent · cicd_build" reads "k3s agent · cicd build".
 * No roles is said as such.
 */
export function hostRoleSummary(node: Pick<TopologyNode, 'compose_roles' | 'k3s_roles'>, roleView: 'compose' | 'k3s'): string | undefined {
  const roles = roleView === 'compose' ? node.compose_roles : node.k3s_roles
  if (!roles || roles.length === 0) return undefined
  return roles.map(r => r.replace(/_/g, ' ')).join(' · ')
}

/** The card's line: the view's roles, or the other view's when this one names none (a K3s-only node in the Compose view). */
export function hostRoleLine(node: Pick<TopologyNode, 'compose_roles' | 'k3s_roles'>, roleView: 'compose' | 'k3s'): string | undefined {
  const other = roleView === 'compose' ? 'k3s' : 'compose'
  const own = hostRoleSummary(node, roleView)
  if (own) return own
  const theirs = hostRoleSummary(node, other)
  return theirs ? `${other === 'k3s' ? 'K3s' : 'Compose'}: ${theirs}` : undefined
}

/** A K3s server (control plane) per the topology's roles: where the cluster's own page is reached from. */
export const isK3sServer = (node: Pick<TopologyNode, 'k3s_roles' | 'in_k3s_cluster'>): boolean =>
  node.in_k3s_cluster && node.k3s_roles.some(r => r.startsWith('k3s_server'))

export function filterTargetsForNode(
  node: TopologyNode | undefined,
  matrix: MatrixResponse | undefined,
): Target[] {
  if (!node || !matrix) return []
  const ids = new Set(node.matrix_services?.map(s => s.id) ?? [])
  return matrix.targets.filter(t => ids.has(t.id))
}

export function filterScopeLayersForNode(
  node: TopologyNode | undefined,
  layers: ScopeLayer[],
): ScopeLayer[] {
  if (!node) return layers
  const serviceIds = new Set(node.matrix_services?.map(s => s.id) ?? [])
  if (serviceIds.size === 0) return []

  return layers
    .map(layer => ({
      ...layer,
      targetIds: layer.targetIds.filter(id => serviceIds.has(id)),
    }))
    .filter(layer => layer.targetIds.length > 0 || layer.plannedOnly)
}

export function filterNodesByTarget(
  targetId: string,
  topology: TopologyResponse,
): string[] {
  return topology.nodes
    .filter(n => n.matrix_services?.some(s => s.id === targetId))
    .map(n => n.id)
}

export function countServiceStats(services: TopologyNode['matrix_services'] | undefined): {
  total: number
  fail: number
  ok: number
} {
  const list = services ?? []
  let fail = 0
  let ok = 0
  for (const s of list) {
    if (s.reachability === 'fail') fail += 1
    else if (s.reachability === 'ok' || s.reachability === 'degraded') ok += 1
  }
  return { total: list.length, fail, ok }
}

export function getEdge(topology: TopologyResponse, edgeId: string) {
  return topology.edges.find(e => e.id === edgeId)
}

export function filterEdgesByTarget(
  targetId: string,
  topology: TopologyResponse,
): string[] {
  return topology.edges.filter(e => e.matrix_target === targetId).map(e => e.id)
}

export function getNode(topology: TopologyResponse, nodeId: string): TopologyNode | undefined {
  return topology.nodes.find(n => n.id === nodeId)
}

export function getTarget(matrix: MatrixResponse | undefined, targetId: string): Target | undefined {
  return matrix?.targets.find(t => t.id === targetId)
}

export function getScopeLayer(layers: ScopeLayer[], tag: ScopeTag): ScopeLayer | undefined {
  return layers.find(l => l.tag === tag)
}
