import { describe, expect, it } from 'vitest'
import { LIVE_PATH, givenFrom, proposedFor } from '../gives'

/* m_01M9HQ9XA5 and m_01M9HS7PV5 (2026-12-10): what the platform gives, as its map says it, placed by the proposal until the map does. */
const MAP = { lines: [
  { seat: '6-compute', routes: [{ domain: 'compute', method: 'GET', path: '/api/v1/cluster/nodes' }, { domain: 'compute', method: 'POST', path: '/api/v1/cluster/nodes/{name}/cordon', category: 'Nodes' }, { domain: 'compute', method: 'GET', path: '/api/v1/cluster/odd' }], tools: [{ domain: 'compute', name: 'get_cluster_nodes', routes: ['/api/v1/cluster/nodes'] }], events: [{ domain: 'compute', type: 'node.changed' }] },
] }
const TOOLS = { tools: [{ name: 'get_cluster_nodes', description: 'The nodes of the cluster. More words.', level: 'read', method: 'GET', route: '/api/v1/cluster/nodes' }] }
const point = (labels: Record<string, string>, value: number) => ({ labels, value })
const answers: Record<string, unknown> = {
  '/api/v1/catalog/capabilities': MAP, '/api/v1/mcp/tools': TOOLS, '/api/v1/bus/contract': { topics: [{ type: 'node.changed', domain: 'compute' }, { type: 'only.on.bus', domain: 'compute' }] },
  '/api/v1/bus/observe?hours=168': { listening: { topics: [{ type: 'node.changed', last_event: { at: '2026-12-10T20:00:00Z' } }] } }, [LIVE_PATH]: { reads: { params: {} } }, '/health': { namespace: 'bifrost-platform' },
}
const get = async (path: string) => {
  if (path.startsWith('/api/v1/telemetry/promql')) {
    const q = decodeURIComponent(path.split('q=')[1]!), end = !q.includes('offset')
    if (q.includes('http_requests_total')) return { points: end ? [point({ handler: '/api/v1/cluster/nodes', method: 'GET', status: '2xx' }, 9), point({ handler: '/api/v1/cluster/odd', method: 'GET', status: '4xx' }, 3)] : [] }
    return { points: end ? [point({ tool: 'get_cluster_nodes', status: '2xx' }, 4)] : [] }
  }
  if (path in answers) return answers[path]
  throw new Error('HTTP 404')
}

describe('what the platform gives', () => {
  it('each thing once, placed by the map where it says, else by the proposal, which says it is one', async () => {
    const g = await givenFrom(get), by = (k: string) => g.things.find(t => `${t.kind} ${t.id}` === k)!
    expect(g.whole).toBe(true)
    expect(by('interface POST /api/v1/cluster/nodes/{name}/cordon')).toMatchObject({ domain: 'compute', category: 'Nodes', writes: true })
    expect(by('interface POST /api/v1/cluster/nodes/{name}/cordon').proposed).toBeUndefined()
    const p = proposedFor('interface', 'GET /api/v1/cluster/nodes')!
    expect(by('interface GET /api/v1/cluster/nodes')).toMatchObject({ domain: p.domain, category: p.category, proposed: true, writes: false, answer: { ok: true } })
    expect(by('service get_cluster_nodes')).toMatchObject({ means: 'The nodes of the cluster.', writes: false, from: ['GET /api/v1/cluster/nodes'], answer: { ok: true } })
    expect(by('event node.changed').answer).toMatchObject({ ok: true })
    expect(by('event only.on.bus')).toMatchObject({ domain: 'compute' })
    expect(g.things.filter(t => t.id === 'node.changed')).toHaveLength(1)
  })
  it('what refused each time it was asked is not tried, with why; what the proposal does not name has no category', async () => {
    const odd = (await givenFrom(get)).things.find(t => t.id === 'GET /api/v1/cluster/odd')!
    expect(odd).toMatchObject({ untried: expect.stringContaining('refused (HTTP 4xx)') })
    expect(odd.category).toBeUndefined()
  })
  // m_01M9JXVDV1 (2026-12-11): the domains write what their interfaces and events mean, and their category, in the map.
  it('what the map says a thing means and its category are the domain’s own words, before its tool’s', async () => {
    const map = { lines: [{ ...MAP.lines[0]!, routes: [{ ...MAP.lines[0]!.routes[0]!, means: 'Which nodes there are', category: 'Nodes' }], events: [{ domain: 'compute', type: 'node.changed', means: 'A node came or went', category: 'Nodes', stream: true }] }] }
    const g = await givenFrom(async p => (p === '/api/v1/catalog/capabilities' ? map : get(p))), by = (k: string) => g.things.filter(t => `${t.kind} ${t.id}` === k)
    expect(by('interface GET /api/v1/cluster/nodes')).toEqual([expect.objectContaining({ means: 'Which nodes there are', about: 'The nodes of the cluster. More words.', category: 'Nodes' })])
    expect(by('event node.changed')).toEqual([expect.objectContaining({ means: 'A node came or went', category: 'Nodes' })])
    for (const t of g.things.filter(t => t.category === 'Nodes')) expect(t.proposed).toBeUndefined()
  })
  // sdk-audit's grades.md, the Owner's of 2026-12-11 (m_01M9K39E52): how each did over a week, for its score.
  it('how each did in the week: what answered in time, what failed counted once; a refusal is the asker’s', async () => {
    const L = { handler: '/api/v1/cluster/nodes', method: 'GET' }
    const g = await givenFrom(async p => {
      const q = p.includes('promql') ? decodeURIComponent(p.split('q=')[1]!) : ''
      if (!q.includes('[7d]')) return get(p)
      if (q.includes('http_requests_total')) return { points: [point({ ...L, status: '2xx' }, 90.2), point({ ...L, status: '5xx' }, 10), point({ ...L, status: '4xx' }, 50)] }
      if (q.includes('http_request_duration_seconds_count')) return { points: [point(L, 150)] }
      if (q.includes('http_request_duration_seconds_bucket')) return { points: [point(L, 145)] }
      return { points: [] }
    })
    expect(g.things.find(t => t.id === 'GET /api/v1/cluster/nodes')!.held).toEqual({ days: 7, asked: 100, passed: 87, quick: 97 })
    expect(g.things.find(t => t.id === 'GET /api/v1/cluster/odd')!.held).toBeUndefined()
  })
  it('what was not read is said, and the rest is there', async () => {
    const g = await givenFrom(async p => (p === '/api/v1/mcp/tools' ? Promise.reject(new Error('HTTP 503')) : get(p)))
    expect(g.why).toContain('what its tools say of themselves (HTTP 503)')
    expect(g.things.length).toBeGreaterThan(3)
  })
})
