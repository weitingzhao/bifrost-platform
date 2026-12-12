import { describe, expect, it } from 'vitest'
import { buildBlocks } from '../briefModel'
import type { BriefSources } from '../briefCells'
import { parseBriefHash } from '../briefSpec'
import { readTimesOf } from '../readTimesBlocks'

// 2026-12-08, BRIEF-SPEC 5j (Owner: widgets and summaries open slowly): the engine's own read times, slowest first,
// so a read's owner sees it. Values as PROD's Prometheus answered on 2026-12-08 (engine_read_seconds, last day).
const pt = (read: string, value: number, handler = '/engine/v1/agents') => ({ labels: { handler, read }, value })
const answer = {
  p90: { points: [pt('ledger-lines', 6.23), pt('laws', 3.99, '/engine/v1/bus'), pt('telemetry.overview', 10, '/engine/v1/infra'), pt('seats', 0.31, '/engine/v1/catalog')] },
  p50: { points: [pt('ledger-lines', 2.1), pt('laws', 0.9, '/engine/v1/bus'), pt('telemetry.overview', 1.2, '/engine/v1/infra'), pt('seats', 0.05, '/engine/v1/catalog')] },
  calls: { points: [pt('ledger-lines', 1400), pt('laws', 80, '/engine/v1/bus'), pt('telemetry.overview', 12, '/engine/v1/infra'), pt('seats', 2600, '/engine/v1/catalog')] },
}

describe('slowest reads', () => {
  it('joins the three answers by group and read', () => {
    const ts = readTimesOf(answer)
    expect(ts.find(t => t.read === 'laws')).toEqual({ group: 'bus', read: 'laws', p90: 3.99, p50: 0.9, calls: 80 })
    expect(() => readTimesOf({ p90: {}, p50: answer.p50, calls: answer.calls })).toThrow(/unexpected answer/)
  })

  it('lists the reads slowest first and counts the slow ones on its card', () => {
    const spec = parseBriefHash('#brief?b=plugin-read-times')
    const src = { evaluation: { ok: true, data: { readings: [] } }, 'src:read-times': { ok: true, data: readTimesOf(answer) } } as unknown as BriefSources
    const [b] = buildBlocks(spec, src)
    expect(b!.rows.map(r => r[0]!.text)).toEqual(['telemetry.overview', 'ledger-lines', 'laws', 'seats'])
    expect(b!.rows[0]![1]!.text).toBe('≥ 10 s')
    expect(b!.rows[3]![1]!.text).toBe('310 ms')
    expect(b!.card!.main.value).toBe('3')
    expect(b!.card!.exceptions.map(e => e.text)).toEqual(['telemetry.overview', 'ledger-lines', 'laws'])
    expect(b!.card!.state).toBe('watch')
  })

  it('says why when the read failed, never 0', () => {
    const src = { evaluation: { ok: true, data: { readings: [] } }, 'src:read-times': { ok: false, reason: 'engine: unknown query engine.reads.slow' } } as unknown as BriefSources
    const [b] = buildBlocks(parseBriefHash('#brief?b=plugin-read-times'), src)
    expect(b!.card!.state).toBe('unmeasured')
    expect(b!.empty).toMatch(/unknown query/)
  })
})
