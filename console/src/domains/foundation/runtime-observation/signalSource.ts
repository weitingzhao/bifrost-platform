import { authedFetch, operatorToken, parseError } from '@/api/client'
import { readRouteThroughEngine, readThroughEngine, responseThroughEngine } from '@/api/engineGroupRead'

/**
 * Signals' platform reads, through the UI engine where it lists them (ZONE-2; 10-cockpit/I2). Each platform route
 * below is one of the engine's listed reads (GET /engine/v1/<group>?read=<name>), which answers the platform's JSON
 * unchanged (some add `detail` words, never change a field). The query's parameters go as the read's parameters.
 * A route the engine does not serve, or every route where no engine runs, is read direct as before; where the engine
 * is down the read fails with its reason (engineGroupRead.ts), never platform data in its place.
 *
 * Two platform routes the engine serves on routes of their own, the platform's answer unchanged as data (ENGINE_ROUTES):
 * domain status and the package graph. PromQL is never sent from here: Signals name a query the engine holds
 * (signalQueryPath), and where no engine serves it the read fails saying so.
 */
export const SIGNAL_READS: Readonly<Record<string, readonly [group: string, read: string]>> = {
  '/api/v1/bus/states': ['bus', 'states'],
  '/api/v1/bus/contract': ['bus', 'contract'],
  '/api/v1/bus/clients': ['bus', 'clients'],
  '/api/v1/bus/observe': ['bus', 'observe'],
  '/api/v1/bus/trace': ['bus', 'trace'],
  '/api/v1/bus/nextgen': ['bus', 'nextgen'],
  '/api/v1/bus/problems': ['bus', 'problems'],
  '/api/v1/bus/effect': ['bus', 'effect'],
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

/** Platform route → the engine's own route that passes it through (bifrost-engine domains.ts, district.ts). */
export const ENGINE_ROUTES: Readonly<Record<string, string>> = {
  '/api/v1/catalog/status': '/engine/v1/domains',
  '/api/v1/ci/domains': '/engine/v1/techtree',
}

/** A named PromQL query the engine holds (bifrost-engine config/signal-queries.json), `offset` minutes back. */
export const signalQueryPath = (name: string, offsetMinutes = 0) =>
  `/engine/v1/infra?read=telemetry.query&q=${encodeURIComponent(name)}${offsetMinutes ? `&offset=${offsetMinutes}` : ''}`

const PREFIX = 'Signal source'

/**
 * One Signals read as JSON: through the engine when it lists the route, else direct. A failed answer throws as
 * authedFetch does, so a reader's failure handling is the same either way (the engine's keepErrorBody reads come
 * back with the platform's status).
 */
export async function signalSource(path: string, signal?: AbortSignal): Promise<unknown> {
  const url = new URL(path, 'http://signals.local')
  const params = Object.fromEntries(url.searchParams)
  const direct = async () => (await authedFetch(PREFIX, path, signal ? { signal } : {})).json() as Promise<unknown>
  if (url.pathname === '/engine/v1/infra') {
    const { read = '', ...rest } = params
    return readThroughEngine('infra', read, rest, () => Promise.reject(new Error(`${read} ${rest.q ?? ''}: needs the UI engine, which does not serve it here`)), signal)
  }
  const route = ENGINE_ROUTES[url.pathname]
  if (route) return readRouteThroughEngine(route, params, direct, signal)
  const listed = SIGNAL_READS[url.pathname]
  if (!listed) return direct()
  const r = await responseThroughEngine(listed[0], listed[1], params, () => authedFetch(PREFIX, path, signal ? { signal } : {}), signal)
  if (!r.ok) throw await parseError(PREFIX, r, operatorToken())
  return r.json()
}
