import { tenantTargetScopeRule } from '@/domains/tenant/runtime-map/scopeAdapter'
import type { MatrixResponse, Target, TopologyNode, TopologyResponse } from '@/api/matrixTypes'
import { HARDWARE_ROWS, SCOPE_ROWS } from '@/lib/environments-catalog'

import type { ScopeTag } from '../contracts'
export type { ScopeTag, RuntimeMapSelection } from '../contracts'

export type ScopeLayer = {
  tag: ScopeTag
  component: string
  technology: string
  notes: string
  /** Matrix target ids associated with this scope layer */
  targetIds: string[]
  /** True when no matrix probes apply (planning-only) */
  plannedOnly: boolean
}

const PLANNED_ONLY_TAGS = new Set<ScopeTag>(['K3S', 'OBSERVE', 'AI', 'GITHUB'])

const TARGET_SCOPE_RULES: Array<{ match: (id: string) => boolean; tag: ScopeTag }> = [
  // ops-capabilities is the platform's token probe; api-ops is a Trade prefix on api-monitor (TD-55).
  { match: id => id === 'ops-capabilities', tag: 'PLATFORM' },
  tenantTargetScopeRule,
  { match: id => id === 'nginx-spa', tag: 'INFRA' },
  { match: id => id === 'postgres', tag: 'PG' },
  { match: id => id === 'redis', tag: 'REDIS' },
]

function matrixTargetToScopeTag(targetId: string): ScopeTag | null {
  for (const rule of TARGET_SCOPE_RULES) {
    if (rule.match(targetId)) return rule.tag
  }
  return null
}

export function buildScopeLayers(matrix: MatrixResponse | undefined): ScopeLayer[] {
  const targets = matrix?.targets ?? []
  const targetsByTag = new Map<ScopeTag, string[]>()

  for (const t of targets) {
    const tag = matrixTargetToScopeTag(t.id)
    if (tag == null) continue
    const list = targetsByTag.get(tag) ?? []
    list.push(t.id)
    targetsByTag.set(tag, list)
  }

  return SCOPE_ROWS.map(row => {
    const fromMatrix = targetsByTag.get(row.tag) ?? []
    const plannedOnly = PLANNED_ONLY_TAGS.has(row.tag) && fromMatrix.length === 0
    return {
      tag: row.tag,
      component: row.component,
      technology: row.technology,
      notes: row.notes,
      targetIds: fromMatrix,
      plannedOnly,
    }
  })
}

export function nodeToHardwareMeta(nodeId: string) {
  return HARDWARE_ROWS.find(h => h.id === nodeId)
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
