import { describe, expect, it } from 'vitest'
import { marketDataFreshnessBlock, marketDataFreshnessOf, MARKET_DATA_FRESHNESS_SOURCE } from '../marketDataFreshnessBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 7-payload: market-data-freshness. ANSWER is GET /api/v1/plugins/market-data/status as PROD gave it at 11:23 CT, three of its 29 dimensions kept.

const now = Date.parse('2026-12-09T17:30:00Z')
const spec = parseBriefHash('#brief?b=market-data-freshness')
const key = `src:${MARKET_DATA_FRESHNESS_SOURCE.name}` as const
const ANSWER = {
  "reachable": true,
  "reachability": "ok",
  "summary": "2/2 deployments ready · stocks 5 done 0 failed · options 129 done 0 failed · freshness 4/4 ok",
  "deployments": [
    {
      "namespace": "plugin-market-data",
      "name": "polygon-worker-stocks",
      "ready": "3/3",
      "reachability": "ok",
      "detail": "deployment ready"
    },
    {
      "namespace": "plugin-market-data",
      "name": "polygon-worker-options",
      "ready": "8/8",
      "reachability": "ok",
      "detail": "deployment ready"
    }
  ],
  "health_reachability": "ok",
  "freshness": [
    {
      "dimension": "option_open_interest",
      "last_run_at": "2026-12-09T15:30:47Z",
      "rows_written": 31228,
      "status": "ok",
      "age_hours": 1.8746885772816668,
      "verdict": "ok"
    },
    {
      "dimension": "stock_daily",
      "last_run_at": "2026-12-09T05:31:32Z",
      "rows_written": 12747,
      "status": "ok",
      "age_hours": 11.861972980892778,
      "verdict": "ok"
    },
    {
      "dimension": "stock_daily_unadjusted",
      "last_run_at": "2026-10-02T15:15:36Z",
      "rows_written": 12581,
      "status": "ok",
      "age_hours": 1634.1276718408928,
      "verdict": "ok"
    }
  ],
  "freshness_reachability": "ok",
  "autonomy": "L0",
  "generated_at": "2026-12-09T17:23:16.036613418Z"
}
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'market data: HTTP 502' } : { ok: true, data: marketDataFreshnessOf(body) } }) as unknown as BriefSources
const block = (body: unknown | null) => marketDataFreshnessBlock('market-data-freshness', spec, sources(body), now)

describe('market-data-freshness', () => {
  it('every verdict ok: clear, and the oldest run is listed first with its age', () => {
    const b = block(ANSWER)
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '3/3', unit: 'dimensions ok', tone: 'done' }, exceptions: [] })
    expect(b.rows.map(r => r.slice(0, 3).map(c => c.text))).toEqual([
      ['polygon-worker-stocks', '3/3 ready', '–'], ['polygon-worker-options', '8/8 ready', '–'],
      ['stock_daily_unadjusted', 'ok', '68d 2h ago'], ['stock_daily', 'ok', '11h 51m ago'], ['option_open_interest', 'ok', '1h 52m ago'],
    ])
  })

  it('a dimension that is not ok, or not judged, is watch and listed first', () => {
    const b = block({ ...ANSWER, freshness: ANSWER.freshness.map(d => (d.dimension === 'stock_daily' ? { ...d, verdict: 'stale' } : d)) })
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '2/3', tone: 'you' } })
    expect(b.card?.exceptions[0]).toMatchObject({ text: 'stock_daily', aside: 'stale · 11h 51m' })
    expect(block({ ...ANSWER, freshness: [{ dimension: 'x' }] }).card).toMatchObject({ state: 'watch', main: { value: '0/1' } })
  })

  it('a deployment down is watch though every dimension reads ok', () => {
    const b = block({ ...ANSWER, deployments: [{ name: 'polygon-worker-options', ready: '0/8', reachability: 'down' }] })
    expect(b.card).toMatchObject({ state: 'watch' })
    expect(b.card?.exceptions).toMatchObject([{ text: 'polygon-worker-options', aside: '0/8 ready' }])
  })

  it('a failed read says why, with no rows, and is not healthy', () => {
    const b = block(null)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('market data not read: market data: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, say: 'read failed: market data: HTTP 502' })
  })

  it('refuses a list, a missing freshness, a plugin not reached, and an answer that says it could not look', () => {
    expect(() => marketDataFreshnessOf([])).toThrow(/not one object/)
    expect(() => marketDataFreshnessOf({ reachability: 'ok' })).toThrow(/no reachability or freshness/)
    expect(() => marketDataFreshnessOf({ reachable: false, summary: 'connection refused' })).toThrow('the market-data plugin was not reached: connection refused')
    expect(() => marketDataFreshnessOf({ error: 'cannot look' })).toThrow('cannot look')
  })
})
