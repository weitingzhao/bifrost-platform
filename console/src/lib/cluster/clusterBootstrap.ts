import type { ClusterNamespacesResponse } from '@/api/clusterTypes'

/*
 * Whether the cluster's bootstrap is done comes from GET /cluster/namespaces (bootstrap.done / missing, checked by
 * the platform against clusters.yaml's bifrost_namespaces); the console keeps no list of core namespaces.
 */

export type BootstrapState = { done: boolean; missing: string[] } | undefined

/** The platform's bootstrap verdict; undefined while the list is read or where the platform gives none. */
export const bootstrapOf = (resp: Pick<ClusterNamespacesResponse, 'bootstrap'> | undefined): BootstrapState => resp?.bootstrap

/** Show bootstrap shortcuts when metrics-server is missing or the platform says namespaces are missing; unknown is not missing. */
export function clusterBootstrapNeedsActions(metricsOk: boolean, bootstrap: BootstrapState): boolean {
  if (!metricsOk) return true
  return bootstrap != null && !bootstrap.done
}
