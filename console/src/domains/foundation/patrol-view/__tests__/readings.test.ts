import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { ENGINE_FOR_TESTS } from '@/test/engineAnswers'
import { fetchPatrolRuns, fetchPatrolSkills } from '../readings'
const fetch = vi.hoisted(() => vi.fn())
vi.mock('@/api/serverContact', () => ({ serverFetch: fetch }))
// 2026-12-05, 10-cockpit/I92 (ZONE-2): patrol skills and runs read only through the engine (agents · patrol-skills, patrol-runs).
beforeEach(() => setEngineLiveSnapshot(ENGINE_FOR_TESTS))
afterEach(() => vi.resetAllMocks())
const envelope = (data: unknown, evidence: unknown[] = []) => ({ ok: true, status: 200, json: async () => ({ version: 1, model: 'agents', capturedAt: 'x', provenance: 'live', evidence, data }) })
const asked = (i: number) => { const u = new URL(String(fetch.mock.calls[i][0]), 'http://x'); return [u.pathname, Object.fromEntries(u.searchParams)] }
it('asks the engine with the limits and passes the complete payloads through', async () => {
 const skills = { skills: [{ id: 'one', enabled: false }] }, runs = { runs: [{id:'r'}], total: 1 }
 fetch.mockResolvedValueOnce(envelope(skills)).mockResolvedValueOnce(envelope(runs)).mockResolvedValueOnce(envelope(runs))
 expect(await fetchPatrolSkills()).toEqual(skills)
 expect(await fetchPatrolRuns()).toEqual(runs)
 expect(await fetchPatrolRuns(100)).toEqual(runs)
 expect([asked(0), asked(1), asked(2)]).toEqual([['/engine/v1/agents', { read: 'patrol-skills' }], ['/engine/v1/agents', { read: 'patrol-runs', limit: '50' }], ['/engine/v1/agents', { read: 'patrol-runs', limit: '100' }]])
})
it('keeps a failed read visible with the engine reason', async () => {
 fetch.mockResolvedValue(envelope(null, [{ source: '/api/v1/patrol', outcome: 'error', receivedAt: 'x', status: 503, detail: 'HTTP 503' }]))
 await expect(fetchPatrolSkills()).rejects.toThrow('patrol-skills (engine): HTTP 503')
 await expect(fetchPatrolRuns()).rejects.toThrow('patrol-runs (engine): HTTP 503')
})
