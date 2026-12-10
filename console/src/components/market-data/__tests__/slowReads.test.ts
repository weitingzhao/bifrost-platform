// Provenance: 2026-12-09 BifrostAPIHighLatency (ledger 0-foundation-decouple/I76): the Market Data pages asked two
// minute-long plugin reads every 60 s and retried them, so they piled up at the proxy's 60 s limit.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dbSummaryQuery, financialsByTypeQuery } from '../slowReads'

const ROOT = join(__dirname, '../../..')

describe('the minute-long market-data reads', () => {
  it.each([dbSummaryQuery, financialsByTypeQuery])('are asked every ten minutes (sooner while a count runs) and never retried', q => {
    const poll = q.refetchInterval as (query: { state: { data?: unknown } }) => number
    expect(poll({ state: { data: { ok: true, counts: { stock_daily: 7 } } } })).toBe(600_000)
    expect(poll({ state: { data: { ok: true, counts: {}, computing: true } } })).toBe(15_000)
    expect(q.staleTime).toBe(600_000)
    expect(q.retry).toBe(false)
    expect(q.refetchOnWindowFocus).toBe(false)
  })

  it('are asked through slowReads alone', () => {
    const askers = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
      .filter(f => /\.tsx?$/.test(f) && !f.includes('__tests__') && !f.endsWith('api/marketDataPlugin.ts'))
      .filter(f => /fetchCoverageDbSummary|fetchReadinessFinancialsByType/.test(readFileSync(join(ROOT, f), 'utf8')))
    expect(askers).toEqual(['components/market-data/slowReads.ts'])
  })
})
