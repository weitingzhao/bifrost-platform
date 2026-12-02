import '@testing-library/jest-dom/vitest'
import { describe, expect, it } from 'vitest'
import prod from '@/api/__fixtures__/agentrt-plan-r2.prod.json'
import { plainTitle, signoffNotStarted, signoffWaits } from '@/api/agentRuntimePlan'

// (ISSUE-3) The page was not usable: he could not find the steps to sign
// (2.4-1, 2.4-2, 2.3-4, 2.5-1, 2.5-2, 2.5-3): no step number shown, three steps titled alike, "**" in titles, a
// ledger line a screen long. The fixture is PROD's GET /plan?root=R2 as the platform answered it on 2026-10-21
// (read through the platform MCP's get_plan): ten steps have an owner_signoff, none signed. Seven are active and wait;
// three (2.5-2, 2.5-3, 2.5-4) are planned, their work not started, so they are under Not started and not counted (TD-425,
// ISSUE-3: work not finished was pushed into his For you).

type Node = { plan_node_id: string; parent_plan_node_id: string | null; node_kind: string; label: string; title: string; state: string | null
  done_rule_json?: unknown; signoffs?: unknown[] }
const nodes = prod.plan.nodes as unknown as Node[]
const WAITING = ['2.2-28', '2.3-2', '2.3-3', '2.3-4', '2.4-1', '2.4-2', '2.5-1']
const NOT_STARTED = ['2.5-2', '2.5-3', '2.5-4']
const OWNERS = ['2.4-1', '2.4-2', '2.3-4', '2.5-1', '2.5-2', '2.5-3']

describe('the steps waiting on the Owner\'s sign-off, on PROD\'s plan', () => {
  it('lists every started step whose rule waits on an unsigned owner_signoff, by number, with a plain title', () => {
    const waits = signoffWaits(prod.plan)
    const notStarted = signoffNotStarted(prod.plan)
    expect(waits.map(w => w.label)).toEqual(WAITING)
    expect(waits.every(w => w.state === 'active')).toBe(true)
    // The planned ones are kept apart, never in the waits (TD-425).
    expect(notStarted.map(w => w.label)).toEqual(NOT_STARTED)
    expect(notStarted.every(w => w.state === 'planned')).toBe(true)
    const both = [...waits, ...notStarted]
    for (const label of OWNERS) expect(both.map(w => w.label)).toContain(label)
    for (const w of both) expect(w.title).not.toMatch(/\*\*|`/)
    expect(waits.find(w => w.label === '2.4-1')?.refs).toEqual(['chief-exam-pass'])
    // Three steps titled alike are told apart by their numbers.
    expect(both.filter(w => w.title === '（补强）独立复核').map(w => w.label)).toEqual(['2.3-4', '2.4-2', '2.5-2'])
  })

  it('orders them by number whatever order the plan gives, 2.9 before 2.10 and 2.2 before 2.2b', () => {
    expect(signoffWaits({ ...prod.plan, nodes: [...prod.plan.nodes].reverse() }).map(w => w.label)).toEqual(WAITING)
    expect(signoffNotStarted({ ...prod.plan, nodes: [...prod.plan.nodes].reverse() }).map(w => w.label)).toEqual(NOT_STARTED)
    const step = (state: string) => (label: string) => ({ plan_node_id: `R2:${label}`, node_kind: 'step', label, title: label, state, done_rule_json: { owner_signoff: label } })
    const labels = ['2.10-1', '2.2b-1', '2.9-1', '2.2-6', '2.2-10']
    const ordered = ['2.2-6', '2.2-10', '2.2b-1', '2.9-1', '2.10-1']
    expect(signoffWaits({ root: 'R2', nodes: labels.map(step('active')) }).map(w => w.label)).toEqual(ordered)
    expect(signoffNotStarted({ root: 'R2', nodes: labels.map(step('planned')) }).map(w => w.label)).toEqual(ordered)
  })

  it('takes markdown out of a title and keeps one line', () => {
    const raw = nodes.find(n => n.label === '2.3-2')!.title
    expect(raw).toMatch(/^\*\*/)
    expect(plainTitle(raw)).toMatch(/^（你 10-17 10:2x 定：A，做「Gitea 做主」）新仓库接入 Agent 不再手工/)
    expect(plainTitle('a `b` **c**\nsecond line')).toBe('a b c')
  })

})

// TD-425 (ISSUE-3): the coordinator set sign-off rules ahead of the work on 3.2-2…3.2-6, and For you said
// five steps waited for his sign-off though nobody had started them. A planned step is not counted, anywhere.
describe('a step whose work has not started is not waiting for the Owner\'s sign-off (TD-425)', () => {
  it('moves a step up to the waits once its work starts', () => {
    const started = { ...prod.plan, nodes: prod.plan.nodes.map(n => (n.label === '2.5-2' ? { ...n, state: 'active' } : n)) }
    expect(signoffWaits(started).map(w => w.label)).toEqual([...WAITING, '2.5-2'])
    expect(signoffNotStarted(started).map(w => w.label)).toEqual(['2.5-3', '2.5-4'])
  })
})
