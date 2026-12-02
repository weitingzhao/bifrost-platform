import { describe, expect, it } from 'vitest'
import {
  ageToFillPct,
  freshnessStatusTone,
  stackFreshnessStatuses,
} from '@/lib/research/signalHealthAgeMeters'
import {
  formatReadinessRollupLine,
  massiveReadinessHref,
} from '@/lib/research/massiveNav'

describe('signalHealthAgeMeters', () => {
  // 2026-12-01: the SLA is Research's per-row sla_hours (weekend-aware there); without one the meter stays empty.
  it('maps age to fill pct against the SLA Research gives', () => {
    expect(ageToFillPct(0, 36)).toBe(0)
    expect(ageToFillPct(18, 36)).toBe(50)
    expect(ageToFillPct(36, 72)).toBe(50)
    expect(ageToFillPct(72, 36)).toBe(100)
    expect(ageToFillPct(null, 36)).toBe(0)
    expect(ageToFillPct(10, undefined)).toBe(0)
  })

  it('tones freshness status for meters', () => {
    expect(freshnessStatusTone('fresh')).toBe('success')
    expect(freshnessStatusTone('stale')).toBe('danger')
    expect(freshnessStatusTone('missing')).toBe('danger')
    expect(freshnessStatusTone('empty')).toBe('warning')
  })

  it('stacks freshness rows for StackedBar', () => {
    const s = stackFreshnessStatuses([
      { status: 'fresh' },
      { status: 'fresh' },
      { status: 'stale' },
      { status: 'unknown' },
    ])
    expect(s.fresh).toBe(2)
    expect(s.stale).toBe(1)
    expect(s.other).toBe(1)
    expect(s.readyPct).toBe(50)
    expect(s.blockedPct).toBe(25)
    expect(s.thinPct).toBe(25)
  })
})

describe('massiveNav', () => {
  it('builds Massive Readiness deep link', () => {
    expect(massiveReadinessHref()).toContain('tab=coverage')
    expect(massiveReadinessHref()).toContain('panel=readiness')
    expect(massiveReadinessHref()).toContain('#market-data-manage')
  })

  it('formats readiness_rollup one-liner without SQL jargon', () => {
    const line = formatReadinessRollupLine({
      universe: 100,
      snapshot_rows: 90,
      snapshot_covered: 88,
      vendor_gap_count: 3,
      as_of: '2026-08-29T12:00:00Z',
    })
    expect(line).toMatch(/snap 88\/100/)
    expect(line).toMatch(/vendor_gap 3/)
    expect(line).not.toMatch(/ops_dagster/)
  })

  it('leaves vendor_gap out when the probe did not measure it', () => {
    // platform-api's status probe stopped asking for vendor gaps (the endpoint runs
    // at its 60 s statement_timeout) and reports null; a timed-out call printed 0.
    const line = formatReadinessRollupLine({
      universe: 5317,
      snapshot_rows: 13178,
      snapshot_covered: 5307,
      vendor_gap_count: null,
      as_of: '2026-09-10',
    })
    expect(line).toMatch(/snap 5307\/5317/)
    expect(line).not.toMatch(/vendor_gap/)
  })
})
