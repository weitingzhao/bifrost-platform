import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { auditBlock } from '../auditBlocks'
import type { BriefSources } from '../briefCells'
import { parseBriefHash } from '../briefSpec'
import { CardGrid } from '../cards/Cards'
import { AuditScope } from '../PlanCardsView'

// Task m_01M96BGKTA (10-cockpit/I35, LANE-AUDIT-PAGE), 2026-12-06: the audit page, per audit-page-spec v1 (12-audit).
// Across lines the main number is the ledger's acceptance: shipped_verifying + verify_overdue + shipped_unrequested, the accepted
// left out, plus judged partly and not fixed where one line's page says it; across lines that part is not measured.
// A part of the bar that is 0 is not drawn. Fixture numbers as PROD read them 12-06 19:20Z, cut to two lines.
const now = Date.parse('2026-12-06T20:00:00Z')
const acc = (o: Record<string, unknown>) => ({ accepted: 0, accepted_ids: [], shipped_verifying: 0, shipped_verifying_ids: [], verify_overdue: 0, verify_overdue_ids: [], shipped_unrequested: 0, shipped_unrequested_ids: [], ...o })
const lines = () => ({
  ok: true as const,
  data: {
    lines: [
      { id: '10-cockpit', acceptance: acc({ accepted: 2, accepted_ids: ['10-cockpit/I12', '10-cockpit/I14'], shipped_verifying: 3, shipped_verifying_ids: ['10-cockpit/I12', '10-cockpit/I13', '10-cockpit/I26'], next_verify_due: '2026-12-07T06:30:00Z', shipped_unrequested: 2, shipped_unrequested_ids: ['10-cockpit/I1', '10-cockpit/I3'] }) },
      { id: '11-station', acceptance: acc({ shipped_unrequested: 5, shipped_unrequested_ids: ['11-station/I1', '11-station/I2', '11-station/I3', '11-station/I4', '11-station/I5'] }) },
    ],
  },
})
const audit = (at: string, note: string) => [{ kind: 'audit', ref: 'sha256:aa', at, note }]
// CoS m_01M96N1DDY (I37): one line's page reads each item's delivery and verification as the ledger serves them.
const dl = { delivery: { delivered: true, delivered_at: '2026-12-05T10:00:00Z' } }
const page = () => ({
  ok: true as const,
  data: {
    id: '10-cockpit',
    items: [
      { id: '10-cockpit/I13', title: 'hints', status: 'pending', status_reason: 'delivered by 1 items', ...dl, verification: { state: 'verifying', verify_due: '2026-12-07T06:30:00Z' } },
      { id: '10-cockpit/I26', title: 'skill trigger', status: 'pending', ...dl, verification: { state: 'verifying', verify_due: '2026-12-07T06:30:00Z' } },
      { id: '10-cockpit/I17', title: 'ledgers', status: 'warn', status_reason: 'the audit concluded 部分', evidence: audit('2026-12-06T09:24:00Z', '部分'), ...dl,
        verification: { state: 'short', verify_due: '2026-12-06T06:00:00Z', short_of: ['S5 reads 0.3, target 0.5', 'S7 has no number yet'] } },
      { id: '10-cockpit/I18', title: 'audit page', status: 'warn', ...dl, verification: { state: 'overdue', verify_due: '2026-12-05T06:00:00Z', short_of: ['S6 has no reading'] } },
      { id: '10-cockpit/I14', title: 'skill', status: 'pending', accepted_at: '2026-12-06T08:08:00Z', evidence: audit('2026-12-06T08:08:00Z', '达到'), ...dl, verification: { state: 'accepted' } },
      { id: '10-cockpit/I1', title: 'one', status: 'ok', ...dl, verification: { state: 'none' } },
      { id: '10-cockpit/I3', title: 'three', status: 'ok', ...dl, verification: { state: 'none' } },
      // Not delivered: neither counted nor listed, whatever its verification reads.
      { id: '10-cockpit/I30', title: 'not in', status: 'warn', delivery: { delivered: false, why: '1 of 2 commits live' }, verification: { state: 'short', short_of: ['S9'] } },
    ],
    verifying: [{ id: '10-cockpit/I13', title: 'hints', verify_due: '2026-12-07T06:30:00Z', reason: 'delivered by 1 items: 1 pending' }, { id: '10-cockpit/I26', title: 'skill trigger', verify_due: '2026-12-07T06:30:00Z', reason: 'delivered by 1 items: 1 pending' }],
  },
})
// One line's page read together with the acceptance the same route serves for it: the ids of each part are the route's,
// here the ones page() holds (verifying I13 and I26, overdue I18, partly not fixed I17, accepted I14, never asked I1 and I3).
const linesOfPage = () => ({ ok: true as const, data: { lines: [{ id: '10-cockpit', acceptance: acc({ accepted: 1, accepted_ids: ['10-cockpit/I14'], shipped_verifying: 2, shipped_verifying_ids: ['10-cockpit/I13', '10-cockpit/I26'], next_verify_due: '2026-12-07T06:30:00Z', verify_overdue: 1, verify_overdue_ids: ['10-cockpit/I18'], partly_unfixed: 1, partly_unfixed_ids: ['10-cockpit/I17'], shipped_unrequested: 2, shipped_unrequested_ids: ['10-cockpit/I1', '10-cockpit/I3'] }) }] } })
const src = (over: Partial<BriefSources> = {}): BriefSources => ({ evaluation: { ok: false, reason: 'not asked' }, ledgerLines: (over.ledger ? linesOfPage() : lines()) as never, ...over })
const card = (hash: string, id: Parameters<typeof auditBlock>[0], over: Partial<BriefSources> = {}) => auditBlock(id, parseBriefHash(hash), src(over), now).card!

describe('audit page: Verified', () => {
  it('counts every line: verifying not accepted + overdue + unrequested, judged partly not measured', () => {
    const c = card('#brief?preset=verify', 'audit-conclusion')
    // I12 is verifying and accepted: left out. 2 waiting (I13, I26) + 0 overdue + 7 unrequested.
    expect(c.main).toEqual({ value: '9', unit: 'on PROD, not accepted', aside: 'partly not fixed: not served across lines' })
    // 12-audit m_01M9A0GNGD: the asked apart from the never asked, and the read that is missing named, not "not measured".
    expect(c.say).toBe('2 asked to verify · 7 never asked · 0 short · 2 met · next due Dec 7')
    expect(c.lines![0]).toMatch(/^judged partly and not fixed, across lines: not counted\. \/ledger\/lines serves no partly_unfixed_ids/)
  })
  // 12-audit m_01M9AG3FBM, 5-approvals 932e6ed17: every line's acceptance serves partly_unfixed_ids, so across lines counts it.
  it('counts judged partly and not fixed across lines from partly_unfixed_ids', () => {
    const l = lines()
    l.data.lines = l.data.lines.map(x => ({ ...x, acceptance: { ...x.acceptance, partly_unfixed_ids: x.id === '10-cockpit' ? ['10-cockpit/I13/V'] : [] } })) as never
    const c = card('#brief?preset=verify', 'audit-conclusion', { ledgerLines: l as never })
    expect(c.main).toEqual({ value: '10', unit: 'on PROD, not accepted' })
    expect(c.say).toBe('3 asked to verify · 7 never asked · 1 short · 2 met · next due Dec 7')
    expect(c.lines).toBeUndefined()
    expect(c.table!.rows.find(r => r.id === 'short-10-cockpit-partly')!.cells[0].text).toBe('10-cockpit 1 judged partly, not fixed: I13/V')
    // Past due only: the partly row is not an overdue check.
    expect(card('#brief?preset=verify', 'audit-overdue', { ledgerLines: l as never }).main.value).toBe('0')
  })
  it('links its Interface line to the audit line\'s column', () => {
    expect(card('#brief?preset=verify', 'audit-conclusion').side![0]).toMatchObject({ href: '#brief?b=line-capabilities&line=12-audit' })
  })
  it('adds judged partly and not fixed from one line\'s page', () => {
    const c = card('#brief?preset=verify&line=10-cockpit', 'audit-conclusion', { ledger: page() as never })
    // By verification.state, delivered items only: verifying 2 + overdue 1 + short 1 + none 2; I30 is not delivered.
    expect(c.main).toEqual({ value: '6', unit: 'on PROD, not accepted' })
    const short = c.table!.rows.filter(r => r.id.startsWith('short-')).map(r => r.id)
    expect(short).toEqual(['short-10-cockpit/I18', 'short-10-cockpit/I17'])
    expect(c.table!.rows.some(r => r.id.endsWith('/I30'))).toBe(false)
  })
  // CoS m_01M96N1DDY acceptance: each Short row's missing text is the ledger's short_of word for word, wrapped, not
  // cut; the date is its verify_due. The rows differ from each other.
  it('writes what each short row misses as its short_of, whole, and its verify_due', () => {
    const c = card('#brief?preset=verify&line=10-cockpit', 'audit-conclusion', { ledger: page() as never })
    const cells = (id: string) => c.table!.rows.find(r => r.id === `short-10-cockpit/${id}`)!.cells
    expect(cells('I17')[1]).toMatchObject({ text: 'S5 reads 0.3, target 0.5 · S7 has no number yet', wrap: true })
    expect(cells('I18')[1].text).toBe('S6 has no reading')
    expect(cells('I18')[2].text).toBe('Dec 5')
  })
  // Negative control of the bar: a part that is 0 (short, across lines here) is not drawn.
  it('draws no part that is 0', () => {
    const c = card('#brief?preset=verify', 'audit-conclusion')
    expect(c.chart!.kind === 'segments' && c.chart!.parts.map(p => p.label)).toEqual(['waiting', 'unasked', 'met'])
    const one = card('#brief?preset=verify&line=10-cockpit', 'audit-conclusion', { ledger: page() as never })
    expect(one.chart!.kind === 'segments' && one.chart!.parts.map(p => p.label)).toEqual(['waiting', 'short', 'unasked', 'met'])
  })
  it('lists waiting by its due and folds the accepted', () => {
    const c = card('#brief?preset=verify&line=10-cockpit', 'audit-conclusion', { ledger: page() as never })
    expect(c.table!.rows.find(r => r.id === 'g-accepted')!.group!.fold).toBe(true)
    // PROD 12-06 13:55 CT: the tick list's widths cut the item to "10…".
    expect(c.table!.layout).toBe('list')
    expect(c.table!.rows.find(r => r.id === 'waiting-10-cockpit/I13')!.cells.map(x => x.wrap)).toEqual([true, true, undefined])
    expect(c.table!.rows.find(r => r.id === 'waiting-10-cockpit/I13')!.cells.map(x => x.text)).toEqual(['10-cockpit/I13 hints', '–', 'Dec 7'])
  })
  it('keeps only the short under state=action', () => {
    const c = card('#brief?preset=verify&line=10-cockpit&state=action', 'audit-conclusion', { ledger: page() as never })
    expect(c.table!.rows.filter(r => r.group).map(r => r.id)).toEqual(['g-short'])
  })
  it('links owed and says unmeasured when the ledger serves no acceptance', () => {
    const c = card('#brief?preset=verify', 'audit-conclusion', { ledgerLines: { ok: true, data: { lines: [{ id: '10-cockpit' }] } } as never })
    expect(c.main.value).toBe('–')
    expect(c.state).toBe('unmeasured')
    expect(c.link!.href).toBe('#brief?preset=owed')
  })
})

describe('audit page: the small cards', () => {
  it('Never asked is acceptance.shipped_unrequested, the lines with the most first', () => {
    const c = card('#brief?preset=verify', 'audit-unasked')
    expect(c.main.value).toBe('7')
    expect(c.exceptions.map(e => `${e.text} ${e.aside}`)).toEqual(['11-station 5', '10-cockpit 2'])
    // PROD 12-06 13:55 CT: the say repeated the lines the list names and wrapped over it.
    expect(c.say).toBe('which are oldest: not served')
  })
  // sdk-visibility plan 2026-12-07 §2.2 (audit conclusions could not be seen across lines): across lines the card reads
  // audit_conclusions, one line its own page. Labels and values as PROD's reading writes them.
  const judged = (verdict: string, line: string, value: number) => ({ name: 'audit_conclusions', value, status: 'ok', labels: { verdict, line, subject_kind: 'ledger_item' }, note: `${line}/I1` })
  it('Judged counts every line from audit_conclusions, and one line from its page', () => {
    const all = card('#brief?preset=verify', 'audit-verdicts', { evaluation: { ok: true, data: { readings: [judged('达到', '10-cockpit', 3), judged('部分', '11-station', 2), judged('没核', '11-station', 1)], window: { to: '2026-12-06T06:00:00Z' } } } as never })
    expect([all.main.value, all.state]).toEqual(['3 · 2 · 0', 'watch'])
    expect(all.say).toBe('6 subjects judged · 1 not checked · whole days to Dec 5, today not in')
    // What wants someone first.
    expect(all.table!.rows[0].cells.map(x => x.text)).toEqual(['11-station · ledger_item', '11-station/I1', 'partly 2'])
    // A goal's conclusion (subject ledger_item, id <line>/G<n>) gets its own row: I8 on the page (8-4-cadence/I12).
    const g = card('#brief?preset=verify', 'audit-verdicts', { evaluation: { ok: true, data: { readings: [{ ...judged('达到', '10-cockpit', 3), note: '10-cockpit/G2, 10-cockpit/I1, 10-cockpit/I4' }], window: { to: '2026-12-06T06:00:00Z' } } } as never })
    expect(g.say).toBe('3 subjects judged · 1 goal · whole days to Dec 5, today not in')
    expect(g.table!.rows.map(r => r.cells.map(x => x.text).join(' | '))).toEqual(['10-cockpit · ledger_item | 10-cockpit/I1, 10-cockpit/I4 | met 2', '10-cockpit · goal | 10-cockpit/G2 | met 1'])
    const one = card('#brief?preset=verify&line=10-cockpit', 'audit-verdicts', { ledger: page() as never })
    expect(one.main.value).toBe('1 · 1 · 0')
  })
  it('Judged says why when the reading is not there, never 0', () => {
    const c = card('#brief?preset=verify', 'audit-verdicts', { evaluation: { ok: true, data: { readings: [{ name: 'audit_conclusions', value: null, note: 'no thread sits the audit seat' }] } } as never })
    expect([c.main.value, c.state, c.say]).toEqual(['–', 'unmeasured', 'no thread sits the audit seat'])
  })
  // The audit line's first score (12-audit/I25): checks past due with no conclusion, target 0; the completeness number
  // beside it is what nobody asked to check.
  it('Overdue checks is 0 with what lies outside beside it', () => {
    const c = card('#brief?preset=verify', 'audit-overdue')
    expect([c.main.value, c.state]).toEqual(['0', 'clear'])
    expect(c.say).toBe('2 still in time · next due Dec 7 · outside: 7 on PROD nobody asked to check')
  })
  it('Overdue checks lists one line\'s past due items', () => {
    const c = card('#brief?preset=verify&line=10-cockpit', 'audit-overdue', { ledger: page() as never })
    expect([c.main.value, c.state]).toEqual(['1', 'watch'])
    expect(c.table!.rows.map(r => r.id)).toEqual(['10-cockpit/I18'])
  })
  it('Waiting on audit counts the open tasks and pushes one the read calls late', () => {
    const t = (state: string, at: string, late = false) => ({ task_id: `t-${state}`, from: 'x', to: 'roster:12-audit', summary: `a ${state} task`, spec: { task: '' }, at, state, need_by: null, overdue: false, late })
    const c = card('#brief?preset=verify', 'audit-desk', { auditTasks: { ok: true, data: { for: 'roster:12-audit', tasks: [t('queued', '2026-12-06T18:00:00Z', true), t('claimed', '2026-12-06T19:50:00Z'), t('accepted', '2026-12-05T10:00:00Z')] } } as never })
    expect([c.main.value, c.state]).toEqual(['2', 'watch'])
    expect(c.exceptions.map(e => e.text)).toEqual(['a queued task'])
  })
  it('Rules refused adds the hooks and the walls', () => {
    const r = (name: string, value: number, wall?: string) => ({ name, value, status: 'ok', ...(wall ? { labels: { wall } } : {}) })
    const c = card('#brief?preset=verify', 'audit-refused', { evaluation: { ok: true, data: { readings: [r('guard_blocks', 82), r('wall_blocks', 3441, 'foundation.any-role-required'), r('wall_blocks', 1775, 'foundation.role-required')] } } as never })
    expect(c.main.value).toBe('5,298')
    expect(c.say).toBe('hooks 82 · walls 5216 · most foundation.any-role-required · which were right: not measured')
  })
})

describe('audit page: the menu', () => {
  it('scopes to one line from a dropdown and keeps the order in the address', () => {
    const html = renderToStaticMarkup(createElement(AuditScope, { spec: parseBriefHash('#brief?preset=verify&line=10-cockpit&order=line'), lines: ['10-cockpit', '11-station'] }))
    expect(html).toContain('aria-current="page">10-cockpit · Line (2) ▾</summary>')
    expect(html).toContain('href="#brief?preset=verify&amp;order=line"')
    expect(html).toMatch(/aria-current="page">line<\/a>/)
  })
  it('renders the Verified card without a neutral colour written in', () => {
    const html = renderToStaticMarkup(createElement(CardGrid, { cards: [card('#brief?preset=verify&line=10-cockpit', 'audit-conclusion', { ledger: page() as never })] }))
    expect(html).toContain('Verified')
    expect(html).toContain('owed ›')
  })
  // 2026-12-09 13:15 CT (12-audit m_01M9E3WKY9): get_brief b=audit-unasked,audit-desk,audit-refused printed one table
  // three times; each of the three draws its own.
  it('draws its own table for never asked, the desk and the refusals', () => {
    const tasks = { ok: true, data: { tasks: [{ state: 'queued', at: '2026-12-06T10:00:00Z', summary: 'check the thing' }, { state: 'done', at: '2026-12-05T10:00:00Z', summary: 'old' }] } } as never
    const ev = { ok: true, data: { readings: [{ name: 'guard_blocks', value: 4, labels: {} }, { name: 'wall_blocks', value: 3, labels: { wall: 'w1' } }] } } as never
    const mk = (id: Parameters<typeof auditBlock>[0]) => auditBlock(id, parseBriefHash(`#brief?b=${id}`), src({ auditTasks: tasks, evaluation: ev }), now)
    const un = mk('audit-unasked'), desk = mk('audit-desk'), ref = mk('audit-refused')
    expect(un.columns).toEqual(['Item', 'Line'])
    expect(desk.columns).toEqual(['Task', 'State', 'Since'])
    expect(desk.rows).toHaveLength(1)
    expect(ref.columns[0]).toBe('Kind')
    expect(new Set([un, desk, ref].map(b => JSON.stringify(b.columns))).size).toBe(3)
  })
  // 2026-12-09 (sdk-widget-shell/I43): one line's counts are the route's acceptance, not a count of the page's recent items.
  // 10-cockpit read 37 never asked from the route and 5 from its page.
  it('counts one line by the route\'s acceptance, not by the items its page holds', () => {
    const more = linesOfPage()
    more.data.lines[0].acceptance.shipped_unrequested_ids = ['10-cockpit/I1', '10-cockpit/I3', '10-cockpit/I90', '10-cockpit/I91', '10-cockpit/I92']
    const c = card('#brief?preset=verify&line=10-cockpit', 'audit-conclusion', { ledger: page() as never, ledgerLines: more as never })
    expect(c.main).toEqual({ value: '9', unit: 'on PROD, not accepted' })
  })
})
