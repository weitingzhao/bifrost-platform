import { afterEach, expect, it, vi } from 'vitest'
const wire = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => wire.read(...a) }))
vi.mock('@/api/client', async original => ({ ...(await original<typeof import('@/api/client')>()), authedFetch: (_label: string, path: string, init?: RequestInit) => wire.read(path, init) }))
import { fetchHandedTasks } from '@/api/briefReads'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'

const list = { for: 'thread:local_ui', tasks: [] }
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
const envelope = (data: unknown, evidence: unknown[] = []) => ({ version: 1, model: 'agents', capturedAt: '2026-12-04T00:00:00Z', provenance: 'live', evidence, data })
afterEach(() => wire.read.mockReset())

// 2026-12-04, UI chief of staff, standard 8: the task list follows the brief's engine/platform read pattern.
it('reads the listed task read through the engine, and the platform when it is not listed', async () => {
  setEngineLiveSnapshot({ routes: [], listed: { agents: ['tasks'] }, params: { agents: { tasks: { for: {}, state: {} } } } })
  wire.read.mockResolvedValueOnce(json(envelope(list)))
  expect(await fetchHandedTasks('local_ui')).toEqual(list)
  let url = new URL(wire.read.mock.calls[0][0], 'http://test')
  expect(url.pathname).toBe('/engine/v1/agents')
  expect(Object.fromEntries(url.searchParams)).toEqual({ read: 'tasks', for: 'thread:local_ui', state: 'all' })
  setEngineLiveSnapshot({ routes: [], listed: { agents: ['ledger-line'] } })
  wire.read.mockResolvedValueOnce(json(list))
  expect(await fetchHandedTasks('thread:local_ui')).toEqual(list)
  url = new URL(wire.read.mock.calls[1][0], 'http://test')
  expect(url.pathname).toBe('/api/v1/agentrt/tasks')
  expect(Object.fromEntries(url.searchParams)).toEqual({ for: 'thread:local_ui', state: 'all' })
})

// 2026-12-04, standard 8: an engine read failure must remain a not-read reason, with no silent fallback or zero.
it('keeps the engine failure reason without falling back to a platform empty list', async () => {
  setEngineLiveSnapshot({ routes: [], listed: { agents: ['tasks'] } })
  wire.read.mockResolvedValueOnce(json(envelope(null, [{ source: '/api/v1/agentrt/tasks', outcome: 'error', receivedAt: 'x', detail: 'HTTP 503' }])))
  await expect(fetchHandedTasks('local_ui')).rejects.toThrow('tasks (engine): HTTP 503')
  expect(wire.read).toHaveBeenCalledTimes(1)
})
