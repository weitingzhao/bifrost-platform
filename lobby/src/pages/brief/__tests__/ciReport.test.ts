import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { LineageResponse } from '@/api/lineage'
import type { BriefSources, Evaluation, Reading } from '../briefCells'
import { sourceKey } from '../blockSource'
import { buildBlocks } from '../briefModel'
import { parseBriefHash } from '../briefSpec'
import { briefText } from '../briefText'
import { ciGlance } from '../ciGlance'
import { summaryGoal } from '../summaryGoal'
import { MERGE_GRAPH_ROWS, ctDayStart, noteOn, shipsRepo } from '../ciReport'
import type { ReachPlace } from '../reachBlock'

// The CI report (preset=ci), task m_01M979QGHS in the shape the CI line sent on 12-06 (m_01M97D3T4H): the Owner asked
// CI "how are you" and wants a department manager's report, one card a question. The numbers are PROD's evaluation
// readout for Nov 29 – Dec 5 (read 12-06 22:40 CT), trimmed to the rows each card reads.

const W = { from: '2026-11-29T06:00:00Z', to: '2026-12-06T06:00:00Z', days: 7 }
const r = (name: string, labels: Record<string, string>, value: number | null, prev: number | null, unit: string, samples = 100, prevStatus = prev == null ? 'absent' : 'ok'): Reading =>
  ({ name, labels, value, unit, status: value == null ? 'too_few' : 'ok', samples, prev, prev_status: prevStatus, window: W })

const ev: Evaluation = {
  window: W,
  previous_window: { from: '2026-11-22T06:00:00Z', to: '2026-11-29T06:00:00Z', days: 7 },
  readings: [
    r('ci_success_ratio', { pipeline: 'all' }, 0.944, 0.968, 'ratio', 5633),
    { ...r('ci_success_ratio', { pipeline: 'bifrost-ci-platform' }, 0.938, 0.957, 'ratio', 3623), standard: '3-4-verify-release-ci/S2', target: 0.95, better: 'higher', met: false, prev_met: true },
    r('ci_success_ratio', { pipeline: 'bifrost-ci-infra' }, 0.946, 0.988, 'ratio', 1654),
    r('ci_run_p50_seconds', { pipeline: 'all' }, 245, 195, 'seconds'),
    r('ci_queue_p50_seconds', { run_prefix: 'all' }, null, null, 'seconds', 0),
    r('prod_deploys', {}, 15, 7, 'count'),
    r('stg_deploys', {}, 22, 7, 'count'),
    r('main_to_prod_p50_seconds', {}, 906.491, 924.881, 'seconds', 263),
    r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'test-console' }, 92, 25, 'count'),
    r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'test-api' }, 63, 11, 'count'),
    r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'test-api/TestAssemblyOnlyShrinks' }, 32, 1, 'count'),
    r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'test-api/TestNoNewNameIsExportedForAnotherPackagesTests' }, 24, 1, 'count'),
    r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'reason:PipelineRunTimeout' }, 8, 10, 'count'),
    r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'unrecorded' }, 1, null, 'count'),
    r('ci_failures', { pipeline: 'bifrost-ci-infra', failed_task: 'check' }, 85, 7, 'count'),
  ],
}

// Lineage as GET /api/v1/lineage gives it, read 12-06 12:00 CT: one PROD and one STG release a run, a day at 9:00 CT;
// Dec 2 had none on PROD; Nov 23–29 had one of each a day. Two merges in the last day, one branch open since Dec 4.
const run = (env: string, i: number, n: number) => ({ lane: 'app', env, run: `${env}-${i}-${n}`, at: new Date(Date.parse('2026-11-30T15:00:00Z') + i * 86_400_000 + n * 60_000).toISOString(), deploys: true, sha: `m${i}` })
const PROD = [3, 2, 0, 4, 1, 2, 3]
const STG = [4, 3, 1, 5, 2, 3, 4]
const ciLineage: LineageResponse = {
  generated_at: '2026-12-06T18:00:00Z', since: '2026-11-21T18:00:00Z', days: 15, reachability: 'ok', threads: [], coverage: [], releases: [], errors: [],
  graph: [{
    repo: 'bifrost-platform', default: 'main',
    main: [{ sha: 'g1', subject: 'one', at: '2026-12-06T10:00:00Z' }, { sha: 'g0', subject: 'two', at: '2026-12-05T20:00:00Z' }, { sha: 'm0', subject: 'old', at: '2026-11-30T12:00:00Z' }],
    branches: [{ name: 'feat-report', status: 'open', commits: [{ sha: 'b1', subject: 'the CI report', at: '2026-12-04T18:00:00Z' }] }],
    markers: [
      ...PROD.flatMap((n, i) => Array.from({ length: n }, (_, k) => run('prod', i, k))),
      ...STG.flatMap((n, i) => Array.from({ length: n }, (_, k) => run('stg', i, k))),
      ...Array.from({ length: 7 }, (_, i) => run('prod', i - 7, 0)), ...Array.from({ length: 7 }, (_, i) => run('stg', i - 7, 0)),
    ],
  }],
}

const targets = [
  { id: '3-4-verify-release-ci/S1', title: 'Main to PROD median stays low', name: 'main_to_prod_p50_seconds', labels: {}, target: 1200, better: 'lower' as const },
  { id: '3-4-verify-release-ci/S2', title: 'Platform CI is green', name: 'ci_success_ratio', labels: { pipeline: 'bifrost-ci-platform' }, target: 0.95, better: 'higher' as const },
]

// The same releases as the readings count them, a reading a day.
const perDay = (name: string, ns: number[]): Reading[] => ns.map((value, i) => ({ name, value, window: { from: new Date(Date.parse(W.from) + i * 86_400_000).toISOString(), to: '' } }))

const src = (over: Partial<BriefSources> = {}): BriefSources => ({
  [sourceKey('ci-releases')]: { ok: true, data: { readings: [...perDay('prod_deploys', [1, ...PROD.slice(0, 6)]), ...perDay('stg_deploys', [1, ...STG.slice(0, 6)])] } },
  evaluation: { ok: true, data: ev },
  ciTargets: { ok: true, data: targets },
  ciLineage: { ok: true, data: ciLineage },
  ciNote: { id: 'n1', text: 'test-console fails on a flaky snapshot; fix in review. The infra check was a broken lint rule.', by: 'thread:x', at: '2026-12-06T20:00:00Z' },
  reach: {
    ok: true,
    data: {
      released: { running: [
        { deliverable: 'trade-prod', environment: 'prod', commits: { 'bifrost-trade-api': 'a0' } },
        { deliverable: 'platform-stg', environment: 'stg', commits: { 'bifrost-platform': 'p1' } },
      ] },
      unreleased: {
        'bifrost-trade-api': { ok: true, data: { repo: 'bifrost-trade-api', main: 'a2', prod: { deliverable: 'trade-prod', commit: 'a0' }, count: 2, places: ['trade-prod', 'trade-stg'].map(deliverable => ({ deliverable, commit: 'a0', behind: 2, oldest: { commit: 'a1', waiting_seconds: 9000, entered_main_at: '2026-12-03T00:00:00Z' } })), oldest: { commit: 'a1', waiting_seconds: 9000, entered_main_at: '2026-12-03T00:00:00Z' }, commits: [{ commit: 'a2', waiting_seconds: 60, entered_main_at: '2026-12-04T00:00:00Z' }, { commit: 'a1', waiting_seconds: 9000, entered_main_at: '2026-12-03T00:00:00Z' }] } },
        'bifrost-platform': { ok: true, data: { repo: 'bifrost-platform', main: 'p2', count: 2, places: ['platform-stg', 'platform-prod'].map(deliverable => ({ deliverable, commit: 'p1', behind: 1, oldest: { commit: 'p2', waiting_seconds: 7200, entered_main_at: '2026-12-06T00:00:00Z' } })), commits: [{ commit: 'p2', waiting_seconds: 7200, entered_main_at: '2026-12-06T00:00:00Z' }, { commit: 'p1', waiting_seconds: 9000, entered_main_at: '2026-12-05T22:00:00Z' }] } },
      },
    },
  },
  ownerRequests: { ok: true, data: [] },
  ownerQuestions: { ok: true, data: [] },
  seats: { ok: true, data: [] },
  ...over,
})

const spec = parseBriefHash('#brief?preset=ci')
const cards = (s: BriefSources) => Object.fromEntries(buildBlocks(spec, s).filter(b => b.card).map(b => [b.id, b.card!]))

describe('CI report (preset=ci)', () => {
  it('opens its cards a band after another', () => {
    // m_01M97MRVKZ: the conclusion's row, the two tables, then the three small cards.
    expect(spec.cards).toEqual(['ci-conclusion', 'ci-now', 'ci-stuck', 'ci-merges', 'ci-needs-owner', 'ci-issues', 'ci-rhythm', 'plan-conclusion', 'ci-branches'])
  })

  // 2026-12-07, CI line m_01M98NAWJX: the conclusion took the whole row as a hero and used its left half, and cards.css
  // placed and wrapped the CI cards by id. Now the conclusion is a wide medium card (half the row) and every CI card
  // asks for the shared fit; the stylesheet names no CI card.
  it('sizes the conclusion by its content and leaves placement to the shared size rules', () => {
    const cs = cards(src())
    expect(cs['ci-conclusion']).toMatchObject({ size: 'm', wide: true })
    expect(Object.values(cs).filter(c => c.id.startsWith('ci-')).every(c => c.fit)).toBe(true)
    const css = readFileSync(new URL('../cards/cards.css', import.meta.url), 'utf8')
    expect(css).not.toMatch(/data-card[\^]?=["']?ci-/)
  })

  // CI line m_01M97E4F (12-06 23:02 CT, round 2): the report's one main → PROD time sits beside the number.
  it('concludes with the changes that reached PROD, the median beside it against the week before, and a missed target', () => {
    const c = cards(src())['ci-conclusion']
    expect(c.main).toMatchObject({ value: '263', unit: 'changes main → PROD', tone: 'doing' })
    // The conclusion format v1: the Interface line first (unread here: the fixture serves no capabilities).
    expect(c.side).toEqual([{ text: 'Interface: not read', href: expect.stringContaining('3-4-verify-release-ci') }, 'median 15m 6s main → PROD', 'target 20m', '−18s against the week before'])
    expect(c.say).toBe('1 target missed')
    expect(c.state).toBe('watch')
    expect(c.exceptions.map(e => `${e.text} | ${e.aside}`)).toEqual(['Success · platform 93.8% | target 95.0% · −1.9 pts'])
  })

  // The conclusion format v1 (SDK · Widget, 12-08): the Interface line is CI/CD's seat on the map, not 8-5's empty slice.
  it('draws the Interface line of the CI/CD seat first', () => {
    const capabilities = { ok: true as const, data: { lines: [{ seat: '3-4-verify-release-ci', domains: ['verification', 'delivery'], counts: { routes: 47, tools: 24, actions: 13, events: 11, storage: 0, flagged: 6 } }, { seat: '8-5-ci-brief', domains: ['coordination'], counts: { routes: 0, tools: 0, actions: 0, events: 0, storage: 0, flagged: 0 } }] } }
    const c = cards(src({ capabilities }))['ci-conclusion']
    expect(c.side?.[0]).toEqual({ text: 'Interface: 47 routes · 24 MCP tools · 13 actions · 6 flagged', href: expect.stringContaining('3-4-verify-release-ci') })
  })

  // Round 2 point 3: against the window before in the sentence; a day with no PROD release only as an exception.
  // Round 3 (m_01M97EN5): the same whole days the head names, Nov 29 – Dec 5; Dec 6's releases are not counted yet.
  it('counts releases over the head\'s whole days against the window before and marks a day with no PROD release', () => {
    const c = cards(src())['ci-rhythm']
    expect(c.main).toMatchObject({ value: '15', unit: 'PROD releases', aside: '22 STG' })
    expect(c.say).toBe('the window before: PROD 7, STG 7')
    expect(c.exceptions.map(e => `${e.text} | ${e.aside}`)).toEqual(['Dec 2: no PROD release | STG 1'])
    // The month once, where it turns (CI line m_01M97R10NJ: "Nov 30" beside "Dec 1" ran together).
    expect(c.chart?.kind === 'days' && c.chart.parts.map(p => p.label)).toEqual(['29', '30', 'Dec 1', '2', '3', '4', '5'])
  })

  // Task m_01M97MF04N (8-4-cadence's board rules; tones m_01M97MH7K7): the steps in groups, worse (doing) and new
  // (todo), three rows a group, the rise first, each with the CI line's note on it or that it has said nothing.
  const rowsOf = (c: { table?: { rows: { cells: { text: string }[]; under?: string; group?: { text: string; mark?: string } }[] } }) =>
    c.table!.rows.filter(r => !r.under).map(r => (r.group ? `[${r.group.mark ?? ''} ${r.group.text}]` : r.cells.map(x => x.text).join(' | ')))
  it('groups the steps that rose into worse and new, each with the CI line\'s note on it or that it has said nothing', () => {
    const c = cards(src())['ci-issues']
    // BRIEF-SPEC 5q: the number is the goal's, the pipelines at the success target, against the window before.
    // The platform's target is its own and comes with its reading (m_01M9EGX2Y); infra has none, so no vote (letter m_01M9F1TE0EWV7CFYQXX2GK7CHR).
    expect(c.gauge).toMatchObject({ good: 0, of: 1, was: null })
    expect(c.face).toMatchObject({ rows: [{ name: 'platform', normal: '95.0%+', out: true }, { name: 'infra', normal: null, out: false }] })
    expect(c.exceptions.map(e => `${e.text} | ${e.aside}`)).toEqual(['platform 93.8% | target 95.0%'])
    expect(c.wide).toBeUndefined()
    // The note speaks of test-console and the infra check: the Why column carries its sentence there, blank elsewhere.
    expect(c.table?.columns).toEqual(['Step', 'Why', 'Added'])
    expect(rowsOf(c)).toEqual([
      '[doing Worse: failed more than before · 3]',
      'platform · test-api, most TestAssemblyOnlyShrinks +31 |  | +106',
      'infra · check | The infra check was a broken lint rule. | +78',
      'platform · test-console | test-console fails on a flaky snapshot; fix in review. | +67',
      '[todo New: did not fail before · 1]',
      'platform · step not recorded |  | +1',
    ])
    expect(c.legend?.map(p => `${p.key} ${p.label} ${p.value}`)).toEqual(['doing Worse 3', 'todo New 1', 'done Fixed 0'])
    // A note on none of the steps: no Why column, one line under the table (m_01M97MRVKZ).
    const quiet = cards(src({ ciNote: { id: 'n0', text: 'Rotated the runners.', by: 'thread:x', at: '2026-12-05T20:00:00Z' } }))['ci-issues']
    expect(quiet.table?.columns).toEqual(['Step', 'Added'])
    expect(quiet.lines).toEqual(['The CI line has not said why yet'])
    // CI line m_01M97QGR4V: one line a row, whole on hover; one sentence naming two steps is said once, then Same as above.
    const long = 'test-api and test-console both fail on the shared fixture that the runner image dropped when it moved to the new base, fixed in review.'
    const twice = cards(src({ ciNote: { id: 'n2', text: long, by: 'thread:x', at: '2026-12-06T20:00:00Z' } }))['ci-issues']
    const why = twice.table!.rows.filter(r => !r.group && !r.under).map(r => r.cells[1] as { text: string; title?: string })
    expect(why[0]).toEqual({ text: `${long.slice(0, 79)}…`, title: long })
    expect(why[1]).toEqual({ text: '', })
    expect(why[2]).toEqual({ text: 'Same as above', title: long })
  })

  // CI line m_01M97QKVJ4: a step that failed the window before and not once now is Fixed (done), last and folded. The
  // compare read gives it a row of 0 with that window's count (platform 128170848).
  it('adds the steps fixed since the window before as a folded done group', () => {
    const stopped: Evaluation = { ...ev, readings: [...ev.readings,
      r('ci_failures', { pipeline: 'bifrost-ci-platform', failed_task: 'test-docs' }, 0, 6, 'count'),
      r('ci_failures', { pipeline: 'bifrost-ci-infra', failed_task: 'lint' }, 0, 2, 'count'),
    ] }
    const c = cards(src({ evaluation: { ok: true, data: stopped } }))['ci-issues']
    const fixed = c.table!.rows.filter(x => x.group?.text.startsWith('Fixed') || x.id.startsWith('fixed-'))
    expect(fixed.map(x => (x.group ? `[${x.group.mark} ${x.group.text}${x.group.fold ? ' folded' : ''}]` : `${x.cells.map(y => y.text).join(' | ')}${x.under ? ' (under)' : ''}`))).toEqual([
      '[done Fixed: failed before, not now · 2 folded]',
      'platform · test-docs |  | −6 (under)',
      'infra · lint |  | −2 (under)',
    ])
    expect(c.table!.rows.at(-1)!.id).toBe('fixed-infra/lint')
    expect(c.legend?.map(p => `${p.key} ${p.label} ${p.value}`)).toEqual(['doing Worse 3', 'todo New 1', 'done Fixed 2'])
  })

  // Task m_01M97MF04N and CI line m_01M9ET1NZF: Trade PROD waits for its next release, its own group (waiting), never
  // stuck; Trade STG is an agent's to release and counts. The stuck ones by segment, doing under a day, idle past it.
  // Groups in the board's state order (rule 2, m_01M97Q8Y15); the number's colour is the stuck groups' only.
  it('groups the stuck places by segment and Trade PROD apart as waiting for its next release, which nobody is told waits on them', () => {
    const trade = src().reach as Extract<BriefSources['reach'], { ok: true }>
    const withStg = { ...trade.data, released: { running: [...trade.data.released.running, { deliverable: 'trade-stg', environment: 'stg', commits: { 'bifrost-trade-api': 'a0' } }] } }
    const c = cards(src({ reach: { ok: true, data: withStg } }))['ci-stuck']
    expect(c.main).toMatchObject({ value: '2', aside: 'longest 2h 30m' })
    expect(c.flow![0]!.rows).toEqual([])
    expect(c.face).toMatchObject({ runs: [{ text: 'Trade, not released', state: 'waiting' }] })
    expect(c.say).toBe('2 behind main, the longest 2h 30m · 1 wait for the next Trade release, not stuck')
    expect(rowsOf(c)).toEqual([
      '[waiting Waiting for the next Trade release · 1]',
      'trade-api | trade-prod | 2 behind · 2h 30m',
      '[doing main → STG · 2]',
      'trade-api | trade-stg | 2 behind · 2h 30m',
      'platform | platform-stg | 1 behind · 2h',
    ])
  })

  // One release clears every repository of a deliverable, so past a day they stand as one thing stopped.
  it('draws the stuck repositories of one deliverable as one', () => {
    const reach = src().reach as Extract<BriefSources['reach'], { ok: true }>
    const running = ['bifrost-trade-api', 'bifrost-trade-core'].map(repo => ({ deliverable: 'trade-stg', environment: 'stg', commits: { [repo]: 'a0' } }))
    const day = JSON.parse(JSON.stringify(reach.data.unreleased['bifrost-trade-api']).replace(/"waiting_seconds":\d+/g, '"waiting_seconds":90000')) as (typeof reach.data.unreleased)[string]
    const c = cards(src({ reach: { ok: true, data: { released: { ...reach.data.released, running }, unreleased: { 'bifrost-trade-api': day, 'bifrost-trade-core': day } } } }))['ci-stuck']
    expect(c.main.value).toBe('2')
    expect((c.face as { runs: unknown[] }).runs).toMatchObject([{ text: 'Trade', state: 'stopped', seconds: 90000 }])
    expect(c.names).toEqual({ 'stuck-trade-stg': ['trade-api 2 behind', 'trade-core 2 behind'] })
  })

  // Letter m_01M9F1TE0EWV7CFYQXX2GK7CHR: research has no STG and stood as stuck at it.
  it('stands a stop at main where the deliverable has no STG', () => {
    const reach = src().reach as Extract<BriefSources['reach'], { ok: true }>
    const day = JSON.parse(JSON.stringify(reach.data.unreleased['bifrost-platform']).replace(/"waiting_seconds":\d+/g, '"waiting_seconds":90000')) as (typeof reach.data.unreleased)[string]
    const at = (names: string[]) => cards(src({ reach: { ok: true, data: { released: { ...reach.data.released, running: names.map(n => ({ deliverable: n, environment: n.endsWith('stg') ? 'stg' : 'prod', commits: { 'bifrost-platform': 'p1' } })) }, unreleased: { 'bifrost-platform': day } } } }))['ci-stuck'].face as { runs: { id: string; station: number }[] }
    expect(at(['platform-prod']).runs.map(r => r.station)).toEqual([2])
    expect(at(['platform-stg', 'platform-prod']).runs.find(r => r.id === 'stuck-platform-prod')?.station).toBe(3)
  })

  // Letters m_01M9EY1FWRXXHYQE7XSVHF96ZP: a failed read stood as a place that runs main; m_01M9EH4TBWWBWT801APV1H4WHW:
  // how far a place is behind is the platform's to say, and one it does not name is not read.
  it('counts a place not read as not read, and has no number when none was read', () => {
    const reach = src().reach as Extract<BriefSources['reach'], { ok: true }>
    const at = (released: object[], bad: string[], places?: ReachPlace[]) => cards(src({ reach: { ok: true, data: {
      released: { ...reach.data.released, running: released as typeof reach.data.released.running },
      unreleased: Object.fromEntries(Object.entries(reach.data.unreleased).map(([k, v]) => [k, bad.includes(k) || !v.ok ? { ok: false as const, reason: 'HTTP 502' } : { ...v, data: { ...v.data, places: places ?? v.data.places?.map(p => ({ ...p, behind: 0 })) } }])),
    } } }))['ci-stuck']
    const main = [{ deliverable: 'platform-stg', environment: 'stg', commits: { 'bifrost-platform': 'p2' } }, { deliverable: 'trade-prod', environment: 'prod', commits: { 'bifrost-trade-api': 'a0' } }]
    const one = at(main, ['bifrost-trade-api'])
    expect(one).toMatchObject({ state: 'watch', main: { value: '0' } })
    expect(one.notMeasured).toHaveLength(1)
    expect(one.say).toContain('1 not read')
    expect(at([main[0]!, { deliverable: 'x-prod', environment: 'prod', reason: 'no record' }], []).notMeasured).toEqual(['x-prod: no record'])
    expect(at(main.slice(0, 1), [], []).notMeasured).toEqual(['platform on platform-stg: the platform does not say how far it is behind main'])
    expect(at(main.slice(0, 1), [], [{ deliverable: 'platform-stg', commit: 'gone', behind: null, reason: 'not on main' }]).notMeasured).toEqual(['platform on platform-stg: not on main'])
    const none = at(main, ['bifrost-platform', 'bifrost-trade-api'])
    expect(none).toMatchObject({ state: 'unmeasured', main: { value: 'not measured' } })
    expect(at(main.slice(0, 1), [])).toMatchObject({ state: 'clear', main: { value: '0' } })
  })

  it('tones the Owner\'s card you when something waits on him, done when nothing does', () => {
    expect(cards(src())['ci-needs-owner'].main.tone).toBe('done')
  })

  it('says none when nothing waits on the Owner, and counts the last day\'s merges with the oldest open branch', () => {
    const all = cards(src())
    expect(all['ci-needs-owner'].main.value).toBe('none')
    expect(all['ci-branches'].gauge).toMatchObject({ good: 1, of: 1 })
    expect(all['ci-merges'].gauge).toBeUndefined()
    expect(all['ci-merges'].main.value).toBe('2')
    expect(all['ci-merges'].exceptions).toEqual([])
  })

  // 2026-12-09, BRIEF-SPEC 5q (owner_said ef4a30cd, 3938a775): the page opens with its goal, and every widget but the
  // conclusion says how far it is; one not measured is not at its goal.
  it('opens with the goal: every widget that can be judged has one, and an unmeasured one is not at it', () => {
    const all = Object.values(cards(src()))
    const g = summaryGoal('ci', all)!
    // 2026-12-09 (owner_said aeb2ae4c): Now and Build have no goal; only Health and Debt count.
    expect(g.noGoal).toEqual([])
    expect(g.of).toBe(3)
    // The fixture's per-day read has no main → PROD median: the rhythm is not measured.
    expect(g.open.filter(x => x.state === 'unmeasured').map(x => x.id)).toEqual(['ci-rhythm'])
    const gone = summaryGoal('ci', Object.values(cards(src({ evaluation: { ok: false, reason: 'HTTP 503' } }))))!
    expect(gone.of).toBe(3)
    expect(gone.open.filter(x => x.state === 'unmeasured').map(x => x.id).sort()).toEqual(['ci-issues', 'ci-rhythm'])
  })

  // The rhythm's goal, a day at a time: a day over the target, or with no median, is not at it (never counted as met).
  it('counts the days the main → PROD median kept the target', () => {
    const day = (i: number, value: number | null): Reading => ({ name: 'main_to_prod_p50_seconds', value, standard: 'S1', target: 1200, better: 'lower', met: value == null ? null : value <= 1200, window: { from: new Date(Date.parse(W.from) + i * 86_400_000).toISOString(), to: '' } })
    const base = src()[sourceKey('ci-releases')] as { ok: true; data: Evaluation }
    const c = cards(src({ [sourceKey('ci-releases')]: { ok: true, data: { readings: [...base.data.readings!, ...[900, 1200, null, 1201, 600, 600, 600].map((v, i) => day(i, v))] } } }))['ci-rhythm']
    expect(c.gauge).toMatchObject({ good: 5, of: 7 })
    expect(c.say).toMatch(/^\d+ releases? to PROD in 7 days/)
    expect(c.exceptions[0]).toMatchObject({ text: 'Dec 2: 20m 1s main → PROD', aside: 'target 20m' })
  })

  // CI line m_01M97QKVJ4: the merges card draws the last day as a git graph, a lane a repository and a sub-lane an open
  // branch, newest first, 30 rows at most and the rest as +N; from the card's own model, not /api/v1/lineage (ZONE-2).
  it('draws the merges as a git graph, a lane a repository and one an open branch, 30 rows at most', () => {
    const chart = cards(src())['ci-merges'].chart
    expect(chart?.kind).toBe('graph')
    const g = chart as Extract<NonNullable<typeof chart>, { kind: 'graph' }>
    expect(g.lanes.map(l => `${l.key}${l.branch ? ' (branch)' : ''}`)).toEqual(['bifrost-platform main', 'bifrost-platform feat-report (branch)'])
    expect(g.rows.map(r => `${r.lane} ${r.text}`)).toEqual(['0 one', '0 two', '1 the CI report'])
    expect(g.more).toBe(0)
    const many: LineageResponse = { ...ciLineage, graph: [{ ...ciLineage.graph![0], main: Array.from({ length: 33 }, (_, i) => ({ sha: `x${i}`, subject: `c${i}`, at: new Date(Date.parse('2026-12-06T11:00:00Z') - i * 60_000).toISOString() })) }] }
    const big = cards(src({ ciLineage: { ok: true, data: many } }))['ci-merges'].chart as typeof g
    expect(big.rows).toHaveLength(MERGE_GRAPH_ROWS)
    expect(big.more).toBe(34 - MERGE_GRAPH_ROWS)
  })

  it('gives the text face the same cards in the same order, the median with them', () => {
    const text = briefText(spec, buildBlocks(spec, src()), 'Read now · this week')
    const names = ['CI conclusion', 'CI right now', 'Stuck in delivery', 'Merged today', 'CI needs you', 'CI issues', 'Release rhythm', 'Old branches']
    const at = names.map(n => text.search(new RegExp(`\\n *${n} \\[`)))
    expect(at.every(i => i > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(text).toContain('263 changes main → PROD')
    expect(text).toContain('median 15m 6s main → PROD · target 20m')
    // The text face groups as the page does (task m_01M97MF04N).
    expect(text).toContain('  [doing: Worse: failed more than before · 3]\n  platform · test-api')
  })
})

describe('what a deliverable ships', () => {
  // m_01M97EN5 (PROD 12-06): research-prod recorded the infra checkout it was built with and read 200+ behind on it.
  it('counts its own repositories, not the infra checkout or the pinned UI a release records', () => {
    expect(shipsRepo('research-prod', 'bifrost-research')).toBe(true)
    expect(shipsRepo('research-prod', 'bifrost-trade-infra')).toBe(false)
    expect(shipsRepo('platform-stg', 'bifrost-platform')).toBe(true)
    expect(shipsRepo('platform-stg', 'bifrost-ui')).toBe(false)
    expect(shipsRepo('market-data-prod', 'bifrost-platform-plugin-market-data')).toBe(true)
    expect(shipsRepo('trade-stg', 'bifrost-trade-api')).toBe(true)
  })
})

describe('the head\'s whole days', () => {
  // m_01M97EN5: with the evaluation unread the rhythm still ends at the start of today, CT, in CST and in CDT.
  it('finds the start of the CT day', () => {
    expect(new Date(ctDayStart(Date.parse('2026-12-07T05:16:00Z'))).toISOString()).toBe('2026-12-06T06:00:00.000Z')
    expect(new Date(ctDayStart(Date.parse('2026-07-04T12:00:00Z'))).toISOString()).toBe('2026-07-04T05:00:00.000Z')
  })
})

describe('the glance both faces share', () => {
  it('judges a target on this window\'s value and leaves Queue out when it has none', () => {
    const g = ciGlance(ev, spec, { ok: true, data: targets })
    expect(g.measures.map(m => m.key)).toEqual(['success', 'time', 'prod', 'failed'])
    expect(g.headline).toMatchObject({ tone: 'worse', strong: 'Platform success 93.8%, below its 95.0% target' })
    expect(g.measures.find(m => m.key === 'failed')).toMatchObject({ text: '305', also: 'platform 220, was 48 · the others 85' })
  })

  it('names a run with no failed step in plain words', () => {
    const g = ciGlance(ev, spec, undefined)
    expect(g.worse.some(w => w.name === 'step not recorded')).toBe(true)
    expect(g.targetsWhy).toBe('the CI line\'s targets are not read yet')
  })

  it('finds the note\'s sentence on a step or its test', () => {
    const w = { key: 'k', where: 'platform', name: 'test-api', now: 1, before: 0, added: 1, tests: [{ name: 'TestX', now: 1, before: 0, added: 1 }] }
    expect(noteOn({ id: 'n', text: 'First thing. TestX is flaky, fixing.', by: 'b', at: '2026-12-06T00:00:00Z' }, w)).toBe('TestX is flaky, fixing.')
    expect(noteOn({ missing: 'no note' }, w)).toBeNull()
  })
})

// 2026-12-08, BRIEF-SPEC 5j (Owner: the slowest read held the whole page): a block waits only for the reads it
// touches; the others are built at once.
describe('still reading', () => {
  it('marks only the blocks that touch a read not answered yet', () => {
    const blocks = buildBlocks(spec, src({ ciLineage: { ok: false, reason: 'still reading' } }), new Map([['ciLineage', 'the commits']]))
    const reading = blocks.filter(b => b.reading).map(b => b.id)
    expect(reading.length).toBeGreaterThan(0)
    expect(reading.length).toBeLessThan(blocks.length)
    expect(blocks.find(b => b.reading)!.reading).toEqual(['the commits'])
    expect(buildBlocks(spec, src()).some(b => b.reading)).toBe(false)
  })
})
