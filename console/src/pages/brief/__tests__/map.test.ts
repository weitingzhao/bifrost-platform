import { describe, expect, it } from 'vitest'
import { parseBriefHash } from '../briefSpec'
import { briefPlan, readBriefSources } from '../briefText'
import type { BriefSources } from '../briefCells'
import { summaryGoal } from '../summaryGoal'
import { MAP_DOMAIN, MAP_LINE, MAP_REPO, mapBlock, mapIndexPath, mapPoolPath, mapStatusPath } from '../mapBlocks'

/*
 * 2026-12-07, the foundation map line's ask to ui-console (its draft skill draft-map-skill): the map's widget and its
 * text face read only the domain lights, the off-map entries and the catalog index, and say unknown, never 0, when a
 * read fails or did not measure. These cases hold those reads and the unknown rule.
 */

const light = (value: string) => ({ value, why: `${value} because` })
const check = (cls: string, registered: number, live: number, notRegistered = 0) => ({ class: cls, registered, live, not_registered: Array.from({ length: notRegistered }, (_, i) => `t${i}`), not_live: [], measured: true })
const STATUS = { version: 1, domains: [{ id: 'foundation', overall: 'good', alive: light('good'), interfaces: light('good'), boundary: light('problem'), fresh: light('good') }], checks: [check('domain', 14, 14), check('mcp-tool', 91, 172, 81), check('skill', 25, 25)],
  agent_services: {
    domains: [{ domain: 'plan', mcp_tools: 2, mcp_tools_not_live: 0, skills: 0, skill_names: [] }, { domain: 'foundation', mcp_tools: 89, mcp_tools_not_live: 1, skills: 0, skill_names: [] }],
    unassigned: { mcp_tools: 81, skills: 25, mcp_tool_names: ['get_brief', 'write_memory'], skill_names: ['line-comm'] },
    totals: { domains: 14, mcp_tools_live: 172, mcp_tools_registered: 91, skills: 25, mcp_measured: true, skills_measured: true },
  } }
const POOL = { repo: 'bifrost-platform', measured: true, entries: [{ path: 'tools/x', kind: 'dir', files: 1, first_seen: '2026-12-01T00:00:00Z' }], total: 4314, on_map: 4313, off_map: 1, gap: 0, oldest_days: 6 }
const INDEX = { classes: Array.from({ length: 29 }, (_, i) => ({ class: `c${i}`, what: '', check: i < 27 ? 'scanned' : 'unseen' })), scanned: 27, unseen: 2 }

const spec = parseBriefHash(`#brief?b=map-conclusion&line=${MAP_LINE}`)
const src = (over: Partial<BriefSources> = {}): BriefSources =>
  ({ evaluation: { ok: true, data: { readings: [] } }, mapStatus: { ok: true, data: STATUS }, mapPool: { ok: true, data: POOL }, mapIndex: { ok: true, data: INDEX }, ...over }) as BriefSources

/*
 * 2026-12-07, the UI chief of staff's letter on map-conclusion: a missing number's Detail said only "–"; it now says
 * why, one of three (signed out, not measured, read failed), the same on the page and in get_brief's text. The two
 * signed-out reasons are the ones seen on 5194 signed out: the engine's and a direct read's.
 */
describe('map-conclusion says why a number is missing', () => {
  it.each([
    ['off-map entries (engine): sign in to read (HTTP 401)', 'signed out · sign in to read'],
    ['domain status: viewer token required', 'signed out · sign in to read'],
    ['HTTP 503', 'read failed'],
  ])('a failed read "%s" reads %s', (reason, text) => {
    const b = mapBlock('map-conclusion', spec, src({ mapPool: { ok: false, reason }, mapStatus: { ok: false, reason }, mapIndex: { ok: false, reason } }), 0)
    // The whole is read from capabilities (not served by this fixture): its own reason.
    expect(b.rows.filter(r => r[0]!.text !== 'The whole' && r[0]!.text !== 'Widgets at their goal').map(r => r[2]!.text)).toEqual(Array(10).fill(text))
    expect(b.rows.every(r => r[1]!.text === 'unknown')).toBe(true)
  })

  it('a read that answered and did not measure reads not measured', () => {
    const b = mapBlock('map-conclusion', spec, src({ mapPool: { ok: true, data: { ...POOL, measured: false, entries: [] } }, mapStatus: { ok: true, data: { version: 1, domains: [] } } }), 0)
    const at = b.rows.findIndex(r => r[0]!.text.startsWith('On the map in'))
    expect([0, 1, 3].map(i => b.rows[at + i]![2]!.text)).toEqual(Array(3).fill('not measured'))
  })
})

/*
 * 2026-12-07, the map line's review on 5194 signed in: the block asked "how is the map" and gave no answer line, left
 * out the pool's coverage (total, on_map, gap), let foundation's lights read as the map's own, and wrote "1 files".
 */
describe('map-conclusion answers first', () => {
  it('leads with coverage, the pool and the domain named as the map\'s', () => {
    const b = mapBlock('map-conclusion', spec, src(), 0)
    expect(b.lead).toContain('On the map 4313/4314 · gap 0 · 1 off-map entry, 1 unreviewed · foundation good (boundary problem: problem because; the domain, not the map)')
    expect(b.rows.find(r => r[0]!.text.startsWith('On the map in'))!.map(c => c.text)).toEqual(['On the map in bifrost-platform', '4313 / 4314', 'gap 0'])
    expect(b.rows.filter(r => r[0]!.text.startsWith("foundation (map's domain) ")).length).toBe(4)
    expect(b.notes?.[0]).toContain('1 file,')
  })
})

// 2026-12-07, the map line for the Owner ("how many domains, MCP tools, skills"): three rows from the status's checks,
// the same on the card, the table and the text; a class the status did not measure says not measured.
describe('map-conclusion counts domains, MCP tools and skills', () => {
  it('reads them from the checks', () => {
    const b = mapBlock('map-conclusion', spec, src(), 0)
    const row = (what: string) => b.rows.find(r => r[0]!.text === what)!
    expect(['Domains', 'MCP tools', 'Skills'].map(w => `${w}: ${row(w)[1]!.text}`)).toEqual(['Domains: 14 · 14 live', "MCP tools: 172 live · 91 in a domain's contract · 81 in none", 'Skills: 25 on main · 25 reported'])
  })
  it('a class not measured or absent says not measured', () => {
    const b = mapBlock('map-conclusion', spec, src({ mapStatus: { ok: true, data: { ...STATUS, checks: [{ ...check('domain', 14, 14), measured: false }], agent_services: { ...STATUS.agent_services, totals: { ...STATUS.agent_services.totals, mcp_measured: false, skills_measured: false } } } } }), 0)
    expect(['Domains', 'MCP tools', 'Skills'].map(w => b.rows.find(r => r[0]!.text === w)!).map(r => `${r[1]!.text} ${r[2]!.text}`)).toEqual(Array(3).fill('unknown not measured'))
  })
})

describe('map-conclusion', () => {
  it('is registered for the map line on foundation and bifrost-platform', () => {
    expect([MAP_LINE, MAP_DOMAIN, MAP_REPO]).toEqual(['0-2-catalog', 'foundation', 'bifrost-platform'])
    expect(briefPlan(spec).map).toBe(true)
  })

  it('the text face reads the three paths', async () => {
    const asked: string[] = []
    const answers: Record<string, unknown> = { [mapStatusPath()]: STATUS, [mapPoolPath()]: POOL, [mapIndexPath()]: INDEX }
    const { sources } = await readBriefSources(spec, p => { asked.push(p); return Promise.resolve(answers[p] ?? {}) })
    expect(asked).toEqual(expect.arrayContaining(Object.keys(answers)))
    expect([sources.mapStatus?.ok, sources.mapPool?.ok, sources.mapIndex?.ok]).toEqual([true, true, true])
  })

  // 2026-12-09, the Owner: the Summary gives one judgement over all its widgets. It said 100% while three cards were poor.
  it('judges the page by its widgets at their goal, coloured by the furthest off, never an average', () => {
    const card = mapBlock('map-conclusion', spec, src(), 0).card!
    // The share first, then now over the goal: the numbers every card and the opening lead with.
    expect([card.main.value, card.gauge]).toEqual(['17%', { good: 1, of: 6, what: 'widgets at their goal', was: null }])
    expect(card.main).toMatchObject({ tone: 'you' })
    expect(card.state).toBe('watch')
    // What to mend, furthest first, as each widget's own card says it; one not read is no thing to mend.
    expect(card.exceptions.map(e => e.text)).toEqual(['MCP tools and skills by domain', 'Class checks', 'Off the map'])
    // The Interface line carries its link to the line's own capabilities (CardSide, 12-08).
    expect(card.side).toEqual([{ text: 'Interface: not read', href: '#brief?b=line-capabilities&line=0-2-catalog' }])
  })
  // 12-09, the Owner: the summary opens with goal, now, gap and progress; the conclusion says that same judgement.
  it('the conclusion and the opening are one judgement, and one nobody read never counts as good', () => {
    const b = mapBlock('map-conclusion', spec, src(), 0)
    const g = summaryGoal('map', (['map-off-map', 'map-domains', 'map-checks', 'map-division', 'map-inventory', 'map-agent-services'] as const).map(id => mapBlock(id, spec, src(), 0).card!))!
    expect(b.rows[0]!.map(c => c.text)).toEqual(['Widgets at their goal', `${g.pct} · ${g.frac}`, g.gapNote])
    const failed = { ok: false, reason: 'HTTP 503' } as const
    expect(mapBlock('map-conclusion', spec, src({ mapStatus: failed, mapPool: failed, mapIndex: failed }), 0).card).toMatchObject({ main: { value: 'unknown' }, state: 'unmeasured' })
  })

  // 12-09, the map line's m_01M9E820: bifrost-research's 58 tools run and are in no contract; the platform's own list
  // alone read 172 of 172.
  it('counts every MCP tool running, not only the ones the platform lists', () => {
    const b = mapBlock('map-agent-services', spec, src({ mapStatus: { ok: true, data: { ...STATUS, checks: [check('mcp-tool', 172, 230, 58)], progress: [{ date: '2026-12-08', mcp_tools: { good: 172, of: 172 } }, { date: '2026-12-09', mcp_tools: null }], agent_services: { ...STATUS.agent_services, unassigned: { mcp_tools: 0, skills: 0, mcp_tool_names: [], skill_names: [] } } } } } as Partial<BriefSources>), 0)
    expect(b.card!.gauge).toMatchObject({ good: 172, of: 230, was: { good: 172, of: 172, since: '12-08' } })
    expect(b.card!.say).toBe('58 of 230 live MCP tools belong to no domain.')
    expect(b.lead).toContain('230 MCP tools live')
    expect(b.rows.find(r => r[0]!.text === 'no row of its own')![1]!.text).toBe('58')
  })

  // 12-09, the map line's letter m_01M9E97R: a domain with no route and no workload reads `nothing`, apart from unknown.
  it('a light with nothing to measure is not a fault', () => {
    const domain = (id: string, overall: string, l: Record<string, string>) => ({ id, overall, ...Object.fromEntries(['alive', 'interfaces', 'boundary', 'fresh'].map(k => [k, light(l[k] ?? 'good')])) })
    const b = mapBlock('map-domains', spec, src({ mapStatus: { ok: true, data: { ...STATUS, domains: [domain('audit', 'good', { alive: 'nothing', interfaces: 'nothing' }), domain('bus', 'problem', { alive: 'nothing', boundary: 'problem' })] } } } as Partial<BriefSources>), 0)
    expect(b.card!.gauge).toMatchObject({ good: 1, of: 2, what: 'domains good' })
    // One nobody could measure is short too, and the count says so apart from the ones measured and bad.
    const some = mapBlock('map-domains', spec, src({ mapStatus: { ok: true, data: { ...STATUS, domains: [domain('a', 'good', {}), domain('b', 'unknown', { alive: 'unknown' })] } } } as Partial<BriefSources>), 0)
    expect(some.card!.gauge).toMatchObject({ good: 1, of: 2, what: 'domains good, 1 not measured' })
    expect(b.card!.exceptions?.map(e => `${e.text} ${e.aside}`)).toEqual(['bus: problem boundary'])
    expect(b.rows.find(r => r[0]!.text.includes('audit'))![2]).toMatchObject({ text: 'nothing to measure', tone: 'muted' })
  })

  it('says unknown, never 0, when a read fails or did not measure', () => {
    const failed = mapBlock('map-conclusion', spec, src({ mapPool: { ok: false, reason: 'HTTP 503' } }), 0)
    expect(failed.rows.filter(r => /in bifrost-platform$/.test(r[0]!.text)).map(r => r[1]!.text)).toEqual(['unknown', 'unknown'])
    const unmeasured = mapBlock('map-conclusion', spec, src({ mapPool: { ok: true, data: { ...POOL, measured: false, entries: [] } } }), 0)
    expect(unmeasured.rows.find(r => r[0]!.text.startsWith('On the map in'))![1]!.text).toBe('unknown')
    const noLights = mapBlock('map-conclusion', spec, src({ mapStatus: { ok: false, reason: 'HTTP 500' } }), 0).card!
    // The pool was read and has one to review; the five not read are wanted, and not met.
    expect(noLights.main.value).toBe('0%')
    expect(noLights.exceptions.map(e => e.text)).toEqual(['Off the map'])
  })
})
