import { describe, expect, it } from 'vitest'
import { ageText, landingText, lanesOf, progressReadingsOf, stalledOf } from '@/api/progressReadings'

// 2026-12-02, the audit line rated Lines partial (PROD 006b3466): progress was the seat's own percent. Lines now shows
// two readings of the evaluation readout it did not reference: law_landing_by_domain (by domain) and
// lane_last_commit_age_days (by Work id), with "stopped" only where the readout's note says so.
const rule = 'days from a Work id\'s last landed commit (within 30 days before the window\'s end) to the window\'s end; stopped when more than 7; unassigned is left out'
const rows = [
  { name: 'law_landing_by_domain', labels: { domain: 'cockpit' }, value: 0.625, note: 'landed 5, unlanded 3' },
  { name: 'law_landing_by_domain', labels: { domain: 'audit' }, value: null, note: 'no clauses' },
  { name: 'lane_last_commit_age_days', labels: { lane: 'LANE-UIDESIGN' }, value: 0.4, note: '', definition: { rule } },
  { name: 'lane_last_commit_age_days', labels: { lane: 'TD-602' }, value: 9.2, note: 'stopped: no landed commit for more than 7 days', definition: { rule } },
  // A lane 8 days old that the readout does not call stopped stays unflagged: the page sets no cut of its own.
  { name: 'lane_last_commit_age_days', labels: { lane: 'W-65' }, value: 8, note: '', definition: { rule } },
  { name: 'line_ci_success_ratio', labels: { domain: 'cockpit' }, value: 1 },
]

describe('progress readings', () => {
  it('reads landing by domain and lane age by lane, stopped from the platform\'s note only', () => {
    const p = progressReadingsOf(rows)
    expect(p.landing.get('cockpit')).toEqual({ ratio: 0.625, note: 'landed 5, unlanded 3' })
    expect(p.lanes.get('TD-602')).toMatchObject({ days: 9.2, stopped: true })
    expect(p.lanes.get('W-65')).toMatchObject({ days: 8, stopped: false })
    expect(p.laneRule).toBe(rule)
  })

  it('says not measured where the readout has no row or no value', () => {
    const p = progressReadingsOf(rows)
    expect(landingText(p, 'cockpit')).toBe('law landing (cockpit) landed 5 of 8 · 63%')
    expect(landingText(p, 'audit')).toBe('law landing (audit): not measured')
    expect(landingText(p, 'tenant')).toBe('law landing (tenant): not measured')
    expect(landingText(p, null)).toBe('law landing: no domain for this seat in the roster')
  })

  it('lists a line\'s lanes most recent first, unknown lanes last as not measured', () => {
    const p = progressReadingsOf(rows)
    expect(lanesOf(p, ['LANE-UIDESIGN', 'TD-602', 'LANE-NONE', 'TD-602']).map(l => [l.lane, ageText(l.age)])).toEqual([
      ['LANE-UIDESIGN', '0.4 d'], ['TD-602', '9.2 d'], ['LANE-NONE', 'not measured'],
    ])
  })
})

// Duty re-rating of Lines 2026-12-03 (PROD 3fb417826): lanes oldest first made a moving line look stopped; the
// three shown are the most recent, the stopped ones are counted with the oldest.
it('orders lanes most recent first, not measured last, and counts the stopped with the oldest', () => {
  const p = progressReadingsOf([
    { name: 'lane_last_commit_age_days', labels: { lane: 'A' }, value: 9, note: 'stopped: x' },
    { name: 'lane_last_commit_age_days', labels: { lane: 'B' }, value: 0.5, note: '' },
    { name: 'lane_last_commit_age_days', labels: { lane: 'C' }, value: 12, note: 'stopped: y' },
  ])
  const lanes = lanesOf(p, ['A', 'B', 'C', 'D'])
  expect(lanes.map(l => l.lane)).toEqual(['B', 'A', 'C', 'D'])
  const st = stalledOf(lanes)
  expect(st.n).toBe(2)
  expect(st.oldest?.days).toBe(12)
})
