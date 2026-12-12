import { describe, expect, it } from 'vitest'
import { lawCostBlock } from '../lawCostBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources, Reading } from '../briefCells'

// 2026-12-10, 1-plan: law-cost. The readings are shaped as GET /api/v1/readings/evaluation served them on PROD
// 2026-12-10 (get_evaluation_readings, 7 days); notes and labels cut to the words the block reads.
// Cases: read and laid out, no pace (eta not measured), a reading with no value (not measured, never 0), a failed read (LAW-8).

const now = Date.parse('2026-12-10T18:00:00Z')
const spec = parseBriefHash('#brief?b=law-cost')
const sources = (readings: Reading[] | null) => ({ evaluation: readings ? { ok: true, data: { readings } } : { ok: false, reason: 'readings: HTTP 502' } }) as BriefSources

const ratio: Reading = { name: 'law_landing_ratio', value: 0.843, unit: 'ratio', status: 'ok', note: 'landed 107 of 127 (139 clauses, 12 exempt); point of 2026-12-08' }
const eta: Reading = { name: 'law_landing_eta_days', value: 140, unit: 'days', status: 'ok' }
const added: Reading = { name: 'law_landings_added', value: 1, unit: 'count', status: 'ok' }
const blocks: Reading[] = [
  { name: 'law_blocks', labels: { kind: 'prod_refused', law: 'CORE-1' }, value: 223, unit: 'count' },
  { name: 'law_blocks', labels: { kind: 'ci_red', law: 'LAW-17' }, value: 153, unit: 'count' },
]
const wait: Reading = { name: 'law_wait_minutes', labels: { law: 'CORE-1' }, value: 5.95, unit: 'minutes', status: 'ok', samples: 61 }

describe('law-cost', () => {
  it('lays out each reading row and gives the card the landed share with the pace', () => {
    const b = lawCostBlock('law-cost', spec, sources([ratio, eta, added, ...blocks, wait]), now)
    expect(b.rows.map(r => r[0]!.text)).toEqual(['law_landing_ratio', 'law_landing_eta_days', 'law_landings_added', 'law_blocks', 'law_blocks', 'law_wait_minutes', 'law_scan_origin', 'law_scan_label'])
    expect(b.rows[3]!.map(c => c.text)).toEqual(['law_blocks', 'kind=prod_refused law=CORE-1', '223'])
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '84.2%', unit: 'landed' }, gauge: { good: 107, of: 127 }, say: '1 landed in the window; about 140 days left at this pace' })
  })

  it('says there is no pace when the readout has no eta, and watches', () => {
    const b = lawCostBlock('law-cost', spec, sources([ratio, { name: 'law_landing_eta_days', value: null, status: 'unmeasured' }, { ...added, value: 0 }]), now)
    expect(b.card).toMatchObject({ state: 'watch', say: '0 landed in the window; no clause landed in the window, so no pace' })
  })

  it('a ratio with no value is not measured, never 0', () => {
    const b = lawCostBlock('law-cost', spec, sources([{ name: 'law_landing_ratio', value: null, note: 'no status point' }]), now)
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, say: 'no status point' })
    expect(b.rows[0]!.map(c => c.text)).toContain('not measured')
  })

  it('a failed read says why, with no rows', () => {
    const b = lawCostBlock('law-cost', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('readings not read: readings: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: readings: HTTP 502' })
  })
})
