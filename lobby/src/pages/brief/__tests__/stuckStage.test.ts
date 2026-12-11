import { describe, expect, it } from 'vitest'
import type { ReleaseWindowResponse } from '@/domains/delivery/api/deliveryTypes'
import type { Read, SessionManifest } from '../briefCells'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PlanDrawing } from '../PlanDrawing'
import { linePlanBlock, type LedgerLine } from '../lineBlocks'
import { hostCheckouts, type Reach } from '../reachBlock'
import { itemStage, stuckSummary, windowWords } from '../stuckStage'

// 2026-12-04 PROD: the 10-cockpit G2 page did not move for 20 minutes while its fixes sat on main awaiting a release,
// and why was only in a chat (owner_said 64343f32). Each open item now says where its commits wait, from the records.
const now = Date.parse('2026-12-05T03:30:00Z')
const reach: Read<Reach> = {
  ok: true,
  data: {
    released: {
      running: [
        { deliverable: 'platform-prod', environment: 'prod', commits: { 'bifrost-platform': 'aaa000001' } },
        { deliverable: 'platform-stg', environment: 'stg', commits: { 'bifrost-platform': 'ccc000003' } },
      ],
    },
    unreleased: {
      // Newest first: ddd is newer than STG's ccc, bbb older than it (so on STG).
      'bifrost-platform': { ok: true, data: { repo: 'bifrost-platform', complete: true, commits: [
        { commit: 'ddd000004', waiting_seconds: 1800 },
        { commit: 'ccc000003', waiting_seconds: 3600 },
        { commit: 'bbb000002', waiting_seconds: 7200 },
      ] } },
      'bifrost-ui': { ok: false, reason: 'HTTP 502' },
    },
  },
}
const held: Read<ReleaseWindowResponse> = { ok: true, data: { open: true, window: { who: 'thread:local_d303ae46-113a-4d47-90e4-c8942f5fbbe5', what: 'platform prod', env: 'prod', pid: 1, host: 'h', started_at: '2026-12-05T03:00:00Z' } } }
const ev = (sha: string, note: string, at = '2026-12-05T01:30:00Z') => ({ kind: 'commit', ref: `bifrost-platform@${sha}full`, at, note })

describe('stuck stage', () => {
  it('places an item at its furthest-behind commit: ready, then main not STG, then STG not PROD', () => {
    expect(itemStage([ev('eee000005', 'not on main'), ev('ddd000004', 'on main, not on PROD')], reach, held, now)).toMatchObject({ stage: 'ready', count: 1, waitedSeconds: 7200, window: null, text: 'on ready, not on main · 1 commit · waiting 2h' })
    expect(itemStage([ev('ddd000004', 'on main, not on PROD'), ev('bbb000002', 'on main, not on PROD')], reach, held, now)).toMatchObject({ stage: 'main', count: 1, waitedSeconds: 1800 })
    const stg = itemStage([ev('bbb000002', 'on main, not on PROD'), ev('aaa000001', 'on PROD')], reach, held, now)
    expect(stg).toMatchObject({ stage: 'stg', waitedSeconds: 7200, window: 'release window held by local_d303ae46 (platform prod) for 30m' })
    expect(itemStage([ev('aaa000001', 'on PROD')], reach, held, now)).toBeNull()
  })
  // 2026-12-05 PROD: an older infra commit read "not placed: … not among … (list incomplete)" though STG ran a newer
  // commit on the cut-short list. One not on a cut-short list is older than every listed one: on STG when STG runs a
  // listed commit. Positive control: the same list marked complete still says it is not among them.
  it('places a commit older than a cut-short list on STG when STG runs a listed commit', () => {
    const cut = (complete: boolean): Read<Reach> => ({ ok: true, data: { released: { running: [{ deliverable: 'platform-stg', environment: 'stg', commits: { 'bifrost-platform': 'ccc000003' } }] }, unreleased: { 'bifrost-platform': { ok: true, data: { repo: 'bifrost-platform', complete, commits: [{ commit: 'ddd000004', waiting_seconds: 1800 }, { commit: 'ccc000003', waiting_seconds: 3600 }] } } } } })
    expect(itemStage([ev('old000001', 'on main, not on PROD', '2026-12-04T03:30:00Z')], cut(false), held, now)).toMatchObject({ stage: 'stg', waitedSeconds: 86400 })
    expect(itemStage([ev('old000001', 'on main, not on PROD')], cut(true), held, now)).toEqual({ unknown: 'old000001 not among bifrost-platform\'s commits not on PROD' })
    // 2026-12-05, UI chief of staff: "list incomplete" did not say which list; it names the read and how far it goes.
    const noStg: Read<Reach> = { ok: true, data: { released: { running: [] }, unreleased: { 'bifrost-platform': { ok: true, data: { repo: 'bifrost-platform', complete: false, count: 140, commits: [{ commit: 'ddd000004', waiting_seconds: 1800 }] } } } } }
    expect(itemStage([ev('old000001', 'on main, not on PROD')], noStg, held, now)).toEqual({ unknown: 'old000001 is older than the newest 1 of the 140 commits bifrost-platform\'s main has and PROD lacks: the list GET /api/v1/delivery/unreleased?repo=bifrost-platform serves stops there, and no STG runs a commit on it' })
  })
  // 2026-12-09 13:18 CT PROD, the CI line: 3-4-verify-release-ci/I18 read "waiting 739959d", a commit the lineage holds
  // none of, served at 0001-01-01. Positive control: beside a commit that does wait, the item waits at that one.
  it('a named commit the lineage holds none of waits nowhere', () => {
    const gone = { kind: 'commit', ref: 'bifrost-trade-infra@0123456789abc', at: '0001-01-01T00:00:00Z', note: 'named, but the lineage holds no such commit (another repository, a wrong sha, or older than the window)' }
    expect(itemStage([gone], reach, held, now)).toEqual({ unknown: 'bifrost-trade-infra@012345678: the lineage holds no such commit' })
    expect(itemStage([gone, ev('ddd000004', 'on main, not on PROD')], reach, held, now)).toMatchObject({ stage: 'main', count: 1, waitedSeconds: 1800 })
  })
  it('says what it could not read, never 0', () => {
    expect(itemStage([ev('ddd000004', 'on main, not on PROD')], { ok: false, reason: 'HTTP 500' }, held, now)).toEqual({ unknown: 'delivery not read: HTTP 500' })
    expect(itemStage([{ kind: 'commit', ref: 'bifrost-ui@x1', note: 'on main, not on PROD' }], reach, held, now)).toEqual({ unknown: 'bifrost-ui not read: HTTP 502' })
    expect(windowWords({ ok: false, reason: 'HTTP 403' }, now)).toBe('release window not read: HTTP 403')
    expect(windowWords({ ok: true, data: { open: false } }, now)).toBe('no release window held')
  })
  it('sums the open work by stage, with what moved in the last day', () => {
    const items = [{ changed_at: '2026-12-05T02:00:00Z' }, { since: '2026-12-01T00:00:00Z' }, { since: '2026-12-01T00:00:00Z' }]
    const s = stuckSummary(items, [itemStage([ev('ddd000004', 'on main, not on PROD')], reach, held, now), itemStage([ev('eee000005', 'not on main')], reach, held, now), null], held, now)
    expect(s).toMatchObject({ moved: 1, ready: 1, main: 1, stg: 0, idle: 1 })
    expect(s.text).toBe('Last 24h: 1 of 3 moved · 2 waiting on landing or release (1 on ready, 1 on main not STG, 0 on STG not PROD) · 1 with nothing waiting to release · release window held by local_d303ae46 (platform prod) for 30m')
  })
  it('puts the stage on line-plan rows and the summary on top, only when the delivery reads were asked', () => {
    const ledger: LedgerLine = { id: '10-cockpit', items: [
      { id: '10-cockpit/I1', kind: 'item', title: 'waits release', work: ['LANE-X'], since: '2026-12-04T00:00:00Z', status: 'pending', status_reason: '0 of 1 commits on PROD', progress: { done: 0, total: 1, unit: 'commits_on_prod' }, evidence: [ev('bbb000002', 'on main, not on PROD')] },
    ] }
    const b = linePlanBlock('10-cockpit', { ok: true, data: ledger }, now, false, undefined, null, {}, null, { reach, window: held })
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    expect(b.plan.inProgress[0].stage?.text).toBe('on STG, not on PROD · 1 commit · waiting 2h · release window held by local_d303ae46 (platform prod) for 30m')
    expect(b.plan.stuck).toMatch(/^Last 24h: 1 of 1 moved · 1 waiting on landing or release \(0 on ready, 0 on main not STG, 1 on STG not PROD\)/)
    expect(b.rows[0][0].text).toBe(b.plan.stuck)
    expect(b.rows.find(r => r[0].text === 'waits release')?.[2].text).toMatch(/^on STG, not on PROD/)
    const without = linePlanBlock('10-cockpit', { ok: true, data: ledger }, now)
    if (without.plan?.kind !== 'line') throw new Error('no line plan')
    expect(without.plan.stuck).toBeNull()
    expect(without.plan.inProgress[0].stage).toBeNull()
  })
  // 2026-12-05 PROD (task m_01M925T5JVCBCAGTX4G0ANM6FD): a Skill and a tech-debt commit of bifrost-trade-infra read
  // "on STG, not on PROD · no release window held", though no release carries agent-config/. A commit the ledger reads
  // as having no release step is placed by each host's shared checkout, never STG/PROD or the release window; one whose
  // release step was not read is not placed. Positive control: the same commit with the plain note still reads STG.
  it('places a commit no release carries by the shared checkouts, never on STG or PROD', () => {
    const infra = (checkouts?: Reach['checkouts']): Read<Reach> => ({ ok: true, data: { ...(checkouts ? { checkouts } : {}), released: { running: [{ deliverable: 'trade-stg', environment: 'stg', commits: { 'bifrost-trade-infra': 'i2' } }] }, unreleased: {
      'bifrost-trade-infra': { ok: true, data: { repo: 'bifrost-trade-infra', main: 'i3full', complete: true, commits: [
        { commit: 'i3full', waiting_seconds: 600 }, { commit: 'i2full', waiting_seconds: 10800 }, { commit: 'i1full', waiting_seconds: 14400 },
      ], at: [{ commit: 'i1', behind: 2 }, { commit: 'i2', behind: 1 }, { commit: 'i3', behind: 0 }] } },
    } } })
    const at = (host: string, head: string, when = '2026-12-05T03:00:00Z'): SessionManifest => ({ session: `s-${host}-${head}`, harness: 'claude', host, checkouts: { 'bifrost-trade-infra': head }, checkouts_at: when })
    const skill = [{ kind: 'commit', ref: 'bifrost-trade-infra@i2full', at: '2026-12-05T00:30:00Z', note: 'on main, no release step' }]
    const behind = infra({ ok: true, data: hostCheckouts([at('mac-trader', 'i1'), at('mac-trader', 'i3', '2026-12-05T01:00:00Z'), at('mini', 'i3')]) })
    const s = itemStage(skill, behind, held, now)
    expect(s).toMatchObject({ stage: 'checkout', window: null, waitedSeconds: 10800, text: 'on main, not in the shared checkout · 1 commit · waiting 3h · behind on mac-trader' })
    expect(JSON.stringify(s)).not.toMatch(/STG|PROD|release window/)
    expect(itemStage(skill, infra({ ok: true, data: hostCheckouts([at('mac-trader', 'i2'), at('mini', 'i3')]) }), held, now)).toBeNull()
    expect(itemStage(skill, infra(), held, now)).toEqual({ unknown: 'shared checkouts not read' })
    expect(itemStage(skill, infra({ ok: true, data: [] }), held, now)).toEqual({ unknown: 'no session has reported its checkout of bifrost-trade-infra' })
    expect(itemStage([{ ...skill[0], note: 'on main, release step not read' }], behind, held, now)).toEqual({ unknown: 'bifrost-trade-infra@i2full: whether a release carries it was not read' })
    expect(itemStage([{ ...skill[0], note: 'on main, not on PROD' }], behind, held, now)).toMatchObject({ stage: 'stg' })
    const sum = stuckSummary([{ since: '2026-12-01T00:00:00Z' }], [s], held, now)
    expect(sum.text).toContain('1 on main not in the shared checkout')
  })
  // 2026-12-04 PROD: the line's explanation of a page that did not move lived only in a chat (owner_said 64343f32);
  // the line's newest note (put_brief_note line=) now sits on top of line-plan, marked stale once the ledger moved.
  it("shows the line's newest note on top, stale once the ledger changed after it, and why when there is none", () => {
    const ledger: LedgerLine = { id: '10-cockpit', items: [{ id: '10-cockpit/I1', kind: 'item', title: 'x', work: ['LANE-X'], since: '2026-12-05T02:00:00Z', status: 'pending' }] }
    const note = (at: string) => ({ id: 'abcdefabcdef', text: 'Fixes are on main; the release is queued.', by: 'thread:local_f43355c1-4ea1-48a8-a330-2b37224a3b2e', at })
    const fresh = linePlanBlock('10-cockpit', { ok: true, data: ledger }, now, false, undefined, null, {}, null, { note: note('2026-12-05T03:20:00Z') })
    if (fresh.plan?.kind !== 'line') throw new Error('no line plan')
    expect(fresh.plan.lineNote).toMatchObject({ text: 'Fixes are on main; the release is queued.', stale: false })
    expect((fresh.plan.lineNote as { byline: string }).byline).toMatch(/^Line's note · thread:local_f43355c1 · /)
    expect(fresh.rows[0][0].text).toMatch(/^Line's note · .*: Fixes are on main/)
    const old = linePlanBlock('10-cockpit', { ok: true, data: ledger }, now, false, undefined, null, {}, null, { note: note('2026-12-05T01:00:00Z') })
    if (old.plan?.kind !== 'line') throw new Error('no line plan')
    expect(old.plan.lineNote).toMatchObject({ stale: true })
    expect(old.rows[0][0].text).toContain("older than the line's last change")
    const none = linePlanBlock('10-cockpit', { ok: true, data: ledger }, now, false, undefined, null, {}, null, { note: { missing: 'no note written for this line in the last 90 days' } })
    if (none.plan?.kind !== 'line') throw new Error('no line plan')
    expect(none.plan.lineNote).toEqual({ missing: 'no note written for this line in the last 90 days' })
    expect(none.notes?.join(' ')).toContain("Line's note: none shown (no note written for this line in the last 90 days)")
  })

  // 2026-12-05 PROD, UI chief of staff: G2 read "40% done" and looked like no progress, though nearly all commits of the
  // four open items were on PROD. The top shows a second number, work landed (commits the items name that reached
  // PROD), beside items done, each saying what it counts; the text face says the same number.
  it('shows work landed beside items done, on both faces', () => {
    const ledger: LedgerLine = { id: '10-cockpit', rollup: { percent_done: 40, items_done: 4, items_open: 6, items_total: 10, commits_done: 28, commits_total: 38 }, items: [] }
    const b = linePlanBlock('10-cockpit', { ok: true, data: ledger }, now)
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    const html = renderToStaticMarkup(createElement(PlanDrawing, { plan: b.plan }))
    // I41 (LANE-FE-NO-COUNT): the ledger serves commits_done of commits_total and no percent; the page divides none.
    expect(html).toMatch(/data-testid="plan-landed"[^>]*>.*28 of 38.*work landed.*commits on PROD/)
    expect(html).not.toContain('74%')
    expect(html).toContain('items done')
    expect(b.lead).toContain('40% done (4 of 10 items) · 28 of 38 commits on PROD')
  })
})
