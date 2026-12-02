import { afterEach, describe, expect, it, vi } from 'vitest'

// 2026-12-02, engine migration (cockpit/ui-console/engine-migration-inventory-2026-12-02.md, rows 1–2): City reads its
// hardware through the UI engine where the engine serves /engine/v1/hardware. These hold the envelope (a failed read is
// an error with its reason, never empty data, never a quiet fall back) and that the engine's answer becomes the same
// model the direct read gives, with the firing alerts from the same read.
const fetched: string[] = []
let answer: unknown = null
let status = 200
vi.mock('@/api/client', () => ({ authHeaders: () => new Headers() }))
vi.mock('@/api/serverContact', () => ({
  serverFetch: async (url: string) => { fetched.push(url); return { ok: status < 400, status, json: async () => answer, text: async () => JSON.stringify(answer) } },
}))

import { engineGet, readDistrictViaEngine, readHardwareViaEngine, readTechtreeViaEngine, readUnitsViaEngine, tripsOfEngine, type EngineTrip } from '../cityEngine'
import { HARDWARE_QUERIES } from '@/domains/owner/city/gen2/content/hardware'

const env = (model: string, data: unknown, evidence: unknown[] = []) => ({ version: 1, model, capturedAt: '2026-12-02T04:30:00Z', provenance: 'live', identity: { epoch: 'e1', role: 'viewer' }, evidence, data })
afterEach(() => { fetched.length = 0; answer = null; status = 200 })

describe("the engine read, through the shell's api/engine.ts", () => {
  it('refuses another model; a failed read says which read and why', async () => {
    answer = env('techtree', {})
    await expect(engineGet('hardware', '/engine/v1/hardware')).rejects.toThrow(/not a v1 hardware answer/)
    answer = env('hardware', null, [{ source: '/api/v1/topology?env=prod', outcome: 'error', detail: 'HTTP 502' }])
    await expect(engineGet('hardware', '/engine/v1/hardware')).rejects.toThrow('engine hardware: /api/v1/topology?env=prod: HTTP 502')
  })
  it('says "engine unreachable" when the engine cannot be read', async () => {
    status = 502; answer = { error: 'bad gateway' }
    await expect(engineGet('hardware', '/engine/v1/hardware')).rejects.toThrow(/^engine unreachable/)
  })
})

describe('the hardware, through the engine', () => {
  it('is the topology and every query of hardwareQueries.json (one the engine left out is not read), and the alerts', async () => {
    const first = Object.keys(HARDWARE_QUERIES)[0]
    const alerts = [{ labels: { alertname: 'NodeDown', instance: '10.0.0.4:9100' }, state: 'firing' }]
    answer = env('hardware', { topology: [{ id: 'ubt-k3s-04' }], prom: { [first]: [{ value: 1 }] }, alerts, queries: {} })
    const r = await readHardwareViaEngine()
    expect(fetched).toEqual(['/engine/v1/hardware'])
    expect(r.hardware.topology).toEqual([{ id: 'ubt-k3s-04' }])
    expect(Object.keys(r.hardware.prom).sort()).toEqual(Object.keys(HARDWARE_QUERIES).sort())
    expect(r.hardware.prom[first as keyof typeof r.hardware.prom]).toEqual([{ value: 1 }])
    expect(Object.entries(r.hardware.prom).filter(([k]) => k !== first).every(([, v]) => v === null)).toBe(true)
    expect(r.alerts).toEqual(alerts)
  })
  it('a failed alerts read inside is null, so City says the alerts are not read rather than none firing', async () => {
    answer = env('hardware', { topology: [], prom: {}, alerts: null, queries: {} })
    expect((await readHardwareViaEngine()).alerts).toBeNull()
  })
})

describe('the districts and the tech tree, through the engine', () => {
  it('district: the holdings as the map gives them; techtree: the graph, unchanged', async () => {
    const holdings = { id: 'lineage', packages: [], groups: [], paths: [], workloads: [] }
    answer = env('district', { holdings, imports: { read: false, why: 'x' } })
    expect(await readDistrictViaEngine('lineage')).toEqual(holdings)
    answer = env('techtree', { version: 1, repo: 'bifrost-platform', domains: [], edges: [], shared_packages: [] })
    expect((await readTechtreeViaEngine('bifrost-platform')).repo).toBe('bifrost-platform')
    expect(fetched).toEqual(['/engine/v1/district?id=lineage', '/engine/v1/techtree?repo=bifrost-platform'])
  })
})

describe("the rooms' details, through the engine", () => {
  it('is every detail content/units declares, by the same ids; one the engine did not answer is not read (null)', async () => {
    answer = env('units', { units: { cpu: { cores: [{ labels: { instance: 'a' }, value: 16 }], temp: null } }, queries: {} })
    const r = await readUnitsViaEngine({ cpu: ['cores', 'temp', 'busy.core'], memory: ['total'] })
    expect(fetched).toEqual(['/engine/v1/units'])
    expect(r).toEqual({ cpu: { cores: [{ labels: { instance: 'a' }, value: 16 }], temp: null, 'busy.core': null }, memory: { total: null } })
  })
})

describe('the traffic, through the engine', () => {
  it('drives one trip per delivery between places the map serves; the rest are counted, not drawn', () => {
    const t = (communication: string, from: string | null, to: string | null): EngineTrip => ({ communication, id: communication, type: 'plan.changed', consumer: 'crew', at: '', from, to })
    const r = tripsOfEngine([t('a', 'plan', 'coordination'), t('a', 'plan', 'coordination'), t('b', 'plan', null), t('c', 'plan', 'nowhere')], new Set(['plan', 'coordination']))
    expect(r.trips).toEqual([{ id: 'a', kind: 'event', from: ['plan'], to: ['coordination'], what: 'plan.changed → crew' }])
    expect(r.unplaced).toBe(2)
  })
})
