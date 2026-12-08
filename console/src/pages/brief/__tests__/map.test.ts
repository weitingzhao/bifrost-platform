import { describe, expect, it } from 'vitest'
import { parseBriefHash } from '../briefSpec'
import { briefPlan, readBriefSources } from '../briefText'
import type { BriefSources } from '../briefCells'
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
    expect(b.rows.map(r => r[2]!.text)).toEqual(Array(10).fill(text))
    expect(b.rows.every(r => r[1]!.text === 'unknown')).toBe(true)
  })

  it('a read that answered and did not measure reads not measured', () => {
    const b = mapBlock('map-conclusion', spec, src({ mapPool: { ok: true, data: { ...POOL, measured: false, entries: [] } }, mapStatus: { ok: true, data: { version: 1, domains: [] } } }), 0)
    expect(b.rows[0]![2]!.text).toBe('not measured')
    expect(b.rows[1]![2]!.text).toBe('not measured')
    expect(b.rows[2]![2]!.text).toBe('not measured')
    expect(b.card!.say.startsWith('not measured')).toBe(true)
  })
})

/*
 * 2026-12-07, the map line's review on 5194 signed in: the block asked "how is the map" and gave no answer line, left
 * out the pool's coverage (total, on_map, gap), let foundation's lights read as the map's own, and wrote "1 files".
 */
describe('map-conclusion answers first', () => {
  it('leads with coverage, the pool and the domain named as the map\'s', () => {
    const b = mapBlock('map-conclusion', spec, src(), 0)
    expect(b.lead).toBe('On the map 4313/4314 · gap 0 · 1 off-map entry, 1 unreviewed · foundation good (boundary problem: problem because; the domain, not the map)')
    expect(b.rows[0]!.map(c => c.text)).toEqual(['On the map in bifrost-platform', '4313 / 4314', 'gap 0'])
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
    const ex = b.card!.exceptions.find(e => e.text.includes('belong to no domain'))!
    expect(ex.text).toBe('81 MCP tools and 25 skills belong to no domain')
    expect(ex.title).toBe('get_brief, write_memory, line-comm')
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

  it('counts the off-map entries and lists the unreviewed one and the light not good', () => {
    const card = mapBlock('map-conclusion', spec, src(), 0).card!
    expect(card.main.value).toBe('1')
    expect(card.state).toBe('watch')
    expect(card.exceptions.map(e => e.text)).toEqual(['tools/x', "foundation (map's domain) boundary: problem", '81 MCP tools and 25 skills belong to no domain'])
    // 2026-12-07, the map line's review of the human form on 5194: tiles first (coverage, classes, the domain's
    // overall), then the four lights, each value in its state's colour (legendTone), short sentences beside.
    expect(card.legend?.map(p => `${p.label} ${p.shown}`)).toEqual(['on the map 4313/4314', 'classes 29 · 27 scanned', 'alive good', 'interfaces good', 'boundary problem', 'fresh good', 'domains 14 · 14 live', "MCP tools 172 live · 91 in a domain's contract · 81 in none", 'skills 25 on main · 25 reported'])
    expect(card.legend?.map(p => p.key)).toEqual(['done', 'grey-2', 'done', 'done', 'waiting', 'done', 'done', 'waiting', 'waiting'])
    expect(card.legendTone).toBe(true)
    // 2026-12-07, the map line's second review: the number's line says the charter's aim, unreviewed and the oldest's age.
    expect(card.main.aside).toBe('1 unreviewed · oldest 6 d')
    expect(mapBlock('map-conclusion', spec, src({ mapPool: { ok: true, data: { ...POOL, oldest_days: undefined } } }), 0).card!.main.aside).toBe('1 unreviewed · oldest not measured')
    // The conclusion format v1: the Interface line first (unread here: the fixture serves no capabilities).
    // The Interface line carries its link to the line's own capabilities (CardSide, 12-08).
    expect(card.side).toEqual([{ text: 'Interface: not read', href: '#brief?b=line-capabilities&line=0-2-catalog' }, "foundation is the domain the map sits in: boundary problem is the domain's, not the map's."])
    expect(card.exceptions.length).toBeLessThanOrEqual(3)
  })

  it('says unknown, never 0, when a read fails or did not measure', () => {
    const failed = mapBlock('map-conclusion', spec, src({ mapPool: { ok: false, reason: 'HTTP 503' } }), 0)
    expect(failed.card!.main.value).toBe('unknown')
    expect(failed.card!.state).toBe('unmeasured')
    expect(failed.rows[1]![1]!.text).toBe('unknown')
    const unmeasured = mapBlock('map-conclusion', spec, src({ mapPool: { ok: true, data: { ...POOL, measured: false, entries: [] } } }), 0)
    expect(unmeasured.card!.main.value).toBe('unknown')
    const noLights = mapBlock('map-conclusion', spec, src({ mapStatus: { ok: false, reason: 'HTTP 500' } }), 0).card!
    expect(noLights.legend?.filter(p => !/on the map|classes/.test(p.label)).every(p => p.shown === 'unknown')).toBe(true)
  })
})
