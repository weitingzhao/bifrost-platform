import { describe, expect, it } from 'vitest'
import type { BriefSources } from '../briefCells'
import { parseBriefHash } from '../briefSpec'
import { MAP_LINE, mapBlock, mapStatusPath } from '../mapBlocks'
import type { MapCard } from '../mapFace'
import { WIDGET_BLOCKS, homeOf, plugOf } from '../plugged'
import { widgetsOf } from 'bifrost-sdk/agents'
import type { ScopeData } from '../widgets/widget'
import '../widgetModules'

/*
 * owner_said 2cb00c78 (2026-12-09): a page of five classes, each widget with a real number against its goal, none said
 * twice, and one not read said as such. These are the map's four for Now, Health, Debt and History.
 */
const NOW = Date.parse('2026-12-10T02:00:00Z')
const spec = parseBriefHash(`#brief?b=map-scan&line=${MAP_LINE}`)
const tools = (none: number) => ({ domains: [], unassigned: { mcp_tools: none, skills: 0, mcp_tool_names: Array.from({ length: none }, (_, i) => `t${i}`), skill_names: [] }, totals: { domains: 1, mcp_tools_live: 10, mcp_tools_registered: 10 - none, skills: 0, mcp_measured: true, skills_measured: true } })
const status = (more: object = {}) => ({ ok: true, data: { version: 1, at: '2026-12-10T01:55:00Z', fresh_within_seconds: 1800, domains: [], round: { started: '2026-12-10T01:55:00Z', seconds: 3.5, repos: { big: 2, small: 0.1 }, failed: [] }, agent_services: tools(3), ...more } })
const std = (id: string, value: number, target: number, steps: { from: number; to: number; at?: string }[] | null, more: object = {}) => ({ id, title: `title ${id}`, value, target, measured: true, steps: steps?.map(s => ({ at: '2026-12-09T20:00:00Z', ...s })) ?? null, ...more })
const src = (mapStatus: object, standard: object[] = []): BriefSources => ({ evaluation: { ok: true, data: { readings: [] } }, mapStatus, capabilities: { ok: true, data: { lines: [], standard } } }) as unknown as BriefSources
const card = (id: Parameters<typeof mapBlock>[0], s: BriefSources) => mapBlock(id, spec, s, NOW).card as MapCard
const drawn = (cards: MapCard[]) => widgetsOf({ now: NOW, cards: new Map(cards.map(c => [c.id, c])), dark: new Map(), people: new Map(), rounds: new Map(), titles: new Map() } as ScopeData, WIDGET_BLOCKS.filter(b => cards.some(c => c.id === b.id)).map(b => plugOf(b)))

describe('the scan (Now)', () => {
  it('every place read: nothing stopped, the slowest first', () => {
    const c = card('map-scan', src(status()))
    expect([c.gauge, c.say, c.stops]).toEqual([{ good: 2, of: 2, what: 'places read', was: null }, 'Every place was read 5 min ago, in 3.5 s.', []])
    expect(c.mapFace!.rows.map(r => r.text)).toEqual(['big', 'small'])
    expect(drawn([c]).now.whole[0]).toMatchObject({ value: '100%', unit: '2 of 2', domain: 'foundation', count: { n: 0 } })
    expect(mapStatusPath()).toContain('round')
  })
  it('a place that failed, and a scan that stopped, are stops', () => {
    const failed = card('map-scan', src(status({ round: { started: '2026-12-10T01:55:00Z', seconds: 3, repos: { big: 2 }, failed: ['small'] } })))
    expect([failed.gauge!.good, failed.gauge!.of, failed.stops!.map(s => s.text)]).toEqual([1, 2, ['small']])
    expect(drawn([failed]).now.whole[0]).toMatchObject({ tone: 'bad', count: { n: 1 } })
    const old = card('map-scan', src(status({ at: '2026-12-10T01:00:00Z' })))
    expect([old.gauge!.good, old.stops!.map(s => s.say)]).toEqual([0, ['the map has not been read for 1 hour']])
  })
  it('not read is not zero stopped', () => {
    const c = card('map-scan', src({ ok: false, reason: 'HTTP 503' }))
    expect(drawn([c]).now.whole[0]).toMatchObject({ value: '–', count: null, say: 'read failed: domain status: HTTP 503.' })
  })
})

describe('kept up (Health)', () => {
  it('no day kept yet is not measured, and not met', () => {
    // The day the reading shipped counts commits from before it (read 32 min on PROD, 2026-12-10 UTC): not a day of it.
    const c = card('map-kept-up', src(status({ progress: [{ date: '2026-12-09' }, { date: '2026-12-10', kept_up: { seconds: 1937, seen: 24 } }] })))
    expect(drawn([c]).health.whole[0]).toMatchObject({ value: '–', unit: 'not measured', met: undefined, say: 'not measured: the map keeps no day of it yet.' })
  })
  it('days over twenty minutes are short; a day with no commit is no day', () => {
    const c = card('map-kept-up', src(status({ progress: [{ date: '2026-12-10', kept_up: { seconds: 1937, seen: 24 } }, { date: '2026-12-11', kept_up: { seconds: 600, seen: 9 } }, { date: '2026-12-12', kept_up: { seconds: 0, seen: 0 } }, { date: '2026-12-13', kept_up: { seconds: 1800, seen: 4 } }] })))
    expect([c.gauge!.good, c.gauge!.of, c.say]).toEqual([1, 2, 'The slowest commit on Dec 13 took 30 min to reach the map.'])
    expect(drawn([c]).health.whole[0]).toMatchObject({ value: '50%', met: false, draw: { as: 'trend' } })
  })
})

describe('tools and routes with no domain (Debt)', () => {
  it('adds the tools and the routes, the routes by whose they are once the map says', () => {
    const c = card('map-unclaimed', src(status(), [std('S20', 5, 0, null, { of: 40, by_domain: { plan: 1, foundation: 3 } })]))
    expect([c.owing, c.say]).toEqual([8, '3 MCP tools and 5 routes are in no domain.'])
    expect(c.mapFace!.rows.map(r => `${r.text} ${r.aside}`)).toEqual(['MCP tools 3', 'Routes, foundation 3', 'Routes, plan 1', 'Routes, other 1'])
    expect(drawn([c]).debt.whole[0]).toMatchObject({ value: '8', count: { n: 8 } })
  })
  it('one of the two not read: no number, never the half of it', () => {
    const c = card('map-unclaimed', src(status()))
    expect([c.owing, c.state, c.notMeasured]).toEqual([undefined, 'unmeasured', ['routes not measured']])
    expect(drawn([c]).debt.whole[0]).toMatchObject({ value: '–', count: null })
  })
})

describe('what the fixes did (History)', () => {
  it('judges what was short of its aim and moved this week, and nothing else', () => {
    const c = card('map-fixes', src(status(), [
      std('S9', 0, 0, [{ from: 1, to: 0 }]), std('S12', 7, 0, [{ from: 23, to: 12 }, { from: 12, to: 7 }]), std('S15', 9, 0, [{ from: 4, to: 9 }]),
      std('S6', 2, 0, [{ from: 0, to: 2 }]), std('S1', 3, 0, null), std('S2', 0, 0, [{ from: 5, to: 0, at: '2026-11-01T00:00:00Z' }]),
    ]))
    expect(c.verdicts!.map(v => `${v.id} ${v.verdict}`)).toEqual(['S9 met', 'S12 partly', 'S15 missed'])
    expect(c.verdicts![1]!.text).toBe('Title S12: 23 to 7, aim 0')
    expect(drawn([c]).history.whole[0]).toMatchObject({ value: '33.3%', unit: '1 of 3 came true', count: { n: 1, of: 3 } })
  })
  it('no fix this week is listed and not counted', () => {
    expect(drawn([card('map-fixes', src(status(), [std('S1', 3, 0, null)]))]).history.whole[0]).toMatchObject({ count: null })
  })
})

it('the map has a widget in every class it has something to say in, each at home in the map', () => {
  const mine = WIDGET_BLOCKS.filter(b => b.id.startsWith('map-'))
  expect(mine.map(b => `${b.class} ${b.id}`).sort()).toEqual(['debt map-unclaimed', 'health map-checks', 'health map-division', 'health map-domains', 'health map-inventory', 'health map-kept-up', 'history map-fixes', 'now map-scan'])
  // The map's line works on the map's domain foundation (its seat's, the roster's): the Lobby's Foundation (sdk-audit m_01M9KQAWZX).
  expect(new Set(mine.map(homeOf))).toEqual(new Set(['foundation']))
})
