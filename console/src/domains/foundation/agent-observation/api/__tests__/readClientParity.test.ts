// @vitest-environment jsdom
// 2026-11-16 read-client migration: preserve the complete HTTP boundary, not only imported names.
// 2026-12-05, 10-cockpit/I92 (ZONE-2): these clients read only through the UI engine now; the boundary checked is the
// engine read (group, read, parameters), its answer passed through, and a failed read failing with the engine's reason.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as delivery from '@/domains/delivery/api/delivery'
import * as releases from '@/domains/delivery/api/releases'
import * as promote from '@/domains/delivery/api/promote'
import * as releasePolicy from '@/domains/delivery/api/releasePolicy'
import * as agentOps from '@/domains/foundation/agent-observation/api/agentOps'
import * as checklist from '@/domains/foundation/checklist/api/checklist'
import * as marketDataDocs from '@/domains/tenant/market-observation/api/marketDataDocs'
import * as marketDataCapabilities from '@/domains/tenant/market-observation/api/marketDataCapabilities'
import * as marketDataDimensions from '@/domains/tenant/market-observation/api/marketDataDimensions'
import * as marketDataQueueHistory from '@/domains/tenant/market-observation/api/marketDataQueueHistory'
const transport = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: transport.request }))
vi.mock('@/lib/platformAuth', () => ({ getPlatformOperatorToken: () => '' }))
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { ENGINE_FOR_TESTS } from '@/test/engineAnswers'
const calls = [
{ name: "window", call: () => delivery.fetchReleaseWindow(), path: "/engine/v1/delivery", query: { read: "release-window" } },
{ name: "pipelines", call: () => delivery.fetchDeliveryPipelines(), path: "/engine/v1/delivery", query: { read: "pipelines" } },
{ name: "runs encoded", call: () => delivery.fetchPipelineRuns("a/b c"), path: "/engine/v1/delivery", query: { read: "pipeline-runs", name: "a/b c" } },
{ name: "supply", call: () => delivery.fetchSupplyChain(), path: "/engine/v1/delivery", query: { read: "supply-chain" } },
{ name: "compare encoded", call: () => delivery.fetchCompare("repo x", "ready/a", "main+1"), path: "/engine/v1/delivery", query: { read: "compare", repo: "repo x", from: "ready/a", to: "main+1" } },
{ name: "logs encoded", call: () => delivery.fetchPipelineRunLogs("run/a", "ns x"), path: "/engine/v1/delivery", query: { read: "run-logs", id: "run/a", ns: "ns x" } },
{ name: "logs default", call: () => delivery.fetchPipelineRunLogs("run"), path: "/engine/v1/delivery", query: { read: "run-logs", id: "run" } },
{ name: "logs empty ns", call: () => delivery.fetchPipelineRunLogs("run", ""), path: "/engine/v1/delivery", query: { read: "run-logs", id: "run" } },
{ name: "images", call: () => releases.fetchRunningImages(), path: "/engine/v1/delivery", query: { read: "running-images" } },
{ name: "records default", call: () => releases.fetchReleaseRecords(), path: "/engine/v1/delivery", query: { read: "releases", limit: "100" } },
{ name: "records zero", call: () => releases.fetchReleaseRecords(0), path: "/engine/v1/delivery", query: { read: "releases", limit: "0" } },
{ name: "smoke", call: () => promote.fetchStgSmoke(), path: "/engine/v1/delivery", query: { read: "stg-smoke" } },
{ name: "policy", call: () => releasePolicy.fetchReleasePolicy(), path: "/engine/v1/delivery", query: { read: "release-policy" } },
{ name: "deploy observation", call: () => agentOps.fetchAgentDeployStatus(), path: "/engine/v1/agents", query: { read: "agent-deploy" } },
{ name: "bridge", call: () => agentOps.fetchAgentBridge(), path: "/engine/v1/agents", query: { read: "agent-bridge" } },
{ name: "checklist", call: () => checklist.fetchChecklistSignals(), path: "/engine/v1/agents", query: { read: "checklist" } },
{ name: "docs", call: () => marketDataDocs.fetchMarketDataDoc("blueprint"), path: "/engine/v1/tenant", query: { read: "market.docs", slug: "blueprint" } },
{ name: "capabilities", call: () => marketDataCapabilities.fetchMarketDataCapabilities(), path: "/engine/v1/tenant", query: { read: "market.capabilities" } },
{ name: "dimensions", call: () => marketDataDimensions.fetchCoverageDimensions(), path: "/engine/v1/tenant", query: { read: "market.coverage-dimensions" } },
{ name: "queue optional", call: () => marketDataQueueHistory.fetchQueueHistory(12), path: "/engine/v1/tenant", query: { read: "market.queue-history", hours: "12" } },
{ name: "queue encoded", call: () => marketDataQueueHistory.fetchQueueHistory(0, "bars / daily"), path: "/engine/v1/tenant", query: { read: "market.queue-history", hours: "0", kind: "bars / daily" } },
]
const envelope = (data: unknown, evidence: unknown[] = [{ source: '/api/v1/x', outcome: 'read', receivedAt: 'x', status: 200 }]) =>
  new Response(JSON.stringify({ version: 1, model: 'm', capturedAt: '2026-12-05T00:00:00Z', provenance: 'live', evidence, data }))
beforeEach(() => { transport.request.mockReset(); setEngineLiveSnapshot(ENGINE_FOR_TESTS) })
describe('read-client engine boundary', () => {
  it.each(calls)('$name sends one GET engine read with its parameters and passes the answer through', async ({ call, path, query, name }) => {
    const body = { ok: true, data: { marker: 'nested' }, marker: 'whole', cells: [{ lane: 'platform' }], records: [{ run: 'r' }], status: { namespace: 'cicd' } }
    transport.request.mockResolvedValue(envelope(body))
    const result = await call()
    expect(transport.request).toHaveBeenCalledTimes(1)
    const [input, init] = transport.request.mock.calls[0]
    const url = new URL(String(input), 'http://x')
    expect(url.pathname).toBe(path)
    expect(Object.fromEntries(url.searchParams)).toEqual(query)
    expect(init?.method ?? 'GET').toBe('GET')
    expect(init?.body).toBeUndefined()
    expect(init?.signal).toBeUndefined()
    if (name === 'images') expect(result).toEqual({ cells: body.cells, error: undefined })
    else if (name.startsWith('records')) expect(result).toEqual({ status: body.status, records: body.records, error: undefined })
    else if (['docs', 'dimensions'].includes(name) || name.startsWith('queue')) expect(result).toEqual(body.data)
    else expect(result).toEqual(body)
  })
  it.each(calls)('$name keeps a failed platform read visible with the engine reason', async ({ call, query }) => {
    transport.request.mockResolvedValue(envelope(null, [{ source: '/api/v1/x', outcome: 'error', receivedAt: 'x', status: 503, detail: 'HTTP 503' }]))
    await expect(call()).rejects.toThrow(`${query.read} (engine): HTTP 503`)
  })
  it.each(calls)('$name fails visibly when the engine request is aborted', async ({ call, query }) => {
    transport.request.mockRejectedValue(new DOMException('request aborted', 'AbortError'))
    await expect(call()).rejects.toThrow(new RegExp(`^${query.read} \\(engine\\): UI engine not reached: .*request aborted`))
  })
  it('keeps release-list missing values as the existing empty collections', async () => {
    transport.request.mockImplementation(() => Promise.resolve(envelope({})))
    expect(await releases.fetchRunningImages()).toEqual({ cells: [], error: undefined })
    expect(await releases.fetchReleaseRecords()).toEqual({ status: {}, records: [], error: undefined })
  })
  it('retains plugin not-ok errors rather than returning an empty dataset', async () => {
    transport.request.mockImplementation(() => Promise.resolve(envelope({ ok: false })))
    await expect(marketDataDocs.fetchMarketDataDoc('calibration')).rejects.toThrow('market docs calibration: not ok')
    await expect(marketDataDimensions.fetchCoverageDimensions()).rejects.toThrow('coverage dimensions: not ok')
    await expect(marketDataQueueHistory.fetchQueueHistory(1)).rejects.toThrow('queue history: not ok')
  })
})
