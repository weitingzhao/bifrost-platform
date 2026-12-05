import { describe, expect, it } from 'vitest'
import type { ReleaseWindowResponse } from '@/domains/delivery/api/deliveryTypes'
import type { Read } from '../briefCells'
import { linePlanBlock, type LedgerLine } from '../lineBlocks'
import type { Reach } from '../reachBlock'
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
})
