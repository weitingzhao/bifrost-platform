// 2026-12-06, 8-5-ci-brief task m_01M97D44 (ci-rhythm/ci-merges): the CI page becomes a department manager's report;
// release rhythm and the last day's merges are counted from the lineage graph, the same model for the page and get_brief.
import { describe, expect, it } from 'vitest'
import type { LineageResponse } from '@/api/lineage'
import { parseBriefHash } from '../briefSpec'
import { type Evaluation, plainReason } from '../briefCells'
import { isCiPage } from '../ciPage'
import { briefPlan, briefTextFromPlatform } from '../briefText'
import { buildBlocks } from '../briefModel'
import { CI_RELEASES_SOURCE, ciLineageOf, ciMergesBlock, ciMergesModel, ciRhythmBlock, ciRhythmModel } from '../ciRhythm'

const NOW = Date.parse('2026-12-06T18:00:00Z')
const H = 3_600_000
const c = (sha: string, at: string, extra: Record<string, unknown> = {}) => ({ sha, subject: `subject ${sha}`, at, ...extra })
const m = (run: string, env: string, at: string, sha: string, deploys = true) => ({ lane: 'app', env, run, at, deploys, sha })

/** platform: c0 (not on PROD), c1 and c2 carried by p2 (c2 by the newer c1's release), c3 and c4 in the window before
 *  carried by p1; p3 built the older c2 after c0 landed and so does not carry c0. infra shares the STG run s3. */
const LINEAGE: LineageResponse = {
  generated_at: '2026-12-06T18:00:00Z', since: '2026-11-21T18:00:00Z', days: 15, reachability: 'ok', threads: [], coverage: [], releases: [], errors: [],
  graph: [
    {
      repo: 'platform', default: 'main',
      main: [c('c0aaaaaaaa', '2026-12-06T10:00:00Z'), c('c1', '2026-12-05T12:00:00Z'), c('c2', '2026-12-04T12:00:00Z'), c('c3', '2026-11-25T12:00:00Z'), c('c4', '2026-11-24T12:00:00Z')],
      branches: [
        { name: 'feat-a', status: 'open', commits: [c('b1', '2026-12-03T18:00:00Z'), c('b2', '2026-12-06T06:00:00Z', { landed_by: 'change_id', landed_sha: 'c0aaaaaaaa' })] },
        { name: 'agentd-x', status: 'superseded', commits: [c('x1', '2026-12-01T18:00:00Z')] },
      ],
      markers: [
        m('p3', 'prod', '2026-12-06T12:00:00Z', 'c2'),
        m('p2', 'prod', '2026-12-05T18:00:00Z', 'c1'),
        m('s3', 'stg', '2026-12-05T14:00:00Z', 'c1'),
        m('s2b', 'stg', '2026-12-04T15:00:00Z', 'c2', false),
        m('s2', 'stg', '2026-12-04T14:00:00Z', 'c2'),
        m('p1', 'prod', '2026-11-25T14:00:00Z', 'c3'),
        m('s1', 'stg', '2026-11-25T13:00:00Z', 'c3'),
        m('s0', 'stg', '2026-11-24T13:00:00Z', 'c4'),
      ],
    },
    { repo: 'infra', default: 'main', main: [c('i0', '2026-12-05T13:00:00Z')], branches: [{ name: 'old', commits: [c('o1', '2026-12-02T18:00:00Z')] }], markers: [m('s3', 'stg', '2026-12-05T14:00:00Z', 'i0')] },
    { repo: 'research', default: 'main', main: [], branches: [], markers: [] },
  ],
}

const deploys = (name: string, value: number, prev: number | null = null, from?: string) => ({ name, value, prev, ...(from ? { window: { from, to: from } } : {}) })
const RELEASES = {
  window: { ok: true as const, data: { readings: [deploys('stg_deploys', 5, 2), deploys('prod_deploys', 3, 4)] } as Evaluation },
  byDay: { ok: true as const, data: { readings: [deploys('stg_deploys', 4, null, '2026-12-05T06:00:00Z'), deploys('prod_deploys', 3, null, '2026-12-05T06:00:00Z'), deploys('prod_deploys', 9, null, '2026-11-20T06:00:00Z'), deploys('prod_deploys', 0, null, '2026-12-04T06:00:00Z')] } as Evaluation },
}

describe('ci-rhythm', () => {
  // 2026-12-06, 8-5-ci-brief task m_01M97D44 (ci-rhythm/ci-merges): distinct deploying runs per repo and in total (a run
  // building two repos once), a release built from a newer main commit covers the older ones, an older build does not.
  it('counts releases, main→PROD and not-yet against the window before', () => {
    const model = ciRhythmModel(LINEAGE, 7, NOW)
    const platform = model.rows.find(r => r.repo === 'platform')!
    expect(platform.now).toEqual({ stg: 2, prod: 1, toProd: 2, medianMs: 18 * H, notYet: 0 })
    expect(platform.before).toEqual({ stg: 2, prod: 1, toProd: 2, medianMs: 14 * H, notYet: 0 })
    expect(model.rows.find(r => r.repo === 'infra')!.now).toEqual({ stg: 1, prod: 0, toProd: 0, medianMs: null, notYet: null })
    expect(model.total.now).toEqual({ stg: null, prod: null, toProd: 2, medianMs: 18 * H, notYet: 0 })
    expect(model.quiet).toEqual(['research'])
  })

  // 2026-12-06, 8-5-ci-brief task m_01M97D44 (ci-rhythm/ci-merges): on PROD data a platform release carried the same
  // pinned bifrost-ui commit every time (408 PROD markers in 14 days), crediting bifrost-ui with every platform release;
  // a repository counts only the releases that brought it a commit the run before had not, the total every run once.
  it('counts a release for a pinned repository only when its commit changed', () => {
    const ui = { repo: 'ui', default: 'main', main: [c('u1', '2026-12-04T10:00:00Z'), c('u0', '2026-12-01T10:00:00Z')], branches: [], markers: [
      m('p6', 'prod', '2026-12-06T12:00:00Z', 'u1'), m('p5', 'prod', '2026-12-05T12:00:00Z', 'u1'), m('p4', 'prod', '2026-12-04T12:00:00Z', 'u1'),
      m('p3', 'prod', '2026-12-03T12:00:00Z', 'u0'), m('p0', 'prod', '2026-11-20T12:00:00Z', 'u0'),
    ] }
    const model = ciRhythmModel({ ...LINEAGE, graph: [ui] }, 7, NOW)
    expect(model.rows[0].now.prod).toBe(1)
    // engine and plugins reach PROD by an infra pin: no PROD marker, so not-yet is not measured rather than every commit.
    expect(ciRhythmBlock({ ok: true, data: LINEAGE }, { days: 7 }, NOW).rows[1][5]).toMatchObject({ text: '–' })
  })

  // 2026-12-09, sdk-widget-shell/I43 (task m_01M9E9YEVVEN54M8YRE3B6FER7): the total and the days are the platform's
  // stg_deploys and prod_deploys, not the page's count of markers; a day with no reading is not measured, never 0.
  it('takes the releases in all and per Chicago day from the readings', () => {
    const model = ciRhythmModel(LINEAGE, 7, NOW, RELEASES)
    expect(model.total.now).toMatchObject({ stg: 5, prod: 3 })
    expect(model.total.before).toMatchObject({ stg: 2, prod: 4 })
    const { byDay } = model
    expect(byDay.map(d => d.label)).toEqual(['Nov 29', 'Nov 30', 'Dec 1', 'Dec 2', 'Dec 3', 'Dec 4', 'Dec 5'])
    expect(byDay.filter(d => d.stg != null || d.prod != null).map(d => [d.label, d.stg, d.prod])).toEqual([['Dec 4', null, 0], ['Dec 5', 4, 3]])
    expect(ciRhythmBlock({ ok: true, data: LINEAGE }, { days: 7 }, NOW).rows[2][1]).toMatchObject({ text: '–' })
    expect(ciRhythmBlock({ ok: true, data: LINEAGE }, { days: 7 }, NOW, RELEASES).lead).toBe('Worse than before: all repos PROD releases 4→3')
    expect(CI_RELEASES_SOURCE.engine.params.name).toContain('stg_deploys,prod_deploys')
    // PROD 2026-12-09: 30 days of it took 11 s cold; only the default week is read, and another window draws no days.
    expect(CI_RELEASES_SOURCE.engine.params.days).toBe('7')
    expect(ciRhythmModel(LINEAGE, 14, NOW, RELEASES).byDay.every(d => d.prod == null)).toBe(true)
  })

  // 2026-12-06, 8-5-ci-brief task m_01M97D44 (ci-rhythm/ci-merges): the worse line names the longer median; the window
  // before shows beside each count.
  it('draws the rows, the total and what got worse', () => {
    const b = ciRhythmBlock({ ok: true, data: LINEAGE }, { days: 7 }, NOW)
    expect(b.rows.map(r => r[0].text)).toEqual(['platform', 'infra', 'Total'])
    expect(b.rows[0].map(x => x.text)).toEqual(['platform', '2', '1', '2', '18h', '0'])
    expect(b.rows[0][4].sub).toBe('before 14h')
    // 2026-12-06, 8-5-ci-brief: the report's one main→PROD time is evaluation main_to_prod_p50_seconds; the per-commit
    // p50 stays in the repository rows, out of the total and the lead.
    expect(b.columns[4]).toBe('Commit main→PROD p50')
    expect(b.rows[2][4].text).toBe('–')
    // 2026-12-06: on PROD the Total's reason was over 140 characters and get_brief said "the source could not be read".
    expect(plainReason(b.rows[2][4].title!).raw).toBeUndefined()
    expect(b.lead).toBeUndefined()
    const fewer = ciRhythmBlock({ ok: true, data: { ...LINEAGE, graph: LINEAGE.graph!.map(g => ({ ...g, markers: g.markers.filter(x => x.run !== 'p2' && x.run !== 'p3') })) } }, { days: 7 }, NOW)
    expect(fewer.lead).toBe('Worse than before: platform PROD releases 1→0')
    expect(b.notes?.join(' ')).toMatch(/bifrost-land rebases/)
  })

  // 2026-12-06, 8-5-ci-brief task m_01M97D44 (ci-rhythm/ci-merges): days × 2 past the engine's 30 days: no window before.
  it('says the window before is not measured past 30 days', () => {
    const b = ciRhythmBlock({ ok: true, data: { ...LINEAGE, days: 30 } }, { days: 20 }, NOW)
    expect(b.lead).toBeUndefined()
    expect(b.rows[0][1].sub).toBeUndefined()
    expect(b.notes?.join(' ')).toMatch(/Window before: not measured/)
  })

  // 2026-12-06, 8-5-ci-brief task m_01M97D44 (ci-rhythm/ci-merges): an unread or malformed lineage is the block's reason, never 0.
  it('says not read when the lineage was not read', () => {
    expect(ciRhythmBlock(undefined, { days: 7 }, NOW).empty).toMatch(/^not read/)
    expect(ciRhythmBlock({ ok: false, reason: 'lineage: HTTP 503' }, { days: 7 }, NOW)).toMatchObject({ rows: [], empty: 'not read: lineage: HTTP 503' })
    expect(ciMergesBlock({ ok: false, reason: 'lineage: HTTP 503' }, NOW).empty).toBe('not read: lineage: HTTP 503')
    expect(() => ciLineageOf({ threads: [] })).toThrow(/unexpected answer/)
  })
})

describe('ci-merges', () => {
  // 2026-12-06, 8-5-ci-brief task m_01M97D44 (ci-rhythm/ci-merges): main commits of the last 24 h; open branch commits not
  // on main in any form (landed and superseded left out); a branch with no status is open (older server).
  it('counts merges and open branch commits per repo', () => {
    const model = ciMergesModel(LINEAGE, NOW)
    expect(model.rows).toEqual([
      { repo: 'platform', merged: 1, open: 1, oldestOpenAt: '2026-12-03T18:00:00Z' },
      { repo: 'infra', merged: 0, open: 1, oldestOpenAt: '2026-12-02T18:00:00Z' },
    ])
    expect(model.total).toEqual({ repo: 'Total', merged: 1, open: 2, oldestOpenAt: '2026-12-02T18:00:00Z' })
    expect(model.commits.map(x => [x.short, x.on])).toEqual([['c0aaaaaa', 'main'], ['b1', 'feat-a'], ['o1', 'old']])
    const b = ciMergesBlock({ ok: true, data: LINEAGE }, NOW)
    expect(b.rows.map(r => r.map(x => x.text))).toEqual([['platform', '1', '1', '3d'], ['infra', '0', '1', '4d'], ['Total', '1', '2', '4d']])
  })
})

describe('ci report blocks in the brief', () => {
  // 2026-12-06, 8-5-ci-brief task m_01M97D44 (ci-rhythm/ci-merges): one lineage read for both blocks, its days from the
  // window; the CI page stays the five CI blocks.
  // 12-06, m_01M97EN5: rhythm's window ends at the start of today (CT), up to a day before the read's end: one day more.
  it('plans one lineage read and leaves the CI page alone', () => {
    expect(briefPlan(parseBriefHash('#brief?b=ci-rhythm,ci-merges')).ciLineage).toBe(15)
    expect(briefPlan(parseBriefHash('#brief?b=ci-merges')).ciLineage).toBe(14)
    expect(briefPlan(parseBriefHash('#brief?b=ci-rhythm&days=3')).ciLineage).toBe(7)
    expect(briefPlan(parseBriefHash('#brief?b=ci-rhythm&days=20')).ciLineage).toBe(30)
    expect(briefPlan(parseBriefHash('#brief')).ciLineage).toBeNull()
    expect(isCiPage(parseBriefHash('#brief?b=ci-highlights,ci-runs,ci-duration,ci-queue,ci-failures'))).toBe(true)
    expect(isCiPage(parseBriefHash('#brief?b=ci-highlights,ci-runs,ci-duration,ci-queue,ci-failures,ci-rhythm'))).toBe(false)
  })

  // 2026-12-06, 8-5-ci-brief task m_01M97D44 (ci-rhythm/ci-merges): the text face reads the platform path and draws the
  // same numbers as the page's blocks.
  it('gives the text face the same numbers as the page', async () => {
    const spec = parseBriefHash('#brief?b=ci-rhythm,ci-merges&as=text')
    const get = (path: string) => (path === '/api/v1/lineage?days=15&graph=true' ? Promise.resolve(LINEAGE) : Promise.reject(new Error('HTTP 404')))
    const text = await briefTextFromPlatform(spec, get, NOW)
    expect(text).toContain('platform | 2 (before 2) | 1 (before 1) | 2 (before 2) | 18h (before 14h) | 0')
    expect(text).toContain('Total | 1 | 2 | 4d (Dec 2)')
    const page = buildBlocks(spec, { evaluation: { ok: true, data: { readings: [] } }, ciLineage: { ok: true, data: LINEAGE } })
    expect(page[0].rows[0].map(x => x.text)).toEqual(['platform', '2', '1', '2', '18h', '0'])
  })
})
