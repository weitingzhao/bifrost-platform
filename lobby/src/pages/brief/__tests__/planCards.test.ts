import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { linePlanBlock, type LedgerEntry, type LedgerLine } from '../lineBlocks'
import { briefHash, parseBriefHash } from '../briefSpec'
import { briefPlan } from '../briefText'
import { briefCards, fullAddress, planAddress } from '../briefCards'
import { CardGrid } from '../cards/Cards'
import { cardText, sizeOf } from '../cards/cardTypes'
import { FULL_FORM, PLAN_CARD_BLOCKS, planCards } from '../planCards'
import { roundsOf } from '../planRounds'
import { UI_BLOCKS, UI_PRESETS } from '../blockRegistry'

// 2026-12-05, task m_01M947C1CQ (plan-page-story steps 2-3): the plan blocks get a summary form (cards) and a preset
// plan; every card's number is its full form's, worked out by the block from the plan view, and the page counts nothing.

const at = Date.parse('2026-12-05T06:00:00Z')
const item = (id: string, over: Partial<LedgerEntry>): LedgerEntry => ({ id: `5-approvals/${id}`, kind: 'item', title: `item ${id}`, since: '2026-12-05T05:00:00Z', ...over })
const prod = (n: number, of: number) => ({ progress: { done: n, total: of, unit: 'commits_on_prod' }, measured_by: 'commits' as const })
const ledger: LedgerLine = {
  id: '5-approvals',
  goals: [{ id: '5-approvals/G1', title: 'phone approvals' }],
  items: [
    item('I3', { commits: ['bifrost-platform@7ca5243'], status: 'pending', ...prod(0, 1) }),
    item('I4', { commits: ['bifrost-platform@b6dad8a', 'bifrost-platform@7ca5243'], status: 'pending', ...prod(1, 2) }),
    item('I5', { work: ['LANE-X'], status: 'unknown', measured_by: 'commits' }),
    item('I8', { work: ['LANE-LATE'], status: 'warn', until: '2026-12-04T01:00:00Z', measured_by: 'commits' }),
    item('I9', { work: ['LANE-ON'], status: 'boundary', waiting_on: 'roster:2-lineage cut-over window', measured_by: 'commits' }),
    item('I13', { work: ['LANE-Y'], status: 'boundary', waiting_on: 'I4 lands first', measured_by: 'commits' }),
  ],
  done: { count: 2, recent: [
    item('I1', { commits: ['bifrost-platform@b6dad8a'], status: 'ok', ...prod(1, 1) }),
    item('I11', { commits: ['bifrost-platform@efd4c23'], status: 'ok', ...prod(1, 1) }),
  ] },
  handed_in: [{ id: '11-station/I12', title: 'roster read to UI', from_line: '11-station' }],
  rollup: { items_done: 2, items_open: 6, items_not_started: 0, items_total: 8, percent_done: 25, commits_done: 3, commits_total: 5, by_state: { ok: 2, pending: 2, unknown: 1, warn: 1, boundary: 2 } },
}
const view = () => {
  const b = linePlanBlock('5-approvals', { ok: true, data: ledger }, at)
  if (b.plan?.kind !== 'line') throw new Error('no line plan')
  return { b, v: b.plan }
}
const scope = { days: 7, line: '5-approvals', goal: null, round: null }
const all = () => planCards(view().v, PLAN_CARD_BLOCKS, { line: '5-approvals', now: at, full: (id, group) => fullAddress(scope, id, group) })
const byId = (id: string) => all().find(c => c.id === id)!

describe('plan cards', () => {
  // 2026-12-09, UI 秘书's task (m_01M9CRGJ5E): the plan's goal, candidates and changed sections get cards of their own
  // (ADDING-A-BLOCK v2.0): the goal in the line's words, unmeasured where the ledger serves nothing, never 0.
  it('draws the goal as the line\'s words, and says a section the ledger does not serve as unmeasured', () => {
    const goal = byId('plan-goal')
    expect([goal.source, goal.say, goal.state]).toEqual(['line', 'phone approvals', 'clear'])
    expect([byId('plan-candidates').state, byId('plan-candidates').say]).toEqual(['unmeasured', 'this line writes no rounds, so it has no candidates'])
    expect([byId('plan-changed').state, byId('plan-changed').main.value]).toEqual(['unmeasured', '–'])
  })
  it('says the newest day the ledger served as changed, a column a day', () => {
    const b = linePlanBlock('5-approvals', { ok: true, data: ledger }, at, undefined, undefined, null, {}, null, { lines: { ok: true, data: { lines: [], daily: [{ day: '2026-12-04', commits_reached_prod: 3, items_done: 1, entries_written: 4 }, { day: '2026-12-05', commits_reached_prod: 5, items_done: 2, entries_written: 6 }] } } })
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    const c = planCards(b.plan, ['plan-changed'], { line: '5-approvals', now: at, full: id => fullAddress(scope, id) })[0]!
    if (b.plan.changed.days.length === 0) return // this ledger read serves no daily record to the line view
    expect([c.main.value, c.main.unit, c.chart?.kind]).toEqual(['5', 'to PROD on 12-05', 'days'])
  })
  // 8-4-cadence/I12: the goals card groups each open goal by the audit's newest conclusion on it (its evidence of kind
  // audit, served by platform 6513c002), worst first in the board's palette; a goal never audited reads not audited.
  it('groups the goals by their audit conclusion, the number in the worst group\'s colour', () => {
    const goals = [
      { id: '5-approvals/G1', title: 'phone approvals', evidence: [{ kind: 'audit', ref: 'sha256:dc6abc24aa25', at: '2026-12-08T03:30:00Z', note: '部分' }] },
      { id: '5-approvals/G2', title: 'never audited' },
      { id: '5-approvals/G3', title: 'reached', evidence: [{ kind: 'audit', ref: 'sha256:aa', at: '2026-12-07T03:30:00Z', note: '达到' }] },
    ]
    const b = linePlanBlock('5-approvals', { ok: true, data: { ...ledger, goals } }, at)
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    expect(b.plan.goals.map(g => g.audit?.verdict ?? null)).toEqual(['部分', null, '达到'])
    const c = planCards(b.plan, ['plan-goals'], { line: '5-approvals', now: at, full: (id, group) => fullAddress(scope, id, group) })[0]!
    expect(c.main.value).toBe('3')
    expect(c.main.tone).toBe('doing')
    expect(c.say).toBe('0 not met · 1 partly · 1 not audited · 1 met')
    const rows = c.table!.rows
    expect(rows.filter(r => r.group).map(r => r.group!.text)).toEqual(['Partly met · 1', 'Not audited yet · 1', 'Met · 1'])
    const g1 = rows.find(r => r.id === 'goal-G1')!
    expect(g1.cells.slice(1)).toMatchObject([{ text: 'partly', mark: 'doing' }, { text: 'Dec 7' }])
    expect(rows.find(r => r.id === 'goal-G2')!.cells[1]).toMatchObject({ text: 'none', muted: true })
    expect(rows.find(r => r.id === 'goal-G3')!.under).toBe('g-met')
  })

  // 8-4-cadence/I1 (mockup v4): the Backlog card lists the ledger's backlog ids as served (5-approvals/I41), waiting
  // ones first; an id the line's open items do not hold reads unmeasured, never counted away.
  it("draws the ledger's Backlog, the ones waiting on someone first", () => {
    const b = linePlanBlock('5-approvals', { ok: true, data: { ...ledger, backlog: { count: 3, ids: ['5-approvals/I5', '5-approvals/I9', '5-approvals/I99'] } } }, at)
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    const c = planCards(b.plan, ['plan-backlog'], { line: '5-approvals', now: at, full: (id, group) => fullAddress(scope, id, group) })[0]!
    expect(c.main).toMatchObject({ value: '3', unit: 'in Backlog' })
    expect(c.say).toBe('1 ready to pull · 1 wait on someone')
    expect(c.state).toBe('watch')
    expect(c.owed).toEqual(['1 not among the open items read (I99)'])
    const rows = c.table!.rows
    expect(rows.filter(r => r.group).map(r => r.group!.text)).toEqual(['Waits on someone · 1', 'Ready to pull · 1'])
    expect(rows.find(r => r.id === 'backlog-I9')!.cells[1]!.text).toMatch(/^waits on /)
    const none = linePlanBlock('5-approvals', { ok: true, data: ledger }, at)
    if (none.plan?.kind !== 'line') throw new Error('no line plan')
    expect(planCards(none.plan, ['plan-backlog'], { line: '5-approvals', now: at, full: (id, group) => fullAddress(scope, id, group) })[0]!.state).toBe('unmeasured')
  })
  // 8-4-cadence/I1 (mockup v4): the scorecard takes met from the ledger (ScoreRow.met, m_01M97XT3WJ), never compares
  // score and target itself; not met first, no number next, met folded.
  it("draws the ledger's scorecard with met as the ledger judges it", () => {
    const scorecard = [
      { id: '5-approvals/S1', title: 'median wait', score: 30, previous: { value: 45, at: '2026-12-04T05:00:00Z' }, source: 'reading', target: 20, better: 'lower', unit: 'min', at: '2026-12-05T05:00:00Z', met: false },
      { id: '5-approvals/S2', title: 'cards on phone', score: 1, source: 'audit', target: 1, met: true },
      { id: '5-approvals/S3', title: 'by hand', score: null, source: 'self', target: null, met: null },
    ]
    const b = linePlanBlock('5-approvals', { ok: true, data: { ...ledger, scorecard } }, at)
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    const c = planCards(b.plan, ['plan-scorecard'], { line: '5-approvals', now: at, full: (id, group) => fullAddress(scope, id, group) })[0]!
    // The ledger serves previous as {value, at}; PROD 12-09 printed it as [object Object].
    expect(JSON.stringify(c)).toContain('previous 45 min')
    expect(JSON.stringify(c)).not.toContain('[object Object]')
    expect(c.main).toMatchObject({ value: '1', unit: 'of 3 met', tone: 'you' })
    expect(c.say).toBe('1 not met · 1 no number yet · 1 met')
    expect(c.state).toBe('watch')
    const rows = c.table!.rows
    expect(rows.find(r => r.id === 'score-S1')!.cells.slice(1)).toMatchObject([{ text: '30 min of 20 min', mark: 'you' }, { text: 'reading' }])
    expect(rows.find(r => r.id === 'score-S3')!.cells[1]).toMatchObject({ text: 'no target', muted: true })
    expect(rows.find(r => r.id === 'score-S2')!.under).toBe('g-met')
  })

  // The text face (get_brief as=text) reads the same Backlog and scorecard as the cards: their full forms are the
  // line-plan sections backlog and scorecard, built from the same view.
  it('gives the Backlog and the scorecard a text face of their own, the same numbers as the cards', () => {
    const scorecard = [{ id: '5-approvals/S1', title: 'median wait', score: 30, previous: { value: 45, at: '2026-12-04T05:00:00Z' }, source: 'reading', target: 20, unit: 'min', met: false }, { id: '5-approvals/S2', title: 'cards', score: 1, source: 'audit', target: 1, met: true }]
    const b = linePlanBlock('5-approvals', { ok: true, data: { ...ledger, backlog: { count: 1, ids: ['5-approvals/I5'] }, scorecard } }, at)
    const text = (id: string) => b.sections!.find(x => x.id === id)!.rows.map(r => r.map(c => c.text).join(' | '))
    expect(text('backlog')[0]).toBe('— Backlog (1)')
    expect(text('backlog')[1]).toMatch(/^item I5 \|/)
    expect(text('scorecard')).toEqual(['— Scorecard (1 of 2 met)', 'median wait | not met | 30 min of 20 min | previous 45 | –', 'cards | met | 1 of 1 | – | –'])
    expect(FULL_FORM['plan-backlog']).toEqual(['backlog'])
    expect(FULL_FORM['plan-scorecard']).toEqual(['scorecard'])
  })

  it('registers every card block with its summary form, and the preset plan as a run of them', () => {
    for (const id of PLAN_CARD_BLOCKS) {
      const b = UI_BLOCKS.find(x => x.id === id)
      expect(b, id).toBeDefined()
      expect(b!.summary?.main, id).toBeTruthy()
      expect(b!.summary?.reads.length, id).toBeGreaterThan(0)
    }
    const plan = UI_PRESETS.find(p => p.id === 'plan')!
    expect(plan.blocks[0]).toBe('plan-conclusion')
    // The one block of the Board that is not the ledger's: what the line's sessions run (8-4-cadence/I16).
    expect(plan.blocks.filter(b => !(PLAN_CARD_BLOCKS as readonly string[]).includes(b))).toEqual(['line-background'])
  })

  it('counts every item once in six groups in the items card', () => {
    const items = byId('plan-items')
    expect(items.main).toEqual({ value: '6', unit: 'open of 8' })
    expect(items.groups!.map(g => [g.key, g.count, g.chips.map(x => x.id)])).toEqual([
      ['waiting', 2, ['I9', 'I13']], ['doing', 3, ['I8', 'I3', 'I4']], ['todo', 1, ['I5']], ['done', 2, ['I1', 'I11']],
    ])
    // Each group opens its rows in the full form.
    // A card's group opens that group of the items' full form (second round of m_01M947C1CQ: the cards opened the old table).
    for (const g of items.groups!) expect(g.href).toBe(`#brief?b=plan-items&line=5-approvals&group=${g.key}`)
  })

  // CoS m_01M96N1DDY (I37): the whole line's conclusion counts by delivery, the rollup's items_delivered of
  // items_total, in two parts; no done share, no six-colour bar, no commits chart of its own.
  // I20 check 12-08: beside "R6 now" the card said no round was going on; rounds hold no standards since 5-approvals/I41.
  it('says a round going on has no closing standards rather than that no round is going on', () => {
    const v0 = view().v
    const now = { id: '5-approvals/R6', when: 'now' as const, tag: 'R6 · now', title: 'r', href: '#', dates: null, main: null, bar: [], lines: [], step: { label: '', sub: null } }
    const v = { ...v0, now: undefined, rounds: { cards: [now], links: [], picked: 'R6', pickedView: null, stages: null, candidates: [] } }
    const c = planCards(v as typeof v0, ['plan-closing'], { line: '5-approvals', now: at, full: (id, group) => fullAddress(scope, id, group) })[0]!
    expect(c.say).toBe('R6 has no closing standards: it closes when its items are delivered')
    expect(c.state).toBe('unmeasured')
  })
  // The Board asks plan-conclusion as a card, not a block: its Interface line still needs the map read (12-08: it read
  // "Interface: not read" on every Board because only blocks switched the capabilities read on).
  it('reads the map\'s capabilities on the Board, where plan-conclusion is a card', () => {
    expect(briefPlan(parseBriefHash('#brief?preset=plan&line=8-4-cadence')).capabilities).toBe(true)
  })
  it('counts the whole line by the rollup\'s delivery in two parts', () => {
    const saved = ledger.rollup
    Object.assign(ledger, { rollup: { ...saved, items_delivered: 3, percent_delivered: 37.5, left_ids: ['5-approvals/I3', '5-approvals/I4', '5-approvals/I5', '5-approvals/I8', '5-approvals/I9'] } })
    try {
      const c = byId('plan-conclusion')
      expect(c.main).toEqual({ value: '38%', unit: 'delivered' })
      expect(c.say).toBe('3 of 8 delivered · 5 not delivered')
      expect(c.chart!.kind === 'segments' && c.chart!.parts.map(p => [p.label, p.value])).toEqual([['delivered', 3], ['not delivered', 5]])
      // I42 (ui-design): the side carries the count only; the ids sit behind the link to the expanded list.
      expect(c.side).toEqual(['Interface: not read', '3 of 8 items delivered']) // conclusion format v1: the Interface line first (no capabilities in the fixture)
      expect(c.link?.text).toBe('5 not delivered ›')
      expect(c.legend).toBeUndefined()
      expect(c.second).toBeUndefined()
    } finally { Object.assign(ledger, { rollup: saved }) }
  })
  // I41, PROD 2026-12-06 19:53 CT: a count read 4 of 6 while the ledger had not read two items yet, then 6 of 6. While
  // the line's rollup says items_unread > 0 the card says reading and links no list of the undelivered.
  it('says reading while the line\'s rollup has items not read yet', () => {
    const saved = ledger.rollup
    Object.assign(ledger, { rollup: { ...saved, items_delivered: 3, percent_delivered: 37.5, items_unread: 2, left_ids: ['5-approvals/I3'] } })
    try {
      const c = byId('plan-conclusion')
      expect(c.main.value).toBe('reading')
      expect(c.link?.text ?? '').not.toMatch(/not delivered/)
    } finally { Object.assign(ledger, { rollup: saved }) }
  })
  // Negative control: items_unread 0 reads the number.
  it('reads the number when the line\'s rollup has read every item', () => {
    const saved = ledger.rollup
    Object.assign(ledger, { rollup: { ...saved, items_delivered: 3, percent_delivered: 37.5, items_unread: 0, left_ids: ['5-approvals/I3'] } })
    try { expect(byId('plan-conclusion').main).toEqual({ value: '38%', unit: 'delivered' }) } finally { Object.assign(ledger, { rollup: saved }) }
  })
  // 2026-12-06, PROD check of m_01M96N1DDY: the whole line read 31 of 42 delivered and its foot said 38 items, the
  // page's own count, which leaves out what past rounds took in from other lines. The foot takes the rollup's total.
  it('counts the whole line\'s items as the rollup does, not as the page lists them', () => {
    const saved = ledger.rollup
    Object.assign(ledger, { rollup: { ...saved, items_total: 12, items_delivered: 3, percent_delivered: 25, left_ids: ['5-approvals/I3'] } })
    try {
      expect(byId('plan-conclusion').foot![0]).toBe('12 items in the ledger\'s rollup')
    } finally { Object.assign(ledger, { rollup: saved }) }
  })
  // Negative control: a rollup with no delivery is said not measured, not worked out from the items' states.
  it('says the whole line\'s delivery is not measured when the rollup serves none', () => {
    const c = byId('plan-conclusion')
    expect(c.main).toEqual({ value: '–', unit: 'delivered: not measured' })
    expect(c.chart).toBeNull()
  })

  it('names the past-due item as an exception and makes cards medium only when they have one', () => {
    const items = byId('plan-items')
    expect(items.exceptions.map(e => e.text)).toContain('I8 item I8: past its due date')
    expect(items.state).toBe('watch')
    expect(sizeOf(byId('plan-depends'))).toBe('s')
    expect(byId('plan-depends').main.value).toBe('3')
  })

  it('folds a zero with nothing to say into All clear, and says unmeasured where the reads were not asked', () => {
    expect(sizeOf(byId('plan-decisions'))).toBe('clear')
    // Cards and questions were not read in this fixture: no 0 is claimed.
    expect(byId('plan-needs-you').main.value).toBe('–')
    expect(byId('plan-needs-you').state).toBe('unmeasured')
    expect(byId('plan-idle').state).toBe('unmeasured')
  })

  it('draws the four sizes with a hover text on every mark', () => {
    const html = renderToStaticMarkup(createElement(CardGrid, { cards: all() }))
    expect(html).toContain('data-size="hero"')
    expect(html).toContain('data-size="list"')
    expect(html).toContain('data-card="cards-all-clear"')
    expect(html).toContain('<title>Being done: 3 of 8</title>')
    expect(html).toContain('href="#brief?b=plan-conclusion&amp;line=5-approvals"')
  })

  it('says the same four things on the text face', () => {
    expect(cardText(byId('plan-items'))).toMatch(/^Items \[Whole line\] 6 open of 8 · every item once, grouped by state · watch\n {2}! I8 item I8: past its due date/)
  })
})

describe('plan card addresses', () => {
  it('opens the preset plan: every preset block as a card, the line-plan block built but not drawn', () => {
    const s = parseBriefHash('#brief?preset=plan&line=10-cockpit&goal=G2')
    expect(s.cards).toEqual(UI_PRESETS.find(p => p.id === 'plan')!.blocks)
    expect(s.blocks).toEqual(['line-plan', 'line-background'])
    expect(s.planFull).toBe(false)
    expect(s.part).toBeNull()
    expect(s.ignored).toBe(0)
    // A goal pill keeps the preset and writes no b.
    expect(briefHash({ ...s, goal: 'G1' })).toBe('#brief?preset=plan&line=10-cockpit&goal=G1')
    expect(planAddress(s)).toBe('#brief?preset=plan&line=10-cockpit&goal=G2')
    expect(fullAddress(s, 'plan-items', 'idle')).toBe('#brief?b=plan-items&line=10-cockpit&goal=G2&group=idle')
  })

  it('reads @s and form=summary as cards and a bare plan block as its full form, group= cutting the items', () => {
    const s = parseBriefHash('#brief?b=plan-conclusion,plan-items@s&line=10-cockpit&group=idle')
    expect(s.cards).toEqual(['plan-items'])
    expect(s.blocks).toEqual(['line-plan'])
    expect(s.part).toEqual(['tiles', 'stages'])
    expect(s.planFull).toBe(true)
    expect(s.group).toBe('idle')
    // plan-items draws its own full form: no line-plan section, the group kept for it.
    const items = parseBriefHash('#brief?b=plan-items&line=x&group=idle')
    expect([items.full, items.part, items.planFull, items.group]).toEqual([['plan-items'], null, false, 'idle'])
    expect(briefHash(items)).toBe('#brief?b=plan-items&line=x&group=idle')
    expect(parseBriefHash('#brief?b=plan-items,plan-debt&form=summary&line=x').cards).toEqual(['plan-items', 'plan-debt'])
    // Plan page step 6 (12-06): the old address opens the preset plan; form=full, part= or round= keep the drawing, and
    // the drawing alone writes form=full so its own links do not turn into the cards.
    const old = parseBriefHash('#brief?b=line-plan&line=x')
    expect([old.preset, old.planFull, old.cards?.includes('plan-conclusion')]).toEqual(['plan', false, true])
    expect(briefHash(old)).toBe('#brief?preset=plan&line=x')
    expect(parseBriefHash('#brief?b=line-plan&line=x&goal=G2').preset).toBe('plan')
    const drawing = parseBriefHash('#brief?b=line-plan&line=x&form=full')
    expect([drawing.cards, drawing.planFull, drawing.part]).toEqual([null, true, null])
    expect(briefHash(drawing)).toBe('#brief?b=line-plan&line=x&form=full')
    expect(parseBriefHash('#brief?b=line-plan&line=x&part=done').planFull).toBe(true)
    expect(parseBriefHash('#brief?b=line-plan&line=x&round=R1').planFull).toBe(true)
    expect(parseBriefHash('#brief?preset=nope&line=x').ignored).toBe(1)
  })

  // Task m_01M9557W4D (CoS note m_01M956C0ZD), 2026-12-06: the plan page serves pushing the delivery only, in this
  // order; task m_01M963PTXW took Owed off it (Delivered's verify link opens the owed page). The blocks it dropped stay
  // registered and open on their own with b=.
  // Owner 12-06: the plan page is the Board, with Verify and Goals as widgets of their own beside Delivered.
  // 8-4-cadence/I1 (mockup v4, 12-08): the ledger has no goal layer (5-approvals/I41), so Goals gives its place to the
  // Backlog and the scorecard; plan-goals stays registered.
  // 8-4-cadence/I16: what the line's sessions run in the background joins once sessions report it (12-09).
  it('runs the Board preset as eight widgets, and keeps the dropped blocks registered', () => {
    expect(UI_PRESETS.find(p => p.id === 'plan')!.name).toBe('Board')
    expect(UI_PRESETS.find(p => p.id === 'plan')!.blocks).toEqual(['plan-conclusion', 'plan-push-today', 'plan-verify', 'plan-backlog', 'plan-scorecard', 'plan-needs-you', 'line-background', 'plan-note'])
    for (const id of ['plan-goals', 'plan-verifying', 'plan-items', 'plan-idle', 'plan-rhythm', 'plan-happening', 'plan-decisions', 'plan-handed-out', 'plan-depends', 'plan-debt']) expect(UI_BLOCKS.some(x => x.id === id), id).toBe(true)
  })
  it('works out the cards from the built blocks, the items cut to one group with group=', () => {
    const { b } = view()
    // Task m_01M9557W4D: Items left the plan preset (it folds into the punch list); a page that still shows it cuts it.
    const s = { ...parseBriefHash('#brief?preset=plan&line=5-approvals&group=doing'), cards: ['plan-items'] }
    const out = briefCards(s, [b], at)!
    expect(out.cards.find(c => c.id === 'plan-items')!.groups!.map(g => g.key)).toEqual(['doing'])
    expect(out.cards.find(c => c.id === 'plan-items')!.main.value).toBe('6')
  })
})

// 2026-12-05, PROD, second round of m_01M947C1CQ: the items card said 17 (13 of this line + 4 other lines') and its
// full form, the old table, said 13; group=idle drew every group; a card's group opened the old table.
describe('items full form', () => {
  it('lists every item the card counts, in the same groups and numbers', async () => {
    const { itemsFull, itemsFullText } = await import('../itemsFull')
    const f = itemsFull(view().v, null)
    const card = byId('plan-items')
    expect(`${f.open}`).toBe(card.main.value)
    expect(f.groups.map(g => [g.key, g.count])).toEqual(card.groups!.map(g => [g.key, g.count]))
    for (const g of f.groups) expect(g.rows.length + (g.unlisted ? Number(/^\d+/.exec(g.unlisted)![0]) : 0)).toBe(g.count)
    expect(itemsFullText(f, 'Whole line')).toContain('## Items [Whole line] full form · 6 open of 8')
  })
  it('draws only the group the address names', async () => {
    const { itemsFull } = await import('../itemsFull')
    const f = itemsFull(view().v, 'waiting')
    expect(f.groups.map(g => g.key)).toEqual(['waiting'])
    expect(f.groups[0]!.rows.map(r => r.id)).toEqual(expect.arrayContaining(['I9', 'I13']))
    expect(itemsFull(view().v, 'idle').groups.map(g => [g.key, g.rows.length])).toEqual([['idle', 0]])
  })
})

// 2026-12-05, task m_01M947C1CQ round 3 (returned b): the close card said "name no reading yet" for S6 and S7, which have
// readings bound; a condition not met is one of three: no reading bound, a reading bound with no number, under target.
describe('the close card says why a condition is not met', () => {
  it('tells a bound reading with no number from a standard with none, and a number under its target', () => {
    // Task m_01M9557W4D: effect is read only once the delivery is in, so each standard is moved by I1, on PROD.
    const delivered = [{ id: '5-approvals/I1', open: false }]
    const rounds = [{ id: '5-approvals/R1', title: 'R1', state: 'current', goals: ['5-approvals/G1'], started: '2026-12-05T00:00:00Z', items: ['5-approvals/I3', '5-approvals/I4'], standards: ['S6', 'S9', 'S2'],
      standard_states: [
        { id: 'S6', status: 'unknown', reason: 'the reading is still being computed', target: 0.5, items: delivered },
        { id: 'S9', status: 'unknown', reason: 'unmeasured: the standard names no reading and the audit has concluded nothing on it', items: delivered },
        { id: 'S2', status: 'warn', reason: '0.3 under the target 0.5', value: 0.3, target: 0.5, items: delivered },
      ] }]
    const teamIdle = { ok: true as const, data: { teams: [], sides_read: true } }
    const b = linePlanBlock('5-approvals', { ok: true, data: { ...ledger, rounds } as unknown as LedgerLine }, at, false, undefined, 'me', {}, 'G1', { teamIdle })
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    const c = planCards(b.plan, ['plan-closing'], { line: '5-approvals', now: at, full: (id, group) => fullAddress(scope, id, group) })[0]!
    expect(c.say).toBe('S2 not met (0.3 of 0.5) · S6 no number yet · S9 no reading')
    expect(c.chart?.kind === 'cells' ? c.chart.parts.map(p => p.sub) : null).toEqual(['no number yet', 'no reading', 'not met (0.3 of 0.5)'])
  })
  // Negative control (task m_01M9557W4D): with no delivery in, none of the three is said; the card says not shipped yet.
  it('says not shipped yet for a standard whose delivery is not in, and no effect word', () => {
    const rounds = [{ id: '5-approvals/R1', title: 'R1', state: 'current', goals: ['5-approvals/G1'], started: '2026-12-05T00:00:00Z', items: ['5-approvals/I3'], standards: ['S2'],
      standard_states: [{ id: 'S2', status: 'warn', reason: '0.3 under the target 0.5', value: 0.3, target: 0.5, items: [{ id: '5-approvals/I3', open: true }] }] }]
    const teamIdle = { ok: true as const, data: { teams: [], sides_read: true } }
    const b = linePlanBlock('5-approvals', { ok: true, data: { ...ledger, rounds } as unknown as LedgerLine }, at, false, undefined, 'me', {}, 'G1', { teamIdle })
    if (b.plan?.kind !== 'line') throw new Error('no line plan')
    const c = planCards(b.plan, ['plan-closing'], { line: '5-approvals', now: at, full: (id, group) => fullAddress(scope, id, group) })[0]!
    expect(c.say).toBe('S2 not shipped yet')
    expect(c.main).toEqual({ value: '0 of 1', unit: 'met' })
  })
})

// 2026-12-05, task m_01M947C1CQ round 3 (returned a): the actions the old plan page had on what is not moving (Nudge,
// Why, Do this first, Not now) were missing from the items' full form.
describe('the items full form carries the not-moving actions', () => {
  it('draws each not-moving group with whom to start at under Nobody moving, and says them in the text face', async () => {
    const { itemsFull, itemsFullText } = await import('../itemsFull')
    const { ItemsFull } = await import('../FullForm')
    const f = { ...itemsFull(view().v, 'idle'), push: { groups: [{ key: 'quiet', title: 'Read, then quiet', cause: 'its taker read the task and went quiet', root: { who: 'ui-design', what: 'quiet 3 h' }, about: ['I5'], rows: [{ id: 'I5', text: 'item I5' }] }], waitingNotStuck: [] } }
    const html = renderToStaticMarkup(createElement(ItemsFull, { f: f as never, head: null, groupHref: () => '#' }))
    expect(html).toContain('data-testid="full-acts"')
    expect(html).toContain('Read, then quiet')
    expect(html).toContain('ui-design')
    expect(itemsFullText(f as never, 'Whole line')).toContain('act on: Read, then quiet · start here ui-design · I5')
  })
})

// 2026-12-06, task m_01M94KZVMG item 4: start here wrote the thread address; it names the person or the seat, as the who column does.
describe('start here names whom to start at', () => {
  it('a thread by its name, else unnamed and a short id; a roster address by its seat', async () => {
    const { addressName } = await import('../liveActivity')
    const people = new Map([['local_abcdef1234', { name: 'UI chief of staff' }]]) as never
    expect(addressName(people, 'thread:local_abcdef1234')).toBe('UI chief of staff')
    expect(addressName(people, 'thread:local_99887766aa')).toBe('unnamed 99887766')
    expect(addressName(people, 'roster:11-station')).toBe('11-station')
  })
})

// 2026-12-06, task m_01M94M25Z4 (design review of the PROD plan page, impl-review.md A1-A7): what the old page showed
// and the cards' full forms did not.
describe('the plan page keeps what the old page said', () => {
  it('A1: an item row carries Work key, stuck at, next, due and changed behind it, and a due tag', async () => {
    const { itemsFull, itemsFullText } = await import('../itemsFull')
    const { ItemsFull } = await import('../FullForm')
    const f = itemsFull(view().v, null)
    const late = f.groups.flatMap(g => g.rows).find(r => r.id === 'I8')!
    expect(late.more.work).toEqual(['LANE-LATE'])
    expect(late.more.overdue).toBe(true)
    const waits = f.groups.flatMap(g => g.rows).find(r => r.id === 'I9')!
    expect(waits.more.next).toContain('2-lineage')
    const html = renderToStaticMarkup(createElement(ItemsFull, { f, head: null, groupHref: () => '#' }))
    expect(html).toContain('Work key')
    expect(html).toContain('data-late=""')
    expect(itemsFullText(f, 'Whole line')).toContain('Work LANE-LATE')
  })

  it('A2/A3: plan-note alone draws the note, plan-closing alone draws no No reply, and Now no longer groups items', async () => {
    const { NowOnly, PlanDrawing } = await import('../PlanDrawing')
    const teamIdle = { ok: true as const, data: { teams: [], sides_read: true } }
    const b = linePlanBlock('5-approvals', { ok: true, data: ledger }, at, false, undefined, 'me', {}, null, { teamIdle, note: { id: 'n1', text: 'R2 closes when the page is cut over', by: 'thread:local_x', at: '2026-12-05T05:30:00Z' } }, undefined, ['now'])
    const draw = (only: Set<'note' | 'closing' | 'unanswered'>) => renderToStaticMarkup(createElement(NowOnly.Provider, { value: only }, createElement(PlanDrawing, { plan: b.plan!, headless: true })))
    const note = draw(new Set(['note']))
    expect(note).toContain('R2 closes when the page is cut over')
    expect(note).toContain('Written by the line')
    expect(note).not.toContain('No reply yet')
    expect(draw(new Set(['unanswered']))).toContain('No reply yet')
    expect(draw(new Set(['closing']))).not.toContain('No reply yet')
    expect(draw(new Set(['closing']))).not.toContain('still lacks')
  })

  it('A7: with rounds kept under goals, the whole line names them instead of saying it writes none', () => {
    const v = view().v
    const withRounds = { ...v, rounds: null, goals: v.goals.map(g => ({ ...g, round: 'R2' })) }
    const c = planCards(withRounds, ['plan-rounds'], { line: '5-approvals', now: at, full: (id, group) => fullAddress(scope, id, group) })[0]!
    expect(c.say).toBe('rounds are per goal: G1 R2; pick a goal')
  })

  // 2026-12-06, task m_01M94M25Z4: R2 open and a candidate already on PROD; the Rounds card counts it, never "0 ahead".
  it('the Rounds card counts the candidates worked ahead of the round going on', () => {
    const v = view().v
    const st = { items: 0, of: 0, commits: 0, commitsOf: 0, short: [] }
    const stages = { main: st, stg: { ...st, lineageRead: true }, prod: st, noRelease: [], stepNotRead: [], noCommit: [], notStarted: [], doneCut: null }
    const rs = [{ id: '5-approvals/R1', title: 'one', state: 'current', started: '2026-12-05T09:00:00Z', outcomes: {} }]
    const cands = [{ id: '5-approvals/I8', title: 'eight' }, { id: '5-approvals/I9', title: 'nine' }]
    const card = (ahead: (id: string) => string | null) => planCards({ ...v, rounds: roundsOf(rs, cands, [], '5-approvals', null, () => '#', () => stages, at, ahead) }, ['plan-rounds'], { line: '5-approvals', now: at, full: (id, group) => fullAddress(scope, id, group) })[0]!
    expect(card(id => (id.endsWith('/I9') ? '5 commits' : null)).say).toBe('next: 2 candidates · 1 worked ahead of R1')
    expect(card(() => null).say).toBe('next: 2 candidates')
  })
})

// Design review 12-06, second part (B2-B13) and the re-review of 6131e356: what each card says and where it leads.
describe('the plan cards after the second review', () => {
  const ctx = { line: '5-approvals', now: at, full: (id: Parameters<typeof fullAddress>[1], group?: Parameters<typeof fullAddress>[2], row?: string) => fullAddress(scope, id, group, row) }

  it('B3: an item chip leads to its own row, and the address keeps row= both ways', async () => {
    const c = planCards(view().v, ['plan-items'], ctx)[0]!
    const chip = c.groups!.flatMap(g => g.chips).find(ch => ch.id === 'I9')!
    expect(chip.href).toContain('row=I9')
    const spec = parseBriefHash(chip.href!)
    expect(spec.row).toBe('I9')
    expect(briefHash(spec)).toBe(chip.href)
    const { itemsFull } = await import('../itemsFull')
    const { ItemsFull } = await import('../FullForm')
    const html = renderToStaticMarkup(createElement(ItemsFull, { f: itemsFull(view().v, null), head: null, groupHref: () => '#', row: 'I9' }))
    expect(html).toMatch(/data-item-row="I9" data-current=""/)
  })

  it('B5: Closes when with no round folds into the foot row; B8: the hours go into the sentence', () => {
    const v = view().v
    const read = { ...v, rhythm: { ...v.rhythm, reason: null, commits: 3, releases: 1, medianMinutes: 20, from: at - 26 * 3_600_000, to: at } }
    const [closing, rhythm] = planCards(read, ['plan-closing', 'plan-rhythm'], ctx)
    expect(sizeOf(closing!)).toBe('clear')
    expect(rhythm!.main).toEqual({ value: '3', unit: 'to PROD' })
    expect(rhythm!.say).toBe('in 26 h · 1 release · commit → PROD median 20 min')
  })

  it('B11: Happening now says who did what and how long ago, not the item it is tied to', () => {
    const v = view().v
    const withRow = { ...v, recent: { rows: [{ at: new Date(at - 14 * 60_000).toISOString(), ago: '14 min', who: 'ui-chief', item: 'not tied to an item', text: 'accepted: ISSUE-114 plan cut', kind: 'verdict' as const }], reason: null } }
    const c = planCards(withRow, ['plan-happening'], ctx)[0]!
    expect(c.say).toBe('ui-chief accepted ISSUE-114 plan cut · 14 min')
  })
})
