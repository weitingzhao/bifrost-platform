import { describe, expect, it } from 'vitest'
import { selfHealthBlock, selfHealthOf, SELF_HEALTH_SOURCE } from '../selfHealthBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 0-foundation-decouple: self-health. ANSWER is GET /api/v1/self-health as PROD gave it at 11:23 CT (six probes,
// all ok). The others are made from it: a probe that fails, an overall that is not ok, an error, a bad shape.

const now = Date.parse('2026-12-09T17:30:00Z')
const spec = parseBriefHash('#brief?b=self-health')
const key = `src:${SELF_HEALTH_SOURCE.name}` as const
const ANSWER = {
  "generated_at": "2026-12-09T17:23:15.183777716Z",
  "probes": [
    {
      "id": "platform-api-stg",
      "category": "api",
      "env": "stg",
      "url": "http://192.168.10.73:30878/health",
      "status": "ok",
      "detail": "HTTP 200",
      "latency_ms": 3
    },
    {
      "id": "platform-api-prod",
      "category": "api",
      "env": "prod",
      "url": "http://192.168.10.73:30876/health",
      "status": "ok",
      "detail": "HTTP 200",
      "latency_ms": 1
    },
    {
      "id": "platform-console-stg",
      "category": "console",
      "env": "stg",
      "url": "http://192.168.10.73:30879/",
      "status": "ok",
      "detail": "HTTP 200",
      "latency_ms": 3
    },
    {
      "id": "platform-console-prod",
      "category": "console",
      "env": "prod",
      "url": "http://192.168.10.73:30877/",
      "status": "ok",
      "detail": "HTTP 200",
      "latency_ms": 1
    },
    {
      "id": "argo-bifrost-platform-stg",
      "category": "gitops",
      "env": "stg",
      "status": "ok",
      "detail": "Synced, Healthy",
      "latency_ms": 0
    },
    {
      "id": "argo-bifrost-platform-prod",
      "category": "gitops",
      "env": "prod",
      "status": "ok",
      "detail": "Synced, Healthy",
      "latency_ms": 0
    }
  ],
  "overall": "ok",
  "viewer_env": "prod"
}
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'platform self-check: HTTP 502' } : { ok: true, data: selfHealthOf(body) } }) as unknown as BriefSources
const failing = (i: number, detail = 'HTTP 503') => ({ ...ANSWER, overall: 'degraded', probes: ANSWER.probes.map((p, j) => (j === i ? { ...p, status: 'fail', detail } : p)) })

describe('self-health', () => {
  it('all six probes ok: clear, 6/6', () => {
    const b = selfHealthBlock('self-health', spec, sources(ANSWER), now)
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '6/6', unit: 'probes ok', tone: 'done' }, say: 'all 6 probes answer ok', exceptions: [], at: '2026-12-09T17:23:15.183777716Z' })
    expect(b.rows).toHaveLength(6)
    expect(b.rows[0]!.map(c => c.text)).toEqual(['platform-api-stg', 'api', 'stg', 'ok', 'HTTP 200', '3 ms'])
  })

  it('a probe without a URL or env still lays out, and a zero latency is a number, not missing', () => {
    const b = selfHealthBlock('self-health', spec, sources({ ...ANSWER, probes: [{ id: 'x', category: 'gitops', status: 'ok', latency_ms: 0 }] }), now)
    expect(b.rows[0]!.map(c => c.text)).toEqual(['x', 'gitops', '–', 'ok', '–', '0 ms'])
  })

  it('a probe that is not ok makes the card watch, red, and names the probe', () => {
    const b = selfHealthBlock('self-health', spec, sources(failing(1)), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '5/6', tone: 'you' }, say: 'overall degraded: 1 of 6 probes not ok' })
    expect(b.card?.exceptions).toEqual([{ key: 'you', text: 'platform-api-prod', aside: 'fail · HTTP 503', href: '#brief?b=self-health' }])
    expect(b.rows[1]![3]).toMatchObject({ text: 'fail', tone: 'down' })
  })

  it('follows the platform\'s overall: a word other than ok is watch even when every probe says ok', () => {
    const b = selfHealthBlock('self-health', spec, sources({ ...ANSWER, overall: 'degraded' }), now)
    expect(b.card).toMatchObject({ state: 'watch', say: 'overall degraded: 0 of 6 probes not ok' })
  })

  it('at most three exceptions', () => {
    const all = { ...ANSWER, overall: 'down', probes: ANSWER.probes.map(p => ({ ...p, status: 'fail' })) }
    expect(selfHealthBlock('self-health', spec, sources(all), now).card?.exceptions).toHaveLength(3)
  })

  it('a failed read says why, with no rows, and is not all ok', () => {
    const b = selfHealthBlock('self-health', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('platform self-check not read: platform self-check: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, say: 'read failed: platform self-check: HTTP 502' })
  })

  it('refuses what is not one object, no overall, a probe without status, and an answer that says it could not look', () => {
    expect(() => selfHealthOf([ANSWER])).toThrow(/not one object/)
    expect(() => selfHealthOf({ probes: [] })).toThrow(/no overall or probes/)
    expect(() => selfHealthOf({ overall: 'ok', probes: [{ id: 'x' }] })).toThrow(/without id or status/)
    expect(() => selfHealthOf({ error: 'cannot probe' })).toThrow('cannot probe')
  })
})
