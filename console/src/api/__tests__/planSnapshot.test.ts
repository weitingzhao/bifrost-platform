import { describe, expect, it, vi, afterEach } from 'vitest'
import fixture from '../__fixtures__/plan-view-handler.json'
import legacy from '../__fixtures__/plan-view-handler-legacy.json'
import page2 from '../__fixtures__/plan-view-handler-page2.json'
import signoff from '../__fixtures__/plan-view-signoff.generated.json'
import { fetchPlanSnapshot, parsePlanSnapshot } from '../planSnapshot'

vi.mock('../serverContact', () => ({ serverFetch: vi.fn() }))
const { serverFetch } = await import('../serverContact')
const { setEngineLiveSnapshot } = await import('../engineGroupRead')
afterEach(() => vi.clearAllMocks())
describe('generated sign-off readiness contract', () => {
  it('accepts Not started only in owner_later, with an empty candidate list', () => {
    const view = parsePlanSnapshot(signoff, 'R4')
    expect(view.owner_waiting).toHaveLength(1)
    expect(view.owner_waiting[0]).toMatchObject({ readiness: 'Ready' })
    expect(view.owner_later).toHaveLength(2)
    expect(view.owner_later.find(row => row.readiness === 'Not started')).toMatchObject({
      plan_node_id: 'R4:4.3-1', candidate_evidence: [],
      reason: 'Work for this step has not started; no candidate evidence yet',
    })
  })
  it.each(['Not started', 'Blocked', 'Unknown'])('rejects %s in owner_waiting', readiness => {
    const value = structuredClone(signoff)
    value.owner_waiting[0].readiness = readiness
    expect(() => parsePlanSnapshot(value, 'R4')).toThrow(/readiness/)
  })
  it.each(['Ready', 'Unknown', 'Not Started'])('rejects %s in a later sign-off', readiness => {
    const value = structuredClone(signoff)
    value.owner_later[0].readiness = readiness
    expect(() => parsePlanSnapshot(value, 'R4')).toThrow(/readiness/)
  })
  // 2026-12-02: kept from acceptanceSignoff.test.tsx when the sign-off UI went; the server still sends candidates.
  it('parses Go-generated candidates and rejects response drift in the closed contract', () => {
    expect(signoff.owner_waiting[0].candidate_evidence.map(c => c.source)).toEqual(['external_work.report:ew_fixture', 'external_work.registration:ew_fixture', 'verification:v_fixture'])
    for (const mutate of [(x: Record<string, unknown>) => { delete x.candidate_evidence }, (x: Record<string, unknown>) => { x.candidate_evidence = null }, (x: Record<string, unknown>) => { x.candidate_evidence = [{ artifact_id: 'x', label: 'x', source: 'x', extra: true }] }]) {
      const changed = structuredClone(signoff); mutate(changed.owner_waiting[0])
      expect(() => parsePlanSnapshot(changed, 'R4')).toThrow()
    }
  })
})
describe('PV1 snapshot contract captured from the HTTP handler', () => {
  it('reads the adopted plan, external work and stable history boundary', () => {
    const view = parsePlanSnapshot(fixture, 'R4')
    expect(view.items).toHaveLength(12)
    expect(view.mainline.current?.plan_node_id).toBe('R4:4.1')
    expect(view.working).toHaveLength(1)
    expect(view.owner_later).toHaveLength(1)
    expect(view.owner_waiting).toEqual([])
    expect(view.freshness.owner_waiting).toMatch(/Partial/)
    expect(parsePlanSnapshot(page2, 'R4').recent_as_of).toBe(view.recent_as_of)
  })
  it('reads legacy nodes without manufacturing classification', () => {
    const view = parsePlanSnapshot(legacy, 'R2')
    expect(view.plan_version).toBe(0)
    expect(view.mainline.current).toBeNull()
    expect(view.working).toEqual([])
    expect(view.external_work).toHaveLength(1)
    expect(view.nodes.every(n => n.lane_kind === 'Unclassified')).toBe(true)
  })
  it.each([
    ['version', (x: Record<string, unknown>) => { x.schema = 'agentrt.plan_view_response/v2' }],
    ['external version', (x: Record<string, unknown>) => { x.working = [{ ...fixture.working[0], v: 2 }] }],
    ['missing list', (x: Record<string, unknown>) => { delete x.working }],
    ['null list', (x: Record<string, unknown>) => { x.owner_waiting = null }],
    ['prototype-named field', (x: Record<string, unknown>) => { Object.defineProperty(x, 'constructor', { value: 'unexpected', enumerable: true }) }],
    ['unknown field', (x: Record<string, unknown>) => { x.new_field = true }],
    ['malformed count', (x: Record<string, unknown>) => { x.coverage = { ...fixture.coverage, unregistered_work: '0' } }],
    ['wrong time', (x: Record<string, unknown>) => { x.as_of = 'not a date' }],
    ['unknown nested shape', (x: Record<string, unknown>) => { x.mainline = { ...fixture.mainline, fabricated: true } }],
    // The retired dispatch lane's half of the answer (store cut 3b-1) is refused, not read as empty.
    ['a tasks list', (x: Record<string, unknown>) => { x.tasks = [] }],
    ['an explain block', (x: Record<string, unknown>) => { x.explain = { status: 'pending' } }],
    ['a task row in working', (x: Record<string, unknown>) => { x.working = [{ task_id: 't_1', plan_node_id: 'R4:4.1-1', mission_id: 'M-1', title: 'task', state: 'running' }] }],
    ['an attempt row in finished_today', (x: Record<string, unknown>) => { x.finished_today = [{ attempt_id: 'a_1', task_id: 't_1', state: 'succeeded', ended_at: fixture.as_of, meaning: 'ended' }] }],
    ['a task wait in owner_waiting', (x: Record<string, unknown>) => { x.owner_waiting = [{ task_id: 't_1', plan_node_id: 'R4:4.1-1', reason: 'awaits the Owner', source: 'runtime' }] }],
    ['progress counted in tasks', (x: Record<string, unknown>) => { const nodes = structuredClone(fixture.nodes) as { execution_progress: Record<string, unknown> }[]; nodes[0].execution_progress.unit = 'tasks'; x.nodes = nodes }],
    ['dangling current path', (x: Record<string, unknown>) => { x.next = [{ ...fixture.next[0], plan_node_id: 'absent' }] }],
  ])('rejects %s instead of inventing zero', (_name, change) => {
    const value = structuredClone(fixture) as Record<string, unknown>
    change(value)
    expect(() => parsePlanSnapshot(value, 'R4')).toThrow(/Plan view/)
  })
  it('refuses a response belonging to another root', () => expect(() => parsePlanSnapshot(fixture, 'R3')).toThrow())
  // 2026-12-05, 10-cockpit/I92 (ZONE-2): read only through the engine (agents · plan-view), the cursor as it is.
  it('fetches one snapshot with an encoded root and cursor, forwards cancellation', async () => {
    setEngineLiveSnapshot({ routes: [], listed: { agents: ['plan-view'] } })
    vi.mocked(serverFetch).mockResolvedValue(new Response(JSON.stringify({ version: 1, model: 'agents', capturedAt: 'x', provenance: 'live', evidence: [], data: fixture })))
    const signal = new AbortController().signal
    await fetchPlanSnapshot('R4', signal, 'cursor+/=')
    const [url, init] = vi.mocked(serverFetch).mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/engine/v1/agents?read=plan-view&root=R4&recent_cursor=cursor%2B%2F%3D')
    expect(init.signal).toBe(signal)
  })
})
