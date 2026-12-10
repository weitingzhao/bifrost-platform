import { queryOptions } from '@tanstack/react-query'
import { fetchCoverageDbSummary, fetchReadinessFinancialsByType } from '@/api/marketDataPlugin'
import { pollWhileComputing } from '@/lib/market-data/backgroundAnswer'

/**
 * The two plugin reads that count whole tables: each takes about a minute, as long as the proxy waits (2026-12-09).
 * Asked every minute they pile up, so every view shares one cached answer for ten minutes and a failed one is not
 * asked again until the next turn.
 */
export const SLOW_READ_MS = 10 * 60_000

const slow = {
  staleTime: SLOW_READ_MS,
  // From market-data 0.87.7 they answer from a cache at once: while a count runs behind it, ask again soon.
  refetchInterval: pollWhileComputing(SLOW_READ_MS),
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  retry: false,
} as const

export const dbSummaryQuery = queryOptions({
  queryKey: ['market-data', 'coverage', 'db-summary'],
  queryFn: fetchCoverageDbSummary,
  ...slow,
})

export const financialsByTypeQuery = queryOptions({
  queryKey: ['market-data', 'financials', 'by-type'],
  queryFn: fetchReadinessFinancialsByType,
  ...slow,
})
