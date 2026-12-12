import { describe, expect, it } from 'vitest'
import type { BriefSources } from '../briefCells'
import { parseBriefHash } from '../briefSpec'
import { briefPlan } from '../briefText'
import { MAP_LINE, mapBlock } from '../mapBlocks'
import { overlapOf } from '../mapDivision'
import type { MapCard } from '../mapFace'

/*
 * 2026-12-09, the Owner: the map's summary should show whether the cut into domains is sound and, after a change lands,
 * how it moved. The numbers are the map's own (standards, shape); an earlier value it does not keep is said, never made up.
 */
const NOW = Date.parse('2026-12-10T12:00:00Z')
const spec = parseBriefHash(`#brief?b=map-division&line=${MAP_LINE}`)
const std = (id: string, value: number | null, target = 0, more: object = {}) => ({ id, title: `title ${id}`, value, target, measured: value != null, ...more })
const dom = (id: string, packages: number, more: object = {}) => ({ id, packages, package_share: packages / 100, imports_out: 0, verdict: 'ok', ...more })
/** A domain as the map judges it (domains[].tests): every test met but those named, null for one it did not measure. */
const KEYS = ['about', 'line', 'size', 'links', 'tables', 'files']
const judged = (id: string, gaps: Record<string, string | null> = {}, na: string[] = []) => ({ id, tests: KEYS.map(key => ({ key, na: na.includes(key), met: na.includes(key) || gaps[key] === null ? null : !(key in gaps), gap: gaps[key] ?? '' })) })
const src = (standard: unknown, domains: { id: string }[] | null, own?: unknown[]): BriefSources => ({
  evaluation: { ok: true, data: { readings: [] } }, capabilities: { ok: true, data: { lines: [], standard, domains: own ?? (domains ?? [{ id: 'plan' }]).map(d => judged(d.id)) } },
  capShape: domains ? { ok: true, data: { measured: true, packages: 100, domains } } : { ok: false, reason: 'HTTP 503' },
}) as unknown as BriefSources
const texts = (b: ReturnType<typeof mapBlock>) => b.rows.map(r => r.map(c => c.text))

describe('map-division', () => {
  it('reads the capabilities, the shape, and the map status for its kept days', () => {
    const p = briefPlan(spec)
    expect([p.capabilities, p.capShape, p.capRefs, p.mapStatus]).toEqual([true, true, false, true])
  })

  it('counts the tests met of all, and the domains that fail them', () => {
    const b = mapBlock('map-division', spec, src([std('S1', 0), std('S9', 1, 0, { of: 14, of_what: 'domains', why: 'status.shape verdict big: foundation' }), std('S12', null)], [dom('plan', 3), dom('foundation', 39, { verdict: 'big' })], [judged('plan', { about: 'says nothing of what it is', links: null }, ['line']), judged('foundation', { about: 'says nothing of what it is', size: 'judged big', links: null }, ['line'])]), NOW)
    // 2026-12-09, the Owner: a card says at one look how well it stands (share, word, what it was).
    expect(b.card!.main).toMatchObject({ value: '50%', tone: 'you' })
    expect(b.card!.gauge).toEqual({ good: 5, of: 10, what: 'tests passed', was: null })
    expect(b.card!.say).toBe('0 of 2 domains as designed · 2 undescribed · 1 the wrong size')
    expect(b.card!.chart).toMatchObject({ kind: 'segments', parts: [{ key: 'you', label: 'two or more short', value: 2 }] })
    expect(texts(b)).toContainEqual(['title S9', '1 of 14', '–', '0', '–', 'foundation'])
    expect(texts(b)).toContainEqual(['title S12', 'not measured', '–', '0', '–', '–'])
  })

  // owner_said 2cb00c78 (12-09): what moved is History's, and stands in What the fixes did and nowhere else.
  it('a row a test, a mark a domain, the test most fail first', () => {
    const face = (mapBlock('map-division', spec, src([std('S1', 0)], [], [judged('plan', { tables: 'uses other domains\' tables' }), judged('bus', { tables: 'x', links: null }, ['line'])]), NOW).card as MapCard).mapFace!
    expect(face.rows.map(r => `${r.text}: ${r.aside}`)).toEqual(['On its own tables: 0 of 2', 'Says what it is: 2 of 2', 'Held by one line: 1 of 1', 'The right size: 2 of 2', 'Linked by contract: 1 of 2', 'On its own files: 2 of 2'])
    expect(face.rows[0]).toMatchObject({ bad: true, note: 'bus, plan' })
    expect(face.rows[4]!.marks).toEqual([{ name: 'bus', met: null }, { name: 'plan', met: true }])
  })

  it('what changed size stands in What the fixes did, before and now; an old change does not', () => {
    const b = mapBlock('map-fixes', spec, src([
      std('S14', 27, 33, { steps: [{ at: '2026-11-01T00:00:00Z', from: 41, to: 39 }, { at: '2026-12-09T20:00:00Z', from: 39, to: 27 }] }),
      std('S1', 0, 0, { steps: [{ at: '2026-10-01T00:00:00Z', from: 2, to: 0 }] }),
    ], [dom('foundation', 27, { steps: [{ at: '2026-12-09T20:00:00Z', from: { packages: 39, package_share: 39, verdict: 'big' }, to: { packages: 28, package_share: 28, verdict: 'ok' } }, { at: '2026-12-10T06:00:00Z', from: { packages: 28, package_share: 28, verdict: 'ok' }, to: { packages: 27, package_share: 27, verdict: 'ok' } }] }), dom('plan', 3, { steps: null })]), NOW)
    expect(texts(b).map(r => r.slice(0, 3))).toEqual([['title S14', '27', '39'], ['foundation', '27 pkgs (27%)', '39 pkgs (39%)']])
    expect(b.rows[0]![2]).toMatchObject({ tone: 'up', sub: 'until Dec 9' })
  })

  // 2026-12-09, the Owner: draw the domains' borders well first, and have every line keep to them.
  it('a file two domains own and who worked outside their domain all show', () => {
    const base = src([std('S1', 0)], [dom('plan', 3), dom('payload', 14)], [judged('plan', { files: '284 files another domain owns too' }), judged('payload', { files: '235 files another domain owns too' }, ['line'])])
    const b = mapBlock('map-division', spec, {
      ...base, capParts: { ok: true, data: [{ domain: 'payload', id: 'trade', name: 'Trade', files: 2804, inside: false, workloads: 8 }, { domain: 'payload', id: '', name: 'the rest', files: 1, inside: true, workloads: 0 }] },
      overlap: { ok: true, data: overlapOf({ totals: { commits: 2255, commits_unread: 1810, sessions: 25, sessions_unseated: 11, sessions_crossing: 13, out_of_domain_files: 730, domains_shared: 13 }, sessions: [{ session: 's1', seat: '8-2-comm-desk', domains: ['foundation'], out_of_domain_files: 40, touched: [{ domain: 'ui', files: 40 }] }, { session: 's2', out_of_domain_files: 0 }] }) },
    } as unknown as BriefSources, NOW)
    const says = (id: string) => b.rows.find(r => r[0]!.text === id)![5]!.text
    expect(says('payload')).toBe('235 files another domain owns too · no line sits it')
    expect(says('plan')).toBe('284 files another domain owns too')
    expect(b.card!.say).toBe('0 of 2 domains as designed · 2 sharing files')
    const kept = b.rows.find(r => r[0]!.text.startsWith('sessions that changed'))!
    expect(kept.map(c => c.text)).toEqual(["sessions that changed another domain's files", '13 of 25', '–', '–', '–', '730 files · 1810 of 2255 commits not read yet · 11 with no seat not judged'])
    expect(b.card!.side).toEqual(["13 of 25 sessions changed another domain's files in 7 days, still counting"])
    expect(b.rows.filter(r => r[0]!.text === '8-2-comm-desk').map(r => [r[0]!.text, r[0]!.sub, r[1]!.text, r[5]!.text])).toEqual([['8-2-comm-desk', 'its own: foundation', '40 files', 'ui 40']])
    expect(() => overlapOf({})).toThrow('no totals')
  })

  // m_01M9F9BPVBXGY3EWXJCJVM7F2X: how the domains are cut and whether the lines keep to them are two things, two numbers.
  it('the files kept to their own domain are a row of their own, first, with the aim, and leave the tests\' share alone', () => {
    const overlap = { ok: true, data: overlapOf({ totals: { commits: 9, commits_unread: 0, sessions: 3, sessions_unseated: 1, sessions_crossing: 1, out_of_domain_files: 65, domains_shared: 1 }, days: [{ day: '2026-12-07', files: 0, out_of_domain_files: 0 }, { day: '2026-12-08', files: 100, out_of_domain_files: 60 }, { day: '2026-12-09', files: 50, out_of_domain_files: 5 }] }) }
    const at = (s: unknown[], more: object = { overlap }) => mapBlock('map-division', spec, { ...src(s, [], [judged('plan'), judged('bus')]), ...more } as unknown as BriefSources, NOW)
    const b = at([std('S21', 18, 5, { of: 1162 })]), first = (x: ReturnType<typeof at>) => (x.card as MapCard).mapFace!.rows[0]!
    expect(b.card!.main.value).toBe('100%')
    expect(b.card!.say).toBe('2 of 2 domains as designed · agents kept to their domain for 82% of the files changed in 7 days, aim 95%')
    expect((b.card as MapCard).mapFace!.rows).toHaveLength(7)
    expect(first(b)).toMatchObject({ text: 'Agents keep to it', aside: '82%', bad: true, note: "Files changed in the agent's own domain, 7 days, aim 95% · 12-09 90% · 12-08 40%. Not counted above" })
    expect(b.rows.filter(r => /^2026/.test(r[0]!.text)).map(r => [r[0]!.text, r[1]!.text])).toEqual([['2026-12-09', '90%'], ['2026-12-08', '40%']])
    expect(first(at([std('S21', 4, 5)]))).toMatchObject({ aside: '96%', bad: false })
    // Not measured is said, never a number; a map that does not serve it shows no row.
    expect(first(at([std('S21', null, 5, { why: 'not read whole' })]))).toMatchObject({ aside: '–', note: 'Not measured: not read whole' })
    expect((at([std('S1', 0)], {}).card as MapCard).mapFace!.rows).toHaveLength(6)
  })

  it('several domains on one domain\'s tables read as one cause', () => {
    const use = (domain: string, table: string, owner: string) => ({ domain, table, owner, reads: ['x'] })
    const base = src([std('S1', 0)], [], [judged('bus', { tables: 'x' }), judged('ci', { tables: 'x' }), judged('approvals', { tables: 'x' })])
    const caps = base.capabilities as { ok: true; data: object }
    const b = mapBlock('map-division', spec, { ...base, capabilities: { ok: true, data: { ...caps.data, table_uses: [use('approvals', 'agentrt.control', 'coordination'), use('bus', 'agentrt.mission', 'approvals'), use('ci', 'agentrt.mission', 'approvals'), use('ci', 'agentrt.plan_node', 'approvals')] } } } as unknown as BriefSources, NOW)
    expect((b.card as MapCard).mapFace!.rows[0]).toMatchObject({ text: 'On its own tables', note: "2 domains read approvals' mission and plan_node · approvals reads coordination's control" })
    expect(b.card!.say).toContain("(2 on approvals')")
  })

  // 2026-12-09, the Owner: a standard to judge each domain by, so the gap from the plan shows.
  it('each domain against the map\'s tests: the gaps named, what was not read not counted as met, furthest first', () => {
    const gaps = { about: 'says nothing of what it is', line: '2 lines hold the same part: a, b', links: 'links outside contracts to plan', tables: 'uses other domains\' tables: t (plan, written)' }
    const of = (own: unknown[], more: object = {}) => mapBlock('map-division', spec, { ...src([std('S1', 0)], [dom('bus', 36), dom('plan', 3)], own), ...more } as unknown as BriefSources, NOW)
    const row = (x: ReturnType<typeof mapBlock>, id: string) => x.rows.find(r => r[0]!.text === id)!
    const b = of([judged('plan'), judged('bus', gaps)])
    expect(row(b, 'bus').map(c => c.text)).toEqual(['bus', '2 of 6', '–', '6 of 6', '–', Object.values(gaps).join(' · ')])
    expect(row(b, 'plan')[1]).toMatchObject({ text: '6 of 6', tone: 'up', sub: '3 pkgs (3%)' })
    expect(b.rows.findIndex(r => r[0]!.text === 'bus')).toBeLessThan(b.rows.findIndex(r => r[0]!.text === 'plan'))
    expect([b.card!.main.value, b.card!.say.split(' · ')[0]]).toEqual(['66.6%', '1 of 2 domains as designed'])
    expect(b.card!.exceptions.map(e => e.text)).toEqual(['bus: 2 of 6'])
    // A domain with no code has nothing to be too big or tangled: not a pass.
    const bare = of([judged('audit', { about: 'says nothing of what it is' }, ['size', 'links', 'tables'])])
    expect(row(bare, 'audit').map(c => c.text).slice(1)).toEqual(['2 of 3', '–', '3 of 3', '–', 'says nothing of what it is · no Go code to judge'])
    // A letter on one gap never covers for another.
    const letter = (state: string, summary: string) => ({ task_id: summary, from: 'a', to: 'b', summary, spec: { task: 't' }, at: '2026-12-09T18:00:00Z', state, need_by: null, overdue: false })
    const out = of([judged('bus', { about: gaps.about, line: gaps.line, tables: gaps.tables })], { divisionTasks: { ok: true, data: { for: 'x', tasks: [letter('delivered', '地图 S16：bus 写一句')] } } })
    expect(row(out, 'bus')[4]!.text).toBe('1 of 1 back · not out: line, tables')
    const unread = of([judged('plan', { links: null }), judged('bus', { links: null })])
    expect(row(unread, 'plan').map(c => c.text).slice(1)).toEqual(['5 of 6', '–', '6 of 6', '–', 'not known: links'])
    expect(unread.card!.say.split(' · ')[0]).toBe('0 of 2 domains as designed')
    // The map judges (m_01M9E5RA): no test served is said, never worked out here.
    expect(of([{ id: 'bus', about: '' }]).card!.state).toBe('unmeasured')
  })

  // 2026-12-09, the Owner: what falls short goes to the line that owns it, and the same picture shows whether it came back.
  it('the letters handed out on a standard, and how many came back', () => {
    const task = (state: string, summary: string, overdue = false) => ({ task_id: summary, from: 'a', to: 'b', summary, spec: { task: 't' }, at: '2026-12-09T18:00:00Z', state, need_by: null, overdue })
    const tasks = [task('claimed', '地图 S16、S12：x', true), task('delivered', '地图 S16：y'), task('cancelled', '地图 S16：z'), task('claimed', 'S16 of something else')]
    const b = mapBlock('map-division', spec, { ...src([std('S16', 11), std('S12', 25), std('S15', 5), std('S1', 0)], [], [judged('plan')]), divisionTasks: { ok: true, data: { for: 'x', tasks } } } as unknown as BriefSources, NOW)
    const handed = Object.fromEntries(b.rows.filter(r => r.length > 1 && /^S\d+$/.test(r[0]!.sub ?? '')).map(r => [r[0]!.sub, [r[4]!.text, r[4]!.sub]]))
    expect(handed).toEqual({ S16: ['1 of 2 back', '1 overdue'], S12: ['0 of 1 back', '1 overdue'], S15: ['not handed out', undefined], S1: ['–', undefined] })
  })

  it('a domain that stays one shows its blocks under it, what was not measured said (m_01M9E04X)', () => {
    const base = src([std('S1', 0)], [dom('payload', 14), dom('plan', 3)])
    const parts = [
      { domain: 'payload', id: 'trade', name: 'Trade', seat: '', files: 2804, inside: true, workloads: 46, repositories: [{ repo: 'bifrost-trade-api' }] },
      { domain: 'payload', id: 'finance', name: 'Finance', seat: '', files: null, inside: false, workloads: null },
      { domain: 'payload', id: '', name: 'in no part', files: null, inside: false, workloads: 1 },
    ]
    const b = mapBlock('map-division', spec, { ...base, capParts: { ok: true, data: parts } } as unknown as BriefSources, NOW)
    const at = texts(b).findIndex(r => r[0] === 'payload')
    expect(texts(b).slice(at + 1, at + 4).map(r => [r[0], r[1], r[5]])).toEqual([
      ['payload › Trade', '2804 files', 'no line of its own yet · 46 workloads'],
      ['payload › Finance', 'files not measured', 'no line of its own yet · workloads not measured · not read inside'],
      ['payload › in no part', '–', '1 workload'],
    ])
    expect(mapBlock('map-division', spec, base, NOW).notes!.at(-1)).toContain('not read')
  })

  it('sizes not read or standards not served: said, never 0', () => {
    const noShape = mapBlock('map-division', spec, src([std('S1', 0)], null), NOW)
    expect(noShape.card!.notMeasured).toEqual(['each domain\'s size'])
    expect(noShape.rows.map(r => r[0]).find(x => x!.text === 'Each domain against the design')).toMatchObject({ sub: '1 of 1 as designed · sizes not read: HTTP 503' })
    expect(mapBlock('map-division', spec, src(undefined, []), NOW).card!.state).toBe('unmeasured')
  })
})
