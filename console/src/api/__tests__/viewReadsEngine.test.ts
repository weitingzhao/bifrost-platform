// 2026-12-05, I28 (ZONE-2): these views read the platform directly though engine 0.24.0 lists every read they use;
// each now goes through the engine when it lists the read, and keeps its platform read where it does not.
import { afterEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))

import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { fetchLatestEvents, fetchEventsAfter } from '@/api/agentRuntimeEvents'
import { fetchCITimings } from '@/api/ciTimings'
import { fetchCommitDelivery } from '@/api/deliveryStages'
import { fetchLawRegister } from '@/api/lawRegister'
import { fetchLedgerLine, fetchLedgerLines } from '@/api/ledgerLines'
import { fetchLineReadings } from '@/api/lineReadings'
import { fetchQuestionList } from '@/api/questions'
import { fetchSeatCard, fetchTeam } from '@/api/seatCard'
import { fetchAgentThreads } from '@/api/agentThreads'
import { fetchCoordinatorNote } from '@/api/agentRuntimeBus'

afterEach(() => wire.read.mockReset())

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown, evidence: unknown[] = []) => ({ version: 1, model: 'x', capturedAt: '2026-12-05T00:00:00Z', provenance: 'live', evidence, data })
const LIVE = {
  routes: [],
  listed: {
    agents: ['events', 'laws', 'ledger-lines', 'ledger-line', 'questions', 'team'],
    bus: ['evaluation'], catalog: ['seat'], delivery: ['timings', 'stages'],
  },
}
const asked = (i: number) => {
  const url = new URL(String(wire.read.mock.calls[i][0]), 'http://x')
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) }
}

// 2026-12-05 (ZONE-2): these views read the platform directly; the engine serves each read, passed through unchanged.
it('reads the ledgers, laws, seat card, team and line readings through the engine where it lists them', async () => {
  setEngineLiveSnapshot(LIVE)

  wire.read.mockResolvedValueOnce(json(envelope({ lines: [], computed_at: 'c' })))
  expect(await fetchLedgerLines()).toEqual({ lines: [], computed_at: 'c', window: undefined })
  expect(asked(0)).toEqual({ path: '/engine/v1/agents', query: { read: 'ledger-lines' } })

  wire.read.mockResolvedValueOnce(json(envelope({ id: '5-approvals', items: [] })))
  expect((await fetchLedgerLine('5-approvals')).id).toBe('5-approvals')
  expect(asked(1).query).toEqual({ read: 'ledger-line', line: '5-approvals' })

  wire.read.mockResolvedValueOnce(json(envelope({ laws: [{ id: 'LAW-1' }] })))
  expect(await fetchLawRegister()).toEqual([{ id: 'LAW-1' }])
  expect(asked(2).query).toEqual({ read: 'laws' })

  wire.read.mockResolvedValueOnce(json(envelope({ seat: { seat: 'company-coordinator' }, as_of: 'a', domains: [] })))
  expect((await fetchSeatCard('company-coordinator')).seat.seat).toBe('company-coordinator')
  expect(asked(3)).toEqual({ path: '/engine/v1/catalog', query: { read: 'seat', id: 'company-coordinator' } })

  wire.read.mockResolvedValueOnce(json(envelope({ seat: 'company-coordinator', reports: [] })))
  expect((await fetchTeam('company-coordinator')).reports).toEqual([])
  expect(asked(4).query).toEqual({ read: 'team', seat: 'company-coordinator' })

  wire.read.mockResolvedValueOnce(json(envelope({ readings: [{ name: 'line_owner_asks', labels: { domain: 'd' }, value: 2 }] })))
  expect((await fetchLineReadings()).get('d')?.line_owner_asks?.value).toBe(2)
  expect(asked(5)).toEqual({ path: '/engine/v1/bus', query: { read: 'evaluation', days: '7', name: 'line_ci_success_ratio,line_owner_wait_p50_seconds,line_owner_asks' } })
})

it('reads CI timings by name through the engine, and the questions with the session label the engine passes on', async () => {
  setEngineLiveSnapshot(LIVE)

  wire.read.mockResolvedValueOnce(json(envelope({ as_of: 'a', retained: 0, limit: 60, runs: [] })))
  expect((await fetchCITimings('bifrost-land', undefined, undefined, 'bifrost-platform')).runs).toEqual([])
  expect(asked(0)).toEqual({ path: '/engine/v1/delivery', query: { read: 'timings', name: 'bifrost-land', limit: '60', repo: 'bifrost-platform' } })

  wire.read.mockResolvedValueOnce(json(envelope({ questions: [] })))
  await fetchQuestionList('all').catch(() => undefined)
  expect(asked(1).query).toEqual({ read: 'questions', status: 'all' })
  expect(new Headers((wire.read.mock.calls[1][1] as RequestInit).headers).get('X-Bifrost-Session')).toBe('owner-console')
})

it('reads the latest events through the engine; reading on from a cursor, which the engine does not take, stays direct', async () => {
  setEngineLiveSnapshot(LIVE)
  wire.read.mockResolvedValueOnce(json(envelope({ events: [], next: '1.2' })))
  expect(await fetchLatestEvents({ types: ['a.b'], limit: 5, before: 9 })).toEqual({ events: [], next: '1.2' })
  expect(asked(0)).toEqual({ path: '/engine/v1/agents', query: { read: 'events', limit: '5', types: 'a.b', before_event_id: '9' } })

  wire.read.mockResolvedValueOnce(json({ events: [], next: '1.3' }))
  expect(await fetchEventsAfter('1.2', { types: ['a.b'], limit: 5 })).toEqual({ events: [], next: '1.3' })
  expect(asked(1)).toEqual({ path: '/api/v1/agentrt/events', query: { after: '1.2', limit: '5', types: 'a.b' } })
})

it('keeps a commit nobody handed in as none through the engine, by the platform 404 body it keeps', async () => {
  setEngineLiveSnapshot(LIVE)
  wire.read.mockResolvedValueOnce(json(envelope({ error: 'not_found' }, [{ source: '/api/v1/agentrt/delivery', outcome: 'error', receivedAt: 'x', status: 404 }])))
  expect(await fetchCommitDelivery('abcdef1')).toEqual({ state: 'none' })
  expect(asked(0)).toEqual({ path: '/engine/v1/delivery', query: { read: 'stages', commit: 'abcdef1' } })
})

// 2026-12-05, I28 second batch: engine 0.25.0 lists agents/threads and agents/thread-messages, which these views read directly.
it('reads the threads and the coordinator thread through the engine once it lists them', async () => {
  setEngineLiveSnapshot({ routes: [], listed: { agents: ['threads', 'thread-messages'] } })
  wire.read.mockResolvedValueOnce(json(envelope({ threads: [{ thread: 't1' }] })))
  expect((await fetchAgentThreads()).threads).toEqual([{ thread: 't1' }])
  expect(asked(0)).toEqual({ path: '/engine/v1/agents', query: { read: 'threads' } })

  wire.read.mockResolvedValueOnce(json(envelope({ actor: 'owner', with: 'thread:c', messages: [{ from: 'thread:c', to: 'owner', kind: 'note', body: 'b', created_at: 'a' }] })))
  expect((await fetchCoordinatorNote('thread:c')).note).toEqual({ body: 'b', at: 'a' })
  expect(asked(1)).toEqual({ path: '/engine/v1/agents', query: { read: 'thread-messages', with: 'thread:c', limit: '50' } })
})
