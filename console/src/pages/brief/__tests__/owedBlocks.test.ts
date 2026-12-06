import { describe, expect, it } from 'vitest'
import type { BriefSources, Reading } from '../briefCells'
import { parseBriefHash } from '../briefSpec'
import type { LinePlanView, PlanCondition } from '../planView'
import { filterOwed, owedBlock, owedHref, owedObservations, owedView } from '../owedBlocks'

// The owed page, task m_01M9557W4D part 2 (CoS m_01M955X9AE, 2026-12-06): three sources in one list, overdue first.
const NOW = Date.parse('2026-12-06T12:00:00Z')
const std = (id: string, over: Partial<PlanCondition> = {}): PlanCondition & { round: string } => ({
  id, title: `standard ${id}`, status: 'warn', reason: 'r', value: null, target: null, round: 'R2',
  facts: [{ id: `I${id}`, line: null, title: 'i', status: 'ok', shipped: true, verifyDue: null, overdue: false, acceptedAt: '2026-12-01T00:00:00Z', until: null, waitingOn: null, progress: null }],
  ...over,
})
const planOf = (obs: (PlanCondition & { round: string })[] | null) => ({ observations: obs }) as unknown as LinePlanView
const scan = (name: string, value: number | null, rule = 'A stock: days do not add up.'): Reading =>
  ({ name, value, status: value == null ? 'unmeasured' : 'ok', unit: 'count', labels: { by_repo: `bifrost-platform ${value ?? 0}, bifrost-ui 0` }, definition: { version: '3', rule } })
const src = (over: Partial<BriefSources> = {}): BriefSources => ({
  evaluation: { ok: true, data: { readings: [scan('law_scan_ui_hardcoded_ids', 3), scan('law_scan_ui_layer_order', null), scan('law_scan_words', 4), scan('law_scan_debt', 0)] } },
  debt: { ok: true, data: { measured: true, domains: ['ui'], entries: [{ id: 'TD-9', title: 'old debt', priority: 'P1', domain: 'ui', first_seen: { at: '2026-11-01T00:00:00Z' } }, { id: 'TD-12', title: 'new debt', priority: 'P2', first_seen: { at: '2026-12-01T00:00:00Z' } }] } },
  ...over,
})
const spec = (hash: string) => parseBriefHash(hash)
const PLAN = planOf([
  std('S1', { expectedBy: '2026-12-01T00:00:00Z' }), // dated, past: overdue
  std('S2', { expectedBy: '2026-12-09T00:00:00Z' }), // dated, ahead
  std('S3'), // undated: not owed
  std('S4', { status: 'ok', expectedBy: '2026-12-01T00:00:00Z' }), // met: not owed
])

describe('owed page: one list of three sources', () => {
  it('lists dated standards not met, debt entries and stock scans above 0, each row marked with its source', () => {
    const v = owedView(spec('#brief?preset=owed&line=10-cockpit'), src(), PLAN, NOW)
    expect(v.rows.map(r => `${r.source}:${r.id}`)).toEqual(['plan:S1', 'plan:S2', 'debt:TD-9', 'debt:TD-12', 'scan:law_scan_ui_hardcoded_ids'])
    expect(v.rows[0]).toMatchObject({ overdue: true, line: '10-cockpit', href: '#brief?b=plan-verifying&line=10-cockpit&row=S1' })
    expect(v.rows.find(r => r.id === 'law_scan_ui_hardcoded_ids')).toMatchObject({ now: '3 · bifrost-platform 3', line: '10-cockpit' })
  })
  // CoS m_01M95ENXB6 (PROD 12-06 04:35 CT): law_scan_debt and law_scan_words sat on 10-cockpit's page with line "not
  // served". A line's page keeps its own domains' scans; one no domain claims goes to the every-line page, no owner.
  it('keeps a scan on the page of the line whose domain it names, the rest on the every-line page', () => {
    const all = owedView(spec('#brief?preset=owed'), src({ debtAll: { ok: true, data: { measured: true, by_domain: { ui: 2 } } } }), null, NOW)
    expect(all.rows.filter(r => r.source === 'scan').map(r => [r.id, r.line])).toEqual([['law_scan_ui_hardcoded_ids', 'ui'], ['law_scan_words', null]])
  })
  it('counts plan rows by the plan page\'s own rule, so the two pages agree', () => {
    expect(owedObservations(PLAN.observations!, NOW).map(r => r.c.id)).toEqual(['S1', 'S2'])
  })
  // Negative control: a scan whose definition says it counts a flow is no standing debt; one with no reading is said, not 0.
  it('leaves out flow scans and says which scans have no reading', () => {
    const v = owedView(spec('#brief?preset=owed&line=10-cockpit'), src({ evaluation: { ok: true, data: { readings: [scan('law_scan_ui_api_direct', 4, 'A flow: days add up.'), scan('law_scan_ui_layer_order', null)] } } }), PLAN, NOW)
    expect(v.rows.filter(r => r.source === 'scan')).toEqual([])
    expect(v.missing).toContainEqual({ source: 'scan', why: 'no reading in the window: ui_layer_order', short: 'scan: 1 without a reading' })
  })
  it('without line: debt by domain, plan said not measured across lines', () => {
    const v = owedView(spec('#brief?preset=owed'), src({ debtAll: { ok: true, data: { measured: true, by_domain: { ui: 2, payload: 53 }, no_domain: ['TD-1'] } } }), null, NOW)
    expect(v.rows.filter(r => r.source === 'debt').map(r => [r.id, r.count])).toEqual([['payload', 53], ['ui', 2], ['no domain', 1]])
    expect(v.missing[0].source).toBe('plan')
    expect(v.missing[0].why).toMatch(/across lines/)
  })
})

describe('owed page: observations read alone', () => {
  // CoS m_01M95ENXB6 (PROD 12-06 04:35 CT): S7 read "not shipped yet (1 of 0.2)" though its item was on PROD and
  // accepted, and S13 "not shipped yet (0 of 0)". The page reads the observation alone, value vs target.
  it('reads not met with value vs target, whatever the delivery', () => {
    const v = owedView(spec('#brief?preset=owed&line=10-cockpit'), src(), planOf([std('S7', { value: 1, target: 0.2, expectedBy: '2026-12-07T00:00:00Z', facts: [] })]), NOW)
    expect(v.rows[0].now).toBe('not met (1 vs 0.2)')
  })
  it('does not list a standard whose reading is met, its delivery open or not', () => {
    const v = owedView(spec('#brief?preset=owed&line=10-cockpit'), src(), planOf([std('S13', { status: 'ok', value: 0, target: 0, expectedBy: '2026-12-10T00:00:00Z', facts: [] })]), NOW)
    expect(v.rows.filter(r => r.source === 'plan')).toEqual([])
  })
})

describe('owed page: order, filters and cards', () => {
  it('filters by source and due, and its links keep the rest of the address', () => {
    const s = spec('#brief?preset=owed&line=10-cockpit&of=plan&due=overdue')
    expect([s.of, s.due, s.ignored]).toEqual(['plan', 'overdue', 0])
    const v = owedView(s, src(), PLAN, NOW)
    expect(filterOwed(v.rows, s.of, s.due, NOW).map(r => r.id)).toEqual(['S1'])
    expect(filterOwed(v.rows, null, 'week', NOW).map(r => r.id)).toEqual(['S1', 'S2'])
    expect(owedHref(s, { of: null })).toBe('#brief?preset=owed&line=10-cockpit&due=overdue')
    expect(owedHref(s, { line: null })).toBe('#brief?preset=owed&of=plan&due=overdue')
  })
  it('counts an unknown filter value as ignored', () => {
    expect(spec('#brief?preset=owed&of=nope').ignored).toBe(1)
  })
  // PROD 12-06 15:58 CT (CoS m_01M96NNFFT ①): the plan's ledger timed out and the card still read "2 owed" as if whole.
  it('says the number is a floor and names the source not read', () => {
    const s = spec('#brief?preset=owed&line=10-cockpit')
    const c = owedBlock('owed-conclusion', s, src({ ledger: { ok: false, reason: 'engine timeout' } }), null, NOW).card!
    expect(c.main).toEqual({ value: '≥ 3', unit: 'owed · plan not read' })
    expect(owedBlock('owed-list', s, src({ ledger: { ok: false, reason: 'engine timeout' } }), null, NOW).card!.main.value).toBe('≥ 3')
  })
  it('conclusion: the count, per source, and the three owed longest, overdue first', () => {
    const c = owedBlock('owed-conclusion', spec('#brief?preset=owed&line=10-cockpit'), src(), PLAN, NOW).card!
    expect(c.main).toEqual({ value: '5', unit: 'owed' })
    expect(c.say).toBe('plan 2 · debt 2 · scan 1 · overdue 1 · next due Dec 8')
    expect(c.exceptions.map(e => e.text.split(' ')[0])).toEqual(['S1', 'TD-9', 'TD-12'])
    expect(c.exceptions[0].aside).toBe('plan · overdue 5 d (Nov 30)')
    // PROD 2026-12-06 04:28 CT: the reasons in full and three chips ran out of this small card; it says them short.
    expect(c.chart).toBeNull()
    // CoS m_01M95ENXB6: the three "not measured · scan …" chips read as nothing; the reasons say it once.
    expect(c.owed).toBeUndefined()
    expect(c.notMeasured).toEqual(['scan: 1 without a reading'])
  })
  it('list: a group per source, the observation words in its legend, filters as links', () => {
    const c = owedBlock('owed-list', spec('#brief?preset=owed&line=10-cockpit'), src(), PLAN, NOW).card!
    expect(c.table!.rows.filter(r => r.group).map(r => r.group!.text)).toEqual(['plan', 'debt', 'scan'])
    // CoS m_01M95ENXB6: the observation words only; delivery is the punch list's matter.
    expect(c.table!.legend!.groups[0].words.map(w => w.word)).toEqual(['met', 'not met', 'verifying · due <date>', 'overdue', 'no number yet', 'no reading'])
    expect(c.owed).toBeUndefined()
    expect(c.filters!.map(f => f.label)).toEqual(['plan', 'debt', 'scan', 'overdue', 'due ≤ 7 d', 'every line'])
  })
  it('opens both cards from preset=owed, with or without a line', () => {
    expect(spec('#brief?preset=owed').cards).toEqual(['owed-conclusion', 'owed-list'])
    expect(spec('#brief?preset=owed&line=10-cockpit').blocks).toEqual(['owed-conclusion', 'owed-list'])
  })
})
