import { describe, expect, it } from 'vitest'
import { linePlanBlock, type LedgerEntry, type LedgerLine } from '../lineBlocks'

// Plan-page layout (UI chief of staff, 2026-12-04, plan-page-layout-2026-12-04.md): the eight measures, the goals as the
// plan's next layer, the dependencies; and two findings of 2026-12-05 on the STG sample line (5-approvals): items with
// only listed commits read "not started · no Work key", and items handed to other lines missed Handed out.

const at = Date.parse('2026-12-05T06:00:00Z')
const item = (id: string, over: Partial<LedgerEntry>): LedgerEntry => ({ id: `5-approvals/${id}`, kind: 'item', title: `item ${id}`, since: '2026-12-05T05:00:00Z', ...over })
const prod = (n: number, of: number) => ({ progress: { done: n, total: of, unit: 'commits_on_prod' }, measured_by: 'commits' as const })

const ledger: LedgerLine = {
  id: '5-approvals',
  // Each goal's rollup as the ledger serves it (I41: the page counts none itself); items under no goal get none.
  goals: [
    { id: '5-approvals/G1', title: 'phone approvals', rollup: { items_done: 1, items_open: 2, items_not_started: 0, items_counted: 3, items_total: 3, percent_done: 33.3, by_state: { ok: 1, warn: 1, boundary: 1 } } },
    { id: '5-approvals/G2', title: 'honest ledger', rollup: { items_done: 1, items_open: 3, items_not_started: 0, items_counted: 4, items_total: 4, percent_done: 25, commits_done: 2, commits_total: 4, by_state: { ok: 1, pending: 2, unknown: 1 } } },
  ],
  items: [
    item('I3', { parent: '5-approvals/G2', commits: ['bifrost-platform@7ca5243'], status: 'pending', ...prod(0, 1) }),
    item('I4', { parent: '5-approvals/G2', commits: ['bifrost-platform@b6dad8a', 'bifrost-platform@7ca5243'], status: 'pending', ...prod(1, 2) }),
    item('I5', { parent: '5-approvals/G2', work: ['LANE-X'], status: 'unknown', measured_by: 'commits' }),
    item('I8', { parent: '5-approvals/G1', work: ['LANE-LATE'], status: 'warn', status_reason: 'waited on review past 2026-12-04T01:00:00Z; call owner', until: '2026-12-04T01:00:00Z', measured_by: 'commits' }),
    item('I9', { parent: '5-approvals/G1', work: ['LANE-ON'], status: 'boundary', waiting_on: 'roster:2-lineage cut-over window', measured_by: 'commits' }),
    item('I13', { work: ['LANE-Y'], status: 'boundary', waiting_on: 'I4 lands first', measured_by: 'commits' }),
  ],
  done: { count: 2, recent: [
    item('I1', { parent: '5-approvals/G2', commits: ['bifrost-platform@b6dad8a'], status: 'ok', ...prod(1, 1) }),
    item('I11', { parent: '5-approvals/G1', commits: ['bifrost-platform@efd4c23'], status: 'ok', ...prod(1, 1) }),
  ] },
  handed_out: [item('I10', { parent: '5-approvals/G1', title: 'card actions to delivery', handed_to: { line: '10-cockpit', at: '2026-12-04T22:00:00Z' }, status: 'info' })],
  handed_in: [{ id: '11-station/I12', title: 'roster read to UI', from_line: '11-station' }],
  rollup: { items_done: 2, items_open: 6, items_not_started: 0, items_counted: 8, items_total: 8, percent_done: 25, commits_done: 3, commits_total: 5, by_state: { ok: 2, pending: 2, unknown: 1, warn: 1, boundary: 2 } },
}
const plan = () => { const b = linePlanBlock('5-approvals', { ok: true, data: ledger }, at); if (b.plan?.kind !== 'line') throw new Error('no line plan'); return { b, p: b.plan } }

describe('plan page', () => {
  it('reads an item with only listed commits as in progress or done, never "no Work key"', () => {
    const { p } = plan()
    expect(p.inProgress.map(i => [i.id, i.state])).toContainEqual(['I4', 'in progress'])
    expect(p.notStarted.noKey.map(i => i.id)).toEqual([])
    expect(p.done.items.map(i => i.state)).toEqual(['done', 'done'])
  })

  it('lists the items handed to other lines in Handed out and as a dependency', () => {
    const { p } = plan()
    expect(p.handedItems).toEqual([{ id: 'I10', title: 'card actions to delivery', to: '10-cockpit', at: expect.any(String) }])
    expect(p.deps.outward).toContainEqual({ item: 'I10', on: '10-cockpit' })
    expect(p.deps.outward).toContainEqual({ item: 'I9', on: '2-lineage' })
    expect(p.deps.within).toEqual([{ item: 'I13', on: 'I4' }])
    expect(p.deps.inward).toEqual([{ item: 'roster read to UI', from: '11-station' }])
  })

  it('gives each goal its share, bar and counts, items under no goal apart, and says how the whole is made', () => {
    const { p, b } = plan()
    expect(p.goalRows.map(g => [g.id, g.items, Math.round(g.share * 100), g.bar.percent, g.stuck])).toEqual([
      ['G1', 3, 38, 33.3, 2], ['G2', 4, 50, 25, 0], ['no goal', 1, 13, null, null],
    ])
    expect(p.goalRows[1].bar.commits).toEqual({ done: 2, total: 4 })
    // The denominator is what the percent counts (2026-12-05: "7 of 20 items" stood beside 38.9%, which is 7 of 18).
    // I41: items under no goal have no rollup served, so they read not served and nothing is summed.
    expect(p.composition).toBe('2 of 8 counted · G1 1 of 3 counted + G2 1 of 4 counted + no goal not served (not every goal\'s rollup is served, so they are not summed)')
    // The text face carries the same overview (as=text).
    expect(b.notes?.join('\n')).toContain('Goals of the plan: G1 3 items · 33.3% done (1 of 3 counted) · 2 stuck')
  })

  // 2026-12-05 preview of the CI line: the line's rollup and the goals' rollups came from different reads and did not add
  // up, yet the page wrote "=" between them. Control: the case above, where they add up.
  it('says the goals do not add up to the whole instead of writing a false equality', () => {
    const odd = { ...ledger, rollup: { ...ledger.rollup!, items_done: 5, items_total: 12 }, items: ledger.items!.filter(e => e.parent) }
    const b = linePlanBlock('5-approvals', { ok: true, data: odd }, at)
    const c = b.plan?.kind === 'line' ? b.plan.composition : null
    expect(c).toContain(' ≠ G1 ')
    expect(c).toContain('the goals sum to 2 of 7')
  })
  // Control: the goals' rollups add up to the line's, so "=" stands.
  it('writes "=" when the goals\' rollups add up to the line\'s', () => {
    const even = { ...ledger, rollup: { ...ledger.rollup!, items_open: 5, items_counted: 7, items_total: 7 }, items: ledger.items!.filter(e => e.parent) }
    const b = linePlanBlock('5-approvals', { ok: true, data: even }, at)
    expect(b.plan?.kind === 'line' && b.plan.composition).toBe('2 of 7 counted = G1 1 of 3 counted + G2 1 of 4 counted')
  })

  it('has eight measures in the layout order, not measured said where no read serves it', () => {
    const { p } = plan()
    expect(p.measures.map(m => m.id)).toEqual(['scope', 'done', 'time', 'flow', 'deps', 'owner', 'trust', 'cost'])
    const m = Object.fromEntries(p.measures.map(x => [x.id, x]))
    expect([m.scope.value, m.done.value, m.time.value, m.deps.value]).toEqual(['8', '25%', '1', '2'])
    expect(m.time.tone).toBe('down')
    // I41: the commits' share was divided here; the ledger serves commits_done of commits_total, no percent.
    expect(m.done.sub).toBe('work landed · 3 of 5 commits')
    expect(m.scope.sub).toContain('added or moved this week: not measured')
    expect(m.flow.value).toBe('–')
    expect(m.flow.sub).toBe('delivery not read')
    expect(m.owner.sub).toBe('cards and questions not read')
    expect(m.cost.sub).toContain('tasks not read · debt not measured')
  })

  it('has no goal rows on a line without goals or on one goal\'s page', () => {
    const one = linePlanBlock('5-approvals', { ok: true, data: ledger }, at, false, undefined, null, {}, 'G1')
    expect(one.plan?.kind === 'line' && one.plan.goalRows).toEqual([])
    const none = linePlanBlock('5-approvals', { ok: true, data: { ...ledger, goals: [] } }, at)
    expect(none.plan?.kind === 'line' && none.plan.goalRows).toEqual([])
  })
})
