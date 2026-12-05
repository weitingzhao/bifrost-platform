import { authedFetch, operatorToken, parseError } from '@/api/client'
import { responseThroughEngine } from '@/api/engineGroupRead'

/**
 * Signals' platform reads, through the UI engine where it lists them (ZONE-2; 10-cockpit/I2). Each platform route
 * below is one of the engine's listed reads (GET /engine/v1/<group>?read=<name>), which answers the platform's JSON
 * unchanged (some add `detail` words, never change a field). The query's parameters go as the read's parameters.
 * A route the engine does not serve, or every route where no engine runs, is read direct as before; where the engine
 * is down the read fails with its reason (engineGroupRead.ts), never platform data in its place.
 *
 * Not listed yet, so still direct: PromQL (/api/v1/telemetry/promql; the engine reads named queries only), the
 * package graph (/api/v1/ci/domains) and domain status (/api/v1/catalog/status, which the engine serves as
 * /engine/v1/domains in another shape).
 */
export const SIGNAL_READS: Readonly<Record<string, readonly [group: string, read: string]>> = {
  '/api/v1/bus/states': ['bus', 'states'],
  '/api/v1/bus/contract': ['bus', 'contract'],
  '/api/v1/bus/clients': ['bus', 'clients'],
  '/api/v1/bus/observe': ['bus', 'observe'],
  '/api/v1/bus/trace': ['bus', 'trace'],
  '/api/v1/readings/evaluation': ['bus', 'evaluation'],
  '/api/v1/catalog/seats': ['catalog', 'seats'],
  '/api/v1/data-husbandry': ['catalog', 'data-husbandry'],
  '/api/v1/gitops/apps': ['delivery', 'gitops-apps'],
  '/api/v1/self-health': ['infra', 'self-health'],
  '/api/v1/telemetry/overview': ['infra', 'telemetry.overview'],
  '/api/v1/satellite/bus-deep': ['infra', 'satellite.bus-deep'],
  '/api/v1/plugins/ib-gateway/status': ['infra', 'ib-gateway.status'],
  '/api/v1/network/sla': ['infra', 'network.sla'],
  '/api/v1/cluster/observability': ['infra', 'cluster.observability'],
}

const PREFIX = 'Signal source'

/**
 * One Signals read as JSON: through the engine when it lists the route, else direct. A failed answer throws as
 * authedFetch does, so a reader's failure handling is the same either way (the engine's keepErrorBody reads come
 * back with the platform's status).
 */
export async function signalSource(path: string, signal?: AbortSignal): Promise<unknown> {
  const url = new URL(path, 'http://signals.local')
  const listed = SIGNAL_READS[url.pathname]
  if (!listed) return (await authedFetch(PREFIX, path, signal ? { signal } : {})).json()
  const params = Object.fromEntries(url.searchParams)
  const r = await responseThroughEngine(listed[0], listed[1], params, () => authedFetch(PREFIX, path, signal ? { signal } : {}), signal)
  if (!r.ok) throw await parseError(PREFIX, r, operatorToken())
  return r.json()
}
