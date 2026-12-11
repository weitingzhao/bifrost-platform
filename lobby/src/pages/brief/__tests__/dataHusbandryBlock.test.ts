import { describe, expect, it } from 'vitest'
import { dataHusbandryBlock, dataHusbandryOf, DATA_HUSBANDRY_SOURCE } from '../dataHusbandryBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 7-payload: data-husbandry. ANSWER is GET /api/v1/data-husbandry as PROD gave it at 11:23 CT.

const now = Date.parse('2026-12-09T17:30:00Z')
const spec = parseBriefHash('#brief?b=data-husbandry')
const key = `src:${DATA_HUSBANDRY_SOURCE.name}` as const
const ANSWER = {
  "generated_at": "2026-12-09T17:23:16.184863996Z",
  "overall": "degraded",
  "detail": "research_olap:degraded",
  "lanes": [
    {
      "id": "market_batch",
      "label": "Market batch",
      "verdict": "healthy",
      "detail": "18 slots on plan · queue idle"
    },
    {
      "id": "flex_batch",
      "label": "IB Flex",
      "verdict": "healthy",
      "detail": "source=secret · freshness ok",
      "source": "secret"
    },
    {
      "id": "research_olap",
      "label": "Research OLAP",
      "verdict": "degraded",
      "detail": "stale/missing feature tables · last run FAILURE; alert retry/deadline monitor DECLARED_IN_CODE: pending=0, oldest=0s, heartbeat age=59s, missed=2; Owner receipt unverified"
    }
  ],
  "note": "Ground truth = freshness/coverage/signal-health — not K8s Job Complete. void ≠ fail. STG Trade clone ≠ Golden Source."
}
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'data lanes: HTTP 502' } : { ok: true, data: dataHusbandryOf(body) } }) as unknown as BriefSources
const block = (body: unknown | null) => dataHusbandryBlock('data-husbandry', spec, sources(body), now)

describe('data-husbandry', () => {
  it('one lane of three is not healthy: watch, and names it', () => {
    const b = block(ANSWER)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '2/3', unit: 'lanes ok', tone: 'you' }, say: 'degraded: research_olap:degraded' })
    expect(b.card?.exceptions).toMatchObject([{ key: 'you', text: 'Research OLAP', aside: 'degraded' }])
    expect(b.rows.map(r => [r[0]!.text, r[1]!.text])).toEqual([['Market batch', 'healthy'], ['IB Flex', 'healthy'], ['Research OLAP', 'degraded']])
  })

  const as = (verdict: string, overall: string) => block({ ...ANSWER, overall, lanes: ANSWER.lanes.map((l, i) => ({ ...l, verdict: i === 0 ? verdict : 'healthy' })) }).card

  it('all healthy is clear, and so is a lane at work (due, draining), as the platform counts it', () => {
    expect(as('healthy', 'healthy')).toMatchObject({ state: 'clear', main: { value: '3/3', tone: 'done' }, exceptions: [] })
    expect(as('draining', 'caution')).toMatchObject({ state: 'clear', main: { value: '3/3' }, exceptions: [] })
    expect(as('due', 'caution')).toMatchObject({ state: 'clear' })
  })

  it('missed is red, caution yellow, and a lane not reached is unmeasured, not broken', () => {
    expect(as('missed', 'degraded')).toMatchObject({ state: 'watch', exceptions: [{ key: 'you' }] })
    expect(as('caution', 'degraded')).toMatchObject({ state: 'watch', exceptions: [{ key: 'idle' }] })
    expect(as('unknown', 'unknown')).toMatchObject({ state: 'unmeasured', main: { tone: 'waiting' }, exceptions: [{ key: 'waiting', aside: 'unknown' }] })
  })

  it('a failed read says why, with no rows, and is not healthy', () => {
    const b = block(null)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('data lanes not read: data lanes: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, say: 'read failed: data lanes: HTTP 502' })
  })

  it('refuses a list, a missing overall, a lane without a verdict, and an answer that says it could not look', () => {
    expect(() => dataHusbandryOf([])).toThrow(/not one object/)
    expect(() => dataHusbandryOf({ lanes: [] })).toThrow(/no overall or lanes/)
    expect(() => dataHusbandryOf({ overall: 'healthy', lanes: [{ id: 'x' }] })).toThrow(/without id or verdict/)
    expect(() => dataHusbandryOf({ error: 'cannot look' })).toThrow('cannot look')
  })
})
