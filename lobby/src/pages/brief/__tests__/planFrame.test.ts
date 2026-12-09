import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PlanDrawing } from '../PlanDrawing'
import { type LedgerEntry, type LedgerLine, linePlanBlock } from '../lineBlocks'

// Task m_01M93SWBZF and letter m_01M93SZAE4, 2026-12-05 PROD 13:10–13:20 CT: on 10-cockpit's plan page the rounds sat
// above the goals, the goal options changed with the pick (All / G1 / G2, then All / G2), All showed G1's words as the
// goal, the goals had ids only, the round's sentence stood beside the goal's as a second "goal", and R1 had lists R2
// did not. The frame is four layers in a fixed order whatever is picked: goal (the same options every time), its rounds
// inside it, one line saying what is counted, the round's two lists.
const L = '10-cockpit'
const R1 = `${L}/R1`, R2 = `${L}/R2`
const at = Date.parse('2026-12-05T19:00:00Z')
const item = (id: string, parent: string, over: Partial<LedgerEntry> = {}): LedgerEntry =>
  ({ id: `${L}/${id}`, kind: 'item', title: `item ${id}`, parent: `${L}/${parent}`, since: '2026-12-05T05:00:00Z', work: [`LANE-${id}`], status: 'pending', ...over })
const stay = (round: string, outcome: string, to?: string) => ({ round, joined_at: '2026-12-05T01:00:00Z', outcome, ...(to ? { to } : {}) })
const ledger = {
  id: L,
  goals: [{ id: `${L}/G1`, kind: 'goal', title: 'Ops 上的画面真实、好看：看得出系统顺不顺' }, { id: `${L}/G2`, kind: 'goal', title: '计划这一圈落地：问任何一条线计划做了多少' }],
  items: [item('I1', 'G1'), item('I12', 'G2', { round: R2, rounds: [stay(R1, 'carried', R2), stay(R2, 'in_round')] })],
  done: { all: [], recent: [item('I8', 'G2', { status: 'ok', rounds: [stay(R1, 'done')] })], count: 1 },
  rounds: [
    { id: R1, title: 'round one aim', state: 'past', parent: `${L}/G2`, goals: [`${L}/G2`], started: '2026-12-05T00:58:00Z', ended: '2026-12-05T09:28:00Z', items: [`${L}/I8`, `${L}/I12`], outcomes: { done: 1, carried: 1 }, carried_to: { [R2]: 1 } },
    { id: R2, title: 'round two aim', state: 'current', parent: `${L}/G2`, goals: [`${L}/G2`], started: '2026-12-05T09:28:00Z', items: [`${L}/I12`], outcomes: { in_round: 1 } },
  ],
  candidates: [],
  current_round: { id: R2 },
} as unknown as LedgerLine
const page = (goal: string | null, round: string | null, data: LedgerLine = ledger) => {
  const b = linePlanBlock(L, { ok: true, data }, at, false, undefined, null, {}, goal, {}, undefined, null, round)
  if (b.plan?.kind !== 'line') throw new Error('no line plan')
  return renderToStaticMarkup(createElement(PlanDrawing, { plan: b.plan }))
}
const options = (html: string) => [...html.matchAll(/<nav class="plan-goals plan-frame-goals"[^>]*>([\s\S]*?)<\/nav>/g)].map(m => m[1].replace(/ aria-current="page"/g, ''))
const order = (html: string) => ['plan-frame-goal', 'plan-frame-rounds', 'plan-frame-scope'].map(c => html.indexOf(`class="${c}`))

describe('the plan page frame', () => {
  const steps = [[null, null], ['G1', null], ['G2', null], ['G2', 'R1'], ['G2', 'R2'], [null, null]] as const
  it('keeps the goal options and the four layers the same through Whole line, G1, G2, R1, R2, Whole line', () => {
    const pages = steps.map(([g, r]) => page(g, r))
    const first = options(pages[0])
    expect(first).toHaveLength(1)
    for (const html of pages) {
      expect(options(html)).toEqual(first)
      const o = order(html)
      expect(o.every(i => i > 0)).toBe(true)
      expect([...o].sort((a, b) => a - b)).toEqual(o)
    }
    expect(first[0]).toContain('Whole line')
    expect(first[0]).toContain('计划这一圈落地')
  })
  it('shows no goal\'s words on Whole line, and the rounds only inside their goal', () => {
    const whole = page(null, null)
    expect(whole).not.toContain('plan-goal-text')
    // The goal rows under Whole line name each goal by its short name too, not its whole words.
    expect(whole).toContain('计划这一圈落地')
    expect(whole.replace(/ title="[^"]*"/g, '')).not.toContain('问任何一条线计划做了多少')
    // Rounds are the line's sprints, apart from goals (Owner 12-06): Whole line shows its rounds, no goal to pick first.
    expect(whole).not.toContain('pick a goal to see its rounds')
    expect(whole).toContain('Showing Whole line')
    expect(page('G1', null)).toContain('G1 is not run in rounds')
    // The ledger's implicit round for a goal no round serves (6f17fab4) draws the same card as a written one.
    const r0 = { id: `${L}/G1/R0`, title: 'g1', state: 'current', parent: `${L}/G1`, implicit: true, items: [`${L}/I1`], outcomes: {}, rollup: {} }
    expect(page('G1', null, { ...ledger, rounds: [...ledger.rounds!, r0] } as unknown as LedgerLine)).toContain('One round · whole goal')
    const g2 = page('G2', null)
    expect(g2).toContain('计划这一圈落地：问任何一条线计划做了多少')
    expect(g2).toContain('This round aims at')
    expect(g2).toContain('Showing G2 › R2')
  })
  it('draws the same two lists for a past round and the round going on', () => {
    const lists = (html: string) => [...html.matchAll(/<h4 class="plan-sub">(Finished in this round|Open in this round)/g)].map(m => m[1])
    expect(lists(page('G2', 'R1'))).toEqual(['Finished in this round', 'Open in this round'])
    expect(lists(page('G2', 'R2'))).toEqual(['Finished in this round', 'Open in this round'])
  })
  // Its control: a line with no rounds has the same frame, with the rounds layer saying so.
  it('gives a line with no rounds the same frame', () => {
    const html = page(null, null, { ...ledger, rounds: undefined } as LedgerLine)
    expect(order(html).every(i => i > 0)).toBe(true)
    expect(html).toContain('this line is not run in rounds')
  })
  // 2026-12-05, task m_01M941F88F: at 390 px Now sat about 1,800 px down, under the round's two whole lists; a phone
  // shows each list's first three with "n more", as the item groups do (the CSS hides the rest below 768 px).
  it('gives a round list longer than three a "n more" button', () => {
    const many = ['I30', 'I31', 'I32', 'I33', 'I34'].map(id => item(id, 'G2', { round: R2, rounds: [stay(R2, 'in_round')] }))
    const r2 = { ...ledger.rounds![1], items: many.map(m => m.id), outcomes: { in_round: 5 } }
    const html = page('G2', 'R2', { ...ledger, items: [...ledger.items, ...many], rounds: [ledger.rounds![0], r2] } as unknown as LedgerLine)
    expect(html).toContain('class="plan-round-items plan-round-list"')
    expect(html).toMatch(/plan-more-rows">\d+ more</)
  })
})
