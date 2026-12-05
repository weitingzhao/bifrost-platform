import { describe, expect, it } from 'vitest'
import { notMovingOf } from '../notMoving'
import type { PlanItem } from '../planView'

// LANE-FACE3-NOW, task m_01M93MS1SF, 2026-12-05: the round-3 draft groups what is not moving by what holds it, with
// where to start. From 10-cockpit that day: two task letters read and quiet past 10 h on retired threads; items with
// no commit and nobody on them; items with no Work key nothing can measure; items waiting on a running release, which
// are waiting, not stuck.
const it_ = (id: string, over: Partial<PlanItem>): PlanItem => ({
  id, title: id, work: [`LANE-${id}`], deliveredBy: [], state: 'in progress', stateWhy: null, progress: null, where: null, blocked: null, blockedSub: null,
  red: false, due: null, overdue: false, changed: null, changedTitle: null, measure: 'commits', stage: null, activity: null, flow: null, unverified: [], ...over,
}) as PlanItem
const task = (id: string, to: string, quiet: number) => ({ task_id: id, from: 'thread:me', to: `thread:${to}`, summary: id, spec: { task: id }, at: '2026-12-05T06:00:00Z', state: 'claimed', need_by: null, overdue: false, stall: { stalled: true, quiet_minutes: quiet } })

describe('notMovingOf', () => {
  it('groups by what holds them, each with where to start, and keeps the moving waits apart', () => {
    const items = [
      it_('I12', { flow: { kind: 'idle', what: 'no sign', ago: '9h', title: '' } }),
      it_('I17', { work: [], measure: 'self' }),
      it_('I5', { flow: { kind: 'waiting', what: 'waits on 11-station/I12', ago: '2h', title: '' }, blocked: '11-station/I12 roster read' }),
      it_('I21', { flow: { kind: 'waiting', what: 'commits wait on a release', ago: '5m', title: '' } }),
      it_('I22', { flow: { kind: 'doing', what: 'commit', ago: '1m', title: '' } }),
    ]
    const n = notMovingOf(items, [task('m_a', 'old', 712), task('m_b', 'old', 640)], 'me', '10-cockpit')
    expect(n.groups.map(g => [g.key, g.rows.map(r => r.id), g.root.who])).toEqual([
      ['stalled:old', ['m_a', 'm_b'], 'old'],
      ['line:11-station', ['I5'], 'roster:11-station'],
      ['nobody', ['I12'], 'thread:me'],
      ['blind', ['I17'], 'thread:me'],
    ])
    expect(n.groups[2].about).toEqual(['10-cockpit/I12'])
    expect(n.waitingNotStuck.map(r => r.id)).toEqual(['I21'])
  })
  // Its control: everything doing gives no group.
  it('nothing is grouped when everything moves', () => {
    expect(notMovingOf([it_('I1', { flow: { kind: 'doing', what: 'x', ago: '1m', title: '' } })], [], 'me', 'l').groups).toEqual([])
  })
})
