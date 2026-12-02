import { describe, expect, it } from 'vitest'
import prod from '@/api/__fixtures__/plan-view-pv2-prod-r4.json'
import { parsePlanSnapshot, type PlanSnapshot } from '@/api/planSnapshot'
import { moduleRows, type ModuleRow } from '../planModuleModel'
import { stepRows } from '../stepStateModel'
import { workTabHref, workViewOf } from '../workViewModel'
import {
  planCountdown, dependencyWaits, dependencyWords, mainlineLabels, mainlineSentence, moduleClass, othersSentence, roundHeader, summaryLamp,
} from '../workSummaryModel'

/*
 * R5:5.5-2: Work's one sentence and its counts are computed from plan-view and GET /plan, never written by hand (the
 * (ISSUE-1) Work had no answer to "where are we, what do I do"). Claims and sources: the R5:5.5-2 hand-in report.
 */

/** The PROD R4 answer (2026-10-27), with step states set as a test needs them. */
function prodView(states: Record<string, PlanSnapshot['nodes'][number]['state']> = {}): PlanSnapshot {
  const raw = structuredClone(prod) as typeof prod & { nodes: { plan_node_id: string; state: string | null }[] }
  for (const n of raw.nodes) if (n.plan_node_id in states) n.state = states[n.plan_node_id]
  return parsePlanSnapshot(raw, 'R4')
}
const row = (o: Partial<ModuleRow>): ModuleRow => ({ id: 'R:x', label: 'x', lane: 'Support', title: '', current: false, href: '', cells: [],
  total: 3, done: 0, active: 0, running: 0, queued: 0, held: 0, idle: 0, yours: 0, nowUnknown: 0, stopped: 0, unknown: 0, dropped: 0, toGo: 3, waits: [], ...o })

describe('the summary sentence', () => {
  it('says where the mainline stands and counts the other items by their own state, each counted directly', () => {
    const view = prodView({ 'R4:4.1-1': 'done', 'R4:4.1-2': 'done', 'R4:4.1-3': 'active', 'R4:4.5-1': 'active' })
    // Read at the snapshot's time: both active steps have no task, so nothing runs on either (R5:5.5-10).
    const rows = stepRows(view, { failed: null, now: Date.parse(view.as_of) })
    expect(mainlineSentence(view, rows)).toEqual({ text: 'The mainline stands at 4.1 · runtime steps 2 of 6 done, 1 idle.', unknown: false })
    // In the runtime's own terms: "no step started" is the controller's record, not a claim that no work was done.
    expect(othersSentence(rows, view.mainline.current?.plan_node_id ?? null)).toBe('By runtime step state, of the 9 other items, 1 has an active step with nothing running now and 8 have no step started.')
    // A read over 60 s old, or rows not judged at all, say the active step's work now is Unknown: never idle.
    const old = stepRows(view, { failed: null, now: Date.parse(view.as_of) + 61_000 })
    expect(mainlineSentence(view, old).text).toBe('The mainline stands at 4.1 · runtime steps 2 of 6 done, 1 active, Unknown now.')
    expect(othersSentence(old, view.mainline.current?.plan_node_id ?? null)).toBe('By runtime step state, of the 9 other items, 1 has an active step whose work now is Unknown and 8 have no step started.')
    expect(mainlineSentence(view, moduleRows(view)).text).toBe('The mainline stands at 4.1 · runtime steps 2 of 6 done, 1 active, Unknown now.')
    expect(mainlineLabels(view)).toEqual(['4.1', '4.2', '4.4', '4.10'])
    expect(roundHeader(view)).toBe('Round 4 · 10 items · plan v1')
  })

  it('names every class an item can be in, in a fixed order, and only the ones that hold any', () => {
    const rows = [
      row({ id: 'cur' }),
      row({ id: 'a', active: 2, running: 1, idle: 1, done: 1, toGo: 2 }), row({ id: 'b', active: 1, queued: 1, stopped: 1, toGo: 3 }),
      row({ id: 'c' }), row({ id: 'd' }),
      row({ id: 'e', done: 3, toGo: 0 }),
      row({ id: 'f', done: 1, toGo: 2 }),
      row({ id: 'g', stopped: 1, toGo: 3 }),
      row({ id: 'h', unknown: 2, toGo: 3 }),
      row({ id: 'i', total: 0, toGo: 0 }),
      // Active with nothing running, the Owner's, held, and Unknown now beside an Owner step, a held and an idle one: never
      // folded into in progress, and Unknown now said before any of them.
      row({ id: 'j', active: 1, idle: 1 }), row({ id: 'k', active: 1, yours: 1 }), row({ id: 'l', active: 4, idle: 1, held: 1, yours: 1, nowUnknown: 1 }),
      row({ id: 'm', active: 2, held: 1, yours: 1 }),
    ]
    expect(rows.slice(1).map(moduleClass)).toEqual(['in-progress', 'in-progress', 'not-started', 'not-started', 'all-done', 'partly', 'stopped', 'unknown', 'no-steps',
      'idle', 'yours', 'active-unknown', 'held'])
    expect(othersSentence(rows, 'cur')).toBe('By runtime step state, of the 13 other items, 2 have steps in progress, 1 has an active step held, '
      + '1 has an Owner step active, 1 has an active step with nothing running now, 1 has an active step whose work now is Unknown, 2 have no step started, 1 has every step done, '
      + '1 has steps done and none active, 1 has a stopped step, 1 has a step with no state and 1 has no steps.')
    expect(othersSentence([row({ id: 'cur' })], 'cur')).toBe('')
  })

  it('says every mainline item is done or verified when the plan view has no current one, by its basis', () => {
    const view = prodView()
    const done = { ...view, mainline: { ...view.mainline, current: null } }
    expect(mainlineSentence(done, moduleRows(done)).text).toBe('Every mainline item has every runtime step done.')
    const pv2 = { ...done, mainline: { ...done.mainline, basis: 'Versioned acceptance observations' } }
    expect(mainlineSentence(pv2, moduleRows(pv2)).text).toBe('Every mainline item is verified accepted.')
    expect(othersSentence(moduleRows(done), null)).toBe('By runtime step state, of the 10 items, 10 have no step started.')
  })

  it('is Unknown, with why, when the plan view has no mainline', () => {
    const view = prodView()
    const none = { ...view, mainline: { ...view.mainline, path: [], current: null } }
    expect(mainlineSentence(none, moduleRows(none))).toEqual({ text: 'Mainline Unknown · the plan view has no adopted mainline.', unknown: true })
  })

  it('counts dependency waits as Blocked and Unknown, only for modules in the view document, and Unknown without one', () => {
    const view = prodView()
    expect(dependencyWaits(view, moduleRows(view))).toEqual({ state: 'ok', total: 13, blocked: 0, unverified: 13, unread: 0 })
    expect(dependencyWords(dependencyWaits(view, moduleRows(view)))).toBe('13 dependency waits')
    expect(dependencyWaits({ ...view, artifact_id: '' }, moduleRows(view))).toEqual({ state: 'unknown', reason: 'no adopted plan view' })
    expect(roundHeader({ ...view, artifact_id: '' })).toBe('Round 4 · 10 items · no adopted plan view')
    // The view document did not parse (R5:5.5-1 review): no module has node.view; the server's warning is the reason.
    const warning = 'Plan root R4: view document unavailable: unexpected end of JSON input'
    const unread = { ...view, waiting_on: [], warnings: [warning], nodes: view.nodes.map(n => ({ ...n, view: undefined })) }
    expect(dependencyWords(dependencyWaits(unread, moduleRows(unread)))).toBe(`Dependencies Unknown · ${warning}`)
    // One module not in the document: its waits are not known, so "no waits" is not said for the round.
    const one = { ...view, waiting_on: [], nodes: view.nodes.map(n => n.plan_node_id === 'R4:4.6' ? { ...n, view: undefined } : n) }
    expect(dependencyWords(dependencyWaits(one, moduleRows(one)))).toBe('No dependency waits recorded · 1 module not in the adopted plan view, Unknown')
  })
})

// 2026-12-02: plan steps no longer wait on the Owner's sign-off; audit conclusions judge them, so the lamp counts none.
describe('the summary lamp', () => {
  const view = prodView()
  const rows = moduleRows(view)
  const lamp = (o: { stale?: boolean; mainlineUnknown?: boolean; rows?: ModuleRow[] } = {}) =>
    summaryLamp({ stale: o.stale ?? false, mainlineUnknown: o.mainlineUnknown ?? false, rows: o.rows ?? rows, root: 'R4' })
  it('is yellow for a stopped step, and says which', () => {
    expect(lamp({ rows: [row({ stopped: 1 })] })).toEqual({ tone: 'attention', why: ['1 module in Round 4 with a stopped step'] })
  })
  it('is green only for what was read, and says so: in Round N', () => {
    expect(lamp()).toEqual({ tone: 'ok', why: ['in Round 4, no step stopped'] })
  })
  it('is grey, with why, while anything it would need is not known', () => {
    expect(lamp({ stale: true }).why).toEqual(["Round 4's plan view is old or could not be read"])
    expect(lamp({ mainlineUnknown: true }).tone).toBe('unknown')
  })
})

describe('the address of each view of Work', () => {
  it.each([
    ['', { kind: 'tab', tab: 'round' }],
    ['section=plan&root=R5&node=R5%3A5.1', { kind: 'tab', tab: 'round' }],
    ['round=R4', { kind: 'tab', tab: 'round' }],
    // 2026-12-02: the Sign-offs tab went; its old addresses land on the round.
    ['tab=signoffs', { kind: 'tab', tab: 'round' }],
    ['section=signoff', { kind: 'tab', tab: 'round' }],
    ['tab=live&root=R4', { kind: 'tab', tab: 'live' }],
    ['tab=changes', { kind: 'tab', tab: 'changes' }],
    ['tab=nonsense', { kind: 'tab', tab: 'round' }],
    // The goal cards went with the dispatch lane (2026-11-13): an old goal address lands on the round.
    ['section=goals', { kind: 'tab', tab: 'round' }],
    ['goal=M-12&task=t_1', { kind: 'tab', tab: 'round' }],
    ['section=activity', { kind: 'section', section: 'activity' }],
    ['section=commit-lineage', { kind: 'section', section: 'commit-lineage' }],
    ['section=ci', { kind: 'section', section: 'ci' }],
  ])('%s opens %j', (query, view) => {
    expect(workViewOf(query)).toEqual(view)
  })
  it('keeps a round the address names in each tab, and drops a module or step', () => {
    expect(workTabHref('live', 'R5', false)).toBe('#work?tab=live')
    expect(workTabHref('live', 'R4', true)).toBe('#work?tab=live&root=R4')
    expect(workTabHref('round', 'R4', true)).toBe('#work?root=R4')
    expect(workTabHref('round', 'R5', false)).toBe('#work')
  })
})

describe('plan runtime countdown', () => {
  it('counts all rows directly and handles an empty plan', () => {
    expect(planCountdown([])).toEqual({ done: 0, left: 0 })
    expect(planCountdown([row({ total: 6, done: 2 }), row({ total: 1, done: 1 })])).toEqual({ done: 3, left: 4 })
  })
  it('excludes dropped steps in the same way as the rows', () => {
    const view = prodView({ 'R4:4.1-1': 'done', 'R4:4.1-2': 'dropped' })
    expect(planCountdown(moduleRows(view))).toEqual({ done: 1, left: 53 })
  })
})
