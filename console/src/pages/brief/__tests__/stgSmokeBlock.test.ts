import { describe, expect, it } from 'vitest'
import { stgSmokeBlock, stgSmokeOf, STG_SMOKE_SOURCE } from '../stgSmokeBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

const now = Date.parse('2026-12-09T07:00:00Z')
const spec = parseBriefHash('#brief?b=stg-smoke')
const key = `src:${STG_SMOKE_SOURCE.name}` as const
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'x: HTTP 502' } : { ok: true, data: stgSmokeOf(body) } }) as unknown as BriefSources

// 2026-12-09, 3-4-verify-release-ci: stg-smoke (I85). ANSWER is get_stg_smoke's real answer of 2026-12-09, cut to three
// targets; the down one is the same answer with one probe failing.
const ANSWER = {
  cluster_id: 'bifrost-bootstrap', reachability: 'ok', detail: '',
  targets: [
    { id: 'stg-frontend', url: 'http://192.168.10.73:30880/', reachability: 'ok', detail: 'HTTP 200' },
    { id: 'stg-api-monitor', url: 'http://192.168.10.73:30880/api/monitor/status', reachability: 'ok', detail: 'HTTP 200' },
    { id: 'stg-api-market', url: 'http://192.168.10.73:30880/api/market/health', reachability: 'ok', detail: 'HTTP 200' },
  ],
  generated_at: '2026-12-09T06:56:43.203139115Z',
}
const DOWN = { ...ANSWER, targets: [...ANSWER.targets.slice(0, 2), { ...ANSWER.targets[2], reachability: 'unreachable', detail: 'HTTP 502' }] }

describe('stg-smoke', () => {
  it('all probes answering: a clear card, one row each', () => {
    const b = stgSmokeBlock('stg-smoke', spec, sources(ANSWER), now)
    expect(b.columns).toEqual(['target', 'answers', 'detail'])
    expect(b.rows.map(r => r.map(c => c.text))[0]).toEqual(['stg-frontend', 'yes', 'HTTP 200'])
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '3', unit: 'of 3 answer' }, say: 'every STG endpoint answers', exceptions: [] })
  })

  it('a probe that does not answer comes first and is the exception', () => {
    const b = stgSmokeBlock('stg-smoke', spec, sources(DOWN), now)
    expect(b.rows[0].map(c => c.text)).toEqual(['stg-api-market', 'unreachable', 'HTTP 502'])
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '2' }, say: '1 STG endpoint not answering' })
    expect(b.card?.exceptions).toEqual([expect.objectContaining({ key: 'you', text: 'stg-api-market', aside: 'HTTP 502' })])
  })

  it('a failed read says why, with no rows', () => {
    const b = stgSmokeBlock('stg-smoke', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.card).toMatchObject({ state: 'unmeasured' })
  })

  it('refuses what it does not know rather than read it as none', () => {
    expect(() => stgSmokeOf({ nope: 1 })).toThrow(/no list in it/)
    expect(() => stgSmokeOf({ error: 'probe pod failed', targets: [] })).toThrow('probe pod failed')
  })
})
