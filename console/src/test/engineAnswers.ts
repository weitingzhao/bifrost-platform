import type { EngineLive } from '@/api/engineLive'

/*
 * For tests whose fixtures are platform answers (10-cockpit/I92, ZONE-2): every view reads through the UI engine, and
 * the engine passes the platform's answer through unchanged as its data. engineFromPlatform answers the engine's
 * requests from a test's platform stub: GET /engine/v1/live with every read below, and an engine read with the answer
 * the stub gives for the platform route behind it, in the engine's envelope. A route not mapped here goes to the stub
 * as it is (writes, the reads the engine does not serve).
 */

type Path = string | ((p: Record<string, string>) => string)
const q = (p: Record<string, string>, ...drop: string[]) => {
  const rest = new URLSearchParams(Object.entries(p).filter(([k]) => !drop.includes(k)))
  return rest.size ? `?${rest}` : ''
}
const at = (base: string): Path => p => `${base}${q(p)}`
const MARKET = '/api/v1/plugins/market-data/api/market'
/** The engine's named telemetry queries (infra telemetry.query) as the PromQL it sends. */
const NAMED_QUERY: Record<string, (nodes: string) => string> = {
  'nodes.reboot': () => 'bifrost_node_reboot_required == 1',
  'nodes.reboot.since': () => 'bifrost_node_reboot_required_since_seconds',
  'daemonsets.gaps': () => 'kube_daemonset_status_number_unavailable + kube_daemonset_status_number_misscheduled > 0',
  'pods.on.nodes': nodes => `kube_pod_info{node=~"${nodes.split(',').join('|')}"}`,
}
const FLEX = '/api/v1/plugins/flex-query/api/flex'

/** group → read → the platform route it passes through (parameters as the query unless the route names them). */
export const ENGINE_READ_PATHS: Readonly<Record<string, Readonly<Record<string, Path>>>> = {
  infra: {
    cluster: at('/api/v1/cluster'),
    'cluster.nodes': at('/api/v1/cluster/nodes'),
    'cluster.governance': at('/api/v1/cluster/governance'),
    'cluster.service-readiness': at('/api/v1/cluster/service-readiness'),
    'cluster.postgres': at('/api/v1/cluster/postgres'),
    'cluster.postgres-backup': at('/api/v1/cluster/postgres/backup-status'),
    'cluster.data-freshness': at('/api/v1/cluster/data-freshness'),
    'cluster.data-clone-schedule': at('/api/v1/cluster/data-clone/schedule'),
    'cluster.redis': at('/api/v1/cluster/redis'),
    'cluster.node-power': p => `/api/v1/cluster/nodes/${encodeURIComponent(p.node)}/power`,
    'cluster.placement': at('/api/v1/cluster/placement'),
    'cluster.metrics': at('/api/v1/cluster/metrics'),
    'cluster.observability': at('/api/v1/cluster/observability'),
    'cluster.namespaces': at('/api/v1/cluster/namespaces'),
    'cluster.workloads': at('/api/v1/cluster/workloads'),
    'cluster.events': at('/api/v1/cluster/events'),
    'cluster.pod-logs': p => `/api/v1/cluster/workloads/pods/${encodeURIComponent(p.ns)}/${encodeURIComponent(p.pod)}/logs${q(p, 'ns', 'pod')}`,
    'network.status': at('/api/v1/network/status'),
    'network.audit': at('/api/v1/network/audit'),
    'network.devices': at('/api/v1/network/devices'),
    'network.clients': at('/api/v1/network/clients'),
    'network.anomalies': at('/api/v1/network/anomalies'),
    'network.sla': at('/api/v1/network/sla'),
    'ib-gateway.status': at('/api/v1/plugins/ib-gateway/status'),
    'ib-gateway.self-heal': at('/api/v1/plugins/ib-gateway/self-heal'),
    matrix: at('/api/v1/matrix'),
    'satellite.bus-deep': at('/api/v1/satellite/bus-deep'),
    topology: at('/api/v1/topology'),
    context: at('/api/v1/context'),
    'self-health': at('/api/v1/self-health'),
    environments: at('/api/v1/environments'),
    plugins: at('/api/v1/plugins'),
    'mcp.overview': at('/api/v1/mcp/overview'),
    'mcp.tools': at('/api/v1/mcp/tools'),
    'telemetry.overview': at('/api/v1/telemetry/overview'),
    'telemetry.targets': at('/api/v1/telemetry/targets'),
    'telemetry.alerts': at('/api/v1/telemetry/alerts'),
    // The engine keeps the PromQL of its named queries; a stub answers the query the platform would get.
    'telemetry.query': p => `/api/v1/telemetry/promql?${new URLSearchParams({ q: NAMED_QUERY[p.q]?.(p.nodes ?? '') ?? p.q })}`,
    'auth.capabilities': at('/api/v1/auth/capabilities'),
  },
  delivery: {
    audit: at('/api/v1/audit'),
    'cicd-drift': at('/api/v1/delivery/cicd-drift'),
    compare: at('/api/v1/delivery/compare'),
    'gitops-apps': at('/api/v1/gitops/apps'),
    'pipeline-runs': p => `/api/v1/delivery/pipelines/${encodeURIComponent(p.name)}/runs`,
    pipelines: at('/api/v1/delivery/pipelines'),
    'prod-judgements': at('/api/v1/delivery/prod-judgements'),
    'ready-queue': at('/api/v1/delivery/ready-queue'),
    'release-policy': at('/api/v1/release-policy'),
    'release-window': at('/api/v1/delivery/release-window'),
    released: at('/api/v1/delivery/released'),
    releases: at('/api/v1/releases'),
    'run-logs': p => `/api/v1/delivery/runs/${encodeURIComponent(p.id)}/logs${q(p, 'id')}`,
    'running-images': at('/api/v1/releases/running-images'),
    stages: at('/api/v1/agentrt/delivery'),
    'stg-smoke': at('/api/v1/delivery/stg/smoke'),
    'supply-chain': at('/api/v1/delivery/supply-chain'),
    timings: p => `/api/v1/delivery/pipelines/${encodeURIComponent(p.name)}/timings${q(p, 'name')}`,
    unreleased: at('/api/v1/delivery/unreleased'),
  },
  bus: {
    ...Object.fromEntries(['clients', 'contract', 'effect', 'events', 'nextgen', 'observe', 'problems', 'regressions', 'states', 'trace'].map(r => [r, at(`/api/v1/bus/${r}`)])),
    evaluation: at('/api/v1/readings/evaluation'),
  },
  catalog: {
    'ci-changes': at('/api/v1/ci/changes'),
    'ci-scorecard': at('/api/v1/ci/scorecard'),
    'data-husbandry': at('/api/v1/data-husbandry'),
    index: at('/api/v1/catalog/index'),
    instruments: at('/api/v1/governance/instruments'),
    overlap: at('/api/v1/catalog/overlap'),
    repositories: at('/api/v1/catalog/repositories'),
    search: at('/api/v1/catalog/search'),
    seat: at('/api/v1/catalog/seat'),
    seats: at('/api/v1/catalog/seats'),
    'services-manifest': at('/api/v1/catalog/services-manifest'),
    unperceived: at('/api/v1/catalog/unperceived'),
    users: at('/api/v1/catalog/users'),
    workforce: at('/api/v1/catalog/workforce'),
  },
  agents: {
    actions: at('/api/v1/actions'),
    'agent-bridge': at('/api/v1/agent/bridge'),
    'agent-deploy': at('/api/v1/agent/deploy'),
    'agent-hooks': at('/api/v1/agent/hosts/hooks'),
    approval: p => `/api/v1/approvals/${encodeURIComponent(p.id)}`,
    'approval-readings': at('/api/v1/readings/approvals'),
    approvals: at('/api/v1/approvals'),
    artifact: p => `/api/v1/agentrt/artifacts/${encodeURIComponent(p.artifact)}`,
    artifacts: at('/api/v1/agentrt/artifacts'),
    checklist: at('/api/v1/checklist/signals'),
    events: at('/api/v1/agentrt/events'),
    laws: at('/api/v1/agentrt/laws'),
    'ledger-debt': at('/api/v1/agentrt/ledger/debt'),
    'ledger-line': p => `/api/v1/agentrt/ledger/lines/${encodeURIComponent(p.line)}${q(p, 'line')}`,
    'ledger-lines': at('/api/v1/agentrt/ledger/lines'),
    letters: at('/api/v1/agentrt/letters'),
    lineage: at('/api/v1/lineage'),
    'lineage-branches': at('/api/v1/lineage/branches'),
    'owner-issues': at('/api/v1/agentrt/owner-issues'),
    'patrol-runs': at('/api/v1/patrol/runs'),
    'patrol-skills': at('/api/v1/patrol/skills'),
    plan: at('/api/v1/agentrt/plan'),
    'plan-pace': at('/api/v1/agentrt/plan-pace'),
    'plan-view': at('/api/v1/agentrt/plan-view'),
    progress: at('/api/v1/agentrt/progress'),
    question: p => `/api/v1/questions/${encodeURIComponent(p.id)}`,
    questions: at('/api/v1/questions'),
    records: at('/api/v1/records'),
    'seat-board': at('/api/v1/agentrt/seats'),
    'session-manifests': at('/api/v1/agent/sessions/manifests'),
    tasks: at('/api/v1/agentrt/tasks'),
    team: at('/api/v1/agentrt/team'),
    'team-idle': at('/api/v1/agentrt/team-idle'),
    'thread-messages': at('/api/v1/agentrt/messages/thread'),
    threads: at('/api/v1/agent/threads'),
    'units-config': at('/api/v1/units/config'),
    'units-full-ci': at('/api/v1/units/full-ci'),
    'units-plan': at('/api/v1/units/plan'),
    'units-runs': at('/api/v1/units/runs'),
  },
  tenant: {
    'market.plugin-status': at('/api/v1/plugins/market-data/status'),
    'flex.plugin-status': at('/api/v1/plugins/flex-query/status'),
    'research.status': at('/api/v1/research/status'),
    'market.doctor': at(`${MARKET}/doctor`),
    'market.docs': p => `${MARKET}/docs/${p.slug}`,
    'market.capabilities': at(`${MARKET}/capabilities`),
    'market.coverage-dimensions': at(`${MARKET}/coverage/dimensions`),
    'market.queue-history': at(`${MARKET}/ingest/queue-history`),
    'market.quality-score': at(`${MARKET}/coverage/quality-score`),
    'market.chain-headline': at(`${MARKET}/coverage/chain-headline`),
    'market.db-summary': at(`${MARKET}/coverage/db-summary`),
    'market.inventory': at(`${MARKET}/coverage/inventory`),
    'market.watchlist': at(`${MARKET}/coverage/watchlist`),
    'market.bar-quality-detail': at(`${MARKET}/coverage/bar-quality-detail`),
    'market.stock-day-gap': at(`${MARKET}/coverage/stock-day-gap`),
    'market.contracts': at(`${MARKET}/coverage/contracts`),
    'market.greeks': at(`${MARKET}/coverage/greeks`),
    'market.daily-checklist': at(`${MARKET}/daily-checklist`),
    'market.snapshot-quality-detail': at(`${MARKET}/coverage/snapshot-quality-detail`),
    'market.universe-count': at(`${MARKET}/reference/tickers/universe-count`),
    'market.status': at(`${MARKET}/status`),
    'market.source-void': at(`${MARKET}/readiness/source-void`),
    'market.snapshot-coverage': at(`${MARKET}/readiness/snapshot-coverage`),
    'market.vendor-gap': at(`${MARKET}/readiness/vendor-gap`),
    'market.date-coverage': at(`${MARKET}/readiness/date-coverage`),
    'market.financials-by-type': at(`${MARKET}/readiness/financials-by-instrument-type`),
    'market.financials-fill-rate': at(`${MARKET}/readiness/financials-fill-rate`),
    'market.financials-coverage-symbols': at(`${MARKET}/readiness/financials-coverage-symbols`),
    'market.sepa-gaps': at(`${MARKET}/stocks/fundamentals/sepa/gaps`),
    'market.overview-coverage': at(`${MARKET}/reference/tickers/overview-coverage`),
    'market.related-coverage': at(`${MARKET}/reference/tickers/related-coverage`),
    'market.ingest-jobs': at(`${MARKET}/ingest/jobs`),
    'market.ingest-kinds': at(`${MARKET}/ingest/kinds`),
    'market.queue-summary': at(`${MARKET}/ingest/queue-summary`),
    'market.queue-dashboard': at(`${MARKET}/ingest/queue-dashboard`),
    'market.ingest-history': at(`${MARKET}/ingest/history`),
    'flex.ops-check': at(`${FLEX}/ops/check`),
    'flex.freshness-kpis': at(`${FLEX}/dashboard/freshness-kpis`),
    'flex.ingest-kinds': at(`${FLEX}/ingest/kinds`),
    'flex.ingest-jobs': at(`${FLEX}/ingest/jobs`),
    'flex.queue-summary': at(`${FLEX}/ingest/queue-summary`),
    'flex.queue-dashboard': at(`${FLEX}/ingest/queue-dashboard`),
    'flex.db-summary': at(`${FLEX}/coverage/db-summary`),
    'flex.freshness': at(`${FLEX}/coverage/freshness`),
    'flex.config-summary': at(`${FLEX}/config/summary`),
    'flex.raw-peek': at(`${FLEX}/coverage/raw-peek`),
  },
}

/** The engine's own routes that pass one platform route through unchanged as their data. */
export const ENGINE_ROUTE_PATHS: Readonly<Record<string, Path>> = {
  '/engine/v1/techtree': at('/api/v1/ci/domains'),
  '/engine/v1/domains': at('/api/v1/catalog/status'),
}

/** Reads whose failure body the engine keeps (keepErrorBody), with the platform's status in the evidence. */
export const KEEP_ERROR_BODY: ReadonlySet<string> = new Set([
  'infra:network.status', 'infra:network.audit', 'infra:network.devices', 'infra:network.clients', 'infra:network.anomalies',
  'infra:network.sla', 'infra:ib-gateway.status', 'delivery:stages', 'agents:plan', 'tenant:market.plugin-status', 'tenant:flex.plugin-status',
])

/** An engine that lists every read and route above (the shape of GET /engine/v1/live). */
export const ENGINE_FOR_TESTS: EngineLive = {
  routes: [...Object.keys(ENGINE_READ_PATHS).map(g => `/engine/v1/${g}`), ...Object.keys(ENGINE_ROUTE_PATHS), '/engine/v1/communication', '/engine/v1/hardware', '/engine/v1/report', '/engine/v1/delivery/lanes', '/engine/v1/district'],
  listed: Object.fromEntries(Object.entries(ENGINE_READ_PATHS).map(([g, reads]) => [g, Object.keys(reads)])),
}

/** The platform route behind an engine request, or null when it is not one this maps. */
export function platformPathOf(input: string): { path: string; key: string } | null {
  const url = new URL(input, 'http://console.test')
  const params = Object.fromEntries(url.searchParams)
  const route = ENGINE_ROUTE_PATHS[url.pathname]
  if (route) return { path: typeof route === 'string' ? route : route(params), key: url.pathname }
  const m = /^\/engine\/v1\/([a-z]+)$/.exec(url.pathname)
  const { read = '', ...rest } = params
  const path = m ? ENGINE_READ_PATHS[m[1]]?.[read] : undefined
  if (!m || !path) return null
  return { path: typeof path === 'string' ? path : path(rest), key: `${m[1]}:${read}` }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/**
 * A fetch that answers the engine from a platform stub: /engine/v1/live lists ENGINE_FOR_TESTS, a mapped engine read
 * calls `platform` with its platform route (and the request's init) and wraps the answer as the engine does: data the
 * platform's JSON on a 2xx, on a failure null (or the body for KEEP_ERROR_BODY reads) with the status and words in the
 * evidence. A stub that throws (network error, abort) throws through. Anything else goes to `platform` unchanged.
 */
export function engineFromPlatform(platform: Fetch): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> {
  return async (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (raw.split('?')[0].endsWith('/engine/v1/live')) return json({ live: true, reads: { routes: ENGINE_FOR_TESTS.routes, listed: ENGINE_FOR_TESTS.listed } })
    const behind = platformPathOf(raw)
    if (!behind) return platform(raw, init)
    const r = await platform(behind.path, init)
    const text = await r.text()
    let body: unknown
    try { body = text ? JSON.parse(text) : null } catch { body = null }
    const words = (body && typeof body === 'object' ? ((body as { error?: unknown; message?: unknown }).error ?? (body as { message?: unknown }).message) : undefined) ?? text
    const evidence = [{ source: behind.path, receivedAt: '2026-12-05T00:00:00Z', status: r.status, outcome: r.ok ? 'read' : 'error',
      ...(r.ok ? {} : { detail: `${typeof words === 'string' && words ? `${words} ` : ''}(HTTP ${r.status})` }) }]
    const data = r.ok || KEEP_ERROR_BODY.has(behind.key) ? body : null
    return json({ version: 1, model: behind.key, capturedAt: '2026-12-05T00:00:00Z', provenance: 'live', evidence, data })
  }
}
