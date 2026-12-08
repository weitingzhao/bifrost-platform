import { describe, expect, it } from 'vitest'
import { UI_PRESETS } from '../blockRegistry'
import { briefHash, parseBriefHash } from '../briefSpec'
import { briefPlan, readBriefSources } from '../briefText'
import type { BriefSources } from '../briefCells'
import { presetAsk } from '../headParts'
import { MAP_LINE, OFF_MAP_REPOS, mapBlock, mapPoolPath, mapStatusPath, offMapRepo } from '../mapBlocks'

/*
 * 2026-12-07, the map line for the Owner ("only one summary; where are the other widgets"): preset=map, the
 * conclusion and five detail blocks, every number from the catalog's own reads (status parts, unperceived), a missing
 * one said with the chief of staff's three reasons, never 0. These cases hold each block's main number and exceptions
 * as the map line named them, the off-map block's place switch and the preset's reads.
 */

const light = (value: string) => ({ value, why: `${value} because` })
const dom = (id: string, alive = 'good') => ({ id, overall: alive === 'good' ? 'good' : alive, alive: light(alive), interfaces: light('good'), boundary: light('good'), fresh: light('good') })
const check = (cls: string, registered: number, live: number, notRegistered = 0, notLive = 0, problems = 0) => ({ class: cls, registered, live, not_registered: Array.from({ length: notRegistered }, (_, i) => `r${i}`), not_live: Array.from({ length: notLive }, (_, i) => `l${i}`), problems: Array.from({ length: problems }, (_, i) => `p${i}`), measured: true })
const inv = (repo: string, total: number, onMap: number, gap = 0, stale = 0) => ({ repo, commit: 'c', measured: true, total, on_map: onMap, off_map: total - onMap - gap, gap, entries: total - onMap ? 1 : 0, stale_rows: stale })
const STATUS = {
  version: 1,
  domains: [dom('foundation', 'problem'), dom('plan'), dom('delivery')],
  checks: [check('domain', 14, 14), check('mcp-tool', 91, 172, 81), check('event', 153, 86, 0, 67), check('repository', 16, 15), check('seat', 51, 19), check('prometheus-rule', 40, 40, 0, 0, 2)],
  agent_services: {
    domains: [{ domain: 'plan', mcp_tools: 2, mcp_tools_not_live: 0, skills: 0, skill_names: [] }, { domain: 'foundation', mcp_tools: 32, mcp_tools_not_live: 0, skills: 1, skill_names: ['line-comm'] }],
    unassigned: { mcp_tools: 81, skills: 24, mcp_tool_names: ['get_brief'], skill_names: ['dev-services'] },
    totals: { domains: 14, mcp_tools_live: 172, mcp_tools_registered: 91, skills: 25, mcp_measured: true, skills_measured: true },
  },
  inventory: [inv('bifrost-platform', 4318, 4317), inv('cluster', 111, 111), inv('bifrost-ui', 300, 290, 10), inv('platform-db', 22, 22, 0, 2)],
}
const POOL = (repo: string) => ({ repo, measured: true, oldest_days: 3, entries: [
  { path: 'new/x', kind: 'dir', files: 1, first_seen: '2026-12-06T00:00:00Z' },
  { path: 'old/y', kind: 'dir', files: 4, first_seen: '2026-12-01T00:00:00Z' },
  { path: 'seen/z', kind: 'dir', files: 2, first_seen: '2026-11-30T00:00:00Z', review: { verdict: 'claimed', domain: 'ui' } },
] })
const NOW = Date.parse('2026-12-07T12:00:00Z')
const src = (over: Partial<BriefSources> = {}): BriefSources =>
  ({ evaluation: { ok: true, data: { readings: [] } }, mapStatus: { ok: true, data: STATUS }, mapOffPool: { ok: true, data: POOL('bifrost-platform') }, ...over }) as BriefSources
const spec = (b: string, extra = '') => parseBriefHash(`#brief?b=${b}&line=${MAP_LINE}${extra}`)

describe('preset=map', () => {
  it('opens the conclusion and five detail blocks, and reads each source once', async () => {
    const map = UI_PRESETS.find(p => p.id === 'map')!
    expect(map.blocks).toEqual(['map-conclusion', 'map-off-map', 'map-domains', 'map-agent-services', 'map-checks', 'map-inventory'])
    expect([map.owner, map.line]).toEqual(['foundation', '0-2-catalog'])
    const asked: string[] = []
    await readBriefSources(parseBriefHash(map.url), p => { asked.push(p); return Promise.reject(new Error('HTTP 503')) })
    expect(asked.filter(p => p === mapStatusPath())).toHaveLength(1)
    expect(asked).toContain(mapPoolPath(OFF_MAP_REPOS[0]))
  })

  // 12-07, map line: the preset page's head asked only the last block's question ("Coverage by place", the one block
  // folded into All clear), not the whole group's.
  it('asks as a group: the first new question of each block, in order', () => {
    const map = UI_PRESETS.find(p => p.id === 'map')!
    expect(presetAsk(map)).toEqual(['地图怎么样', '图外有什么', '哪个领域不健康', '哪个领域的工具多', '哪类对不上', '哪个仓库没上图'])
    expect(presetAsk({ blocks: ['map-off-map'], ask: ['x'] })).toEqual(['x'])
  })

  it('the off-map block switches place with repo=, and ignores a place it does not offer', () => {
    expect(OFF_MAP_REPOS).toEqual(['bifrost-platform', 'bifrost-trade-infra', 'cluster', 'platform-db'])
    expect(offMapRepo(spec('map-off-map', '&repo=cluster'))).toBe('cluster')
    expect(offMapRepo(spec('map-off-map', '&repo=elsewhere'))).toBe('bifrost-platform')
    expect(briefPlan(spec('map-off-map', '&repo=cluster')).mapOff).toBe('cluster')
    expect(briefHash(spec('map-off-map', '&repo=cluster'))).toContain('repo=cluster')
  })
})

describe('the map detail blocks', () => {
  it('map-off-map: unreviewed first, the oldest unreviewed as exceptions, the places as filters', () => {
    const c = mapBlock('map-off-map', spec('map-off-map'), src(), NOW).card!
    expect([c.main.value, c.main.unit, c.main.aside, c.scope]).toEqual(['2', 'unreviewed', '3 off the map · oldest 3 d', 'foundation · bifrost-platform'])
    expect(c.exceptions.map(e => e.text)).toEqual(['old/y', 'new/x'])
    expect(c.filters?.map(f => `${f.label}${f.on ? '*' : ''}`)).toEqual(['bifrost-platform*', 'bifrost-trade-infra', 'cluster', 'platform-db'])
  })

  it('map-domains: N good of all, the ones not good listed', () => {
    const b = mapBlock('map-domains', spec('map-domains'), src(), NOW)
    expect([b.card!.main.value, b.card!.main.aside]).toEqual(['2 / 3', '1 not good'])
    expect(b.card!.exceptions.map(e => e.text)).toEqual(['foundation: problem'])
    expect(b.rows).toHaveLength(3)
  })

  it('map-agent-services: the unassigned first in the table, the count on the card', () => {
    const b = mapBlock('map-agent-services', spec('map-agent-services'), src(), NOW)
    expect(b.rows.map(r => r.map(x => x.text).join(' '))).toEqual(['none (unassigned) 81 24', 'foundation 32 1', 'plan 2 0'])
    expect([b.card!.main.value, b.card!.main.unit]).toEqual(['81', 'MCP tools · 24 skills in no domain'])
  })

  // 12-07, the read route's owner (0-2-catalog): seat 51/19 and repository 16/15 were counted as differing; for those
  // classes the two counts are not meant to match, so only the three lists decide.
  it('map-checks: a class differs by its lists (not registered, not live, problems), never by its two counts', () => {
    const c = mapBlock('map-checks', spec('map-checks'), src(), NOW).card!
    expect(c.main.value).toBe('3')
    expect(c.exceptions.map(e => `${e.text}: ${e.aside}`)).toEqual(['mcp-tool: 81 not registered', 'event: 67 not live', 'prometheus-rule: 2 problems'])
  })

  it('map-inventory: places with a gap, then with stale rows', () => {
    const c = mapBlock('map-inventory', spec('map-inventory'), src(), NOW).card!
    expect([c.main.value, c.main.aside]).toEqual(['1', '1 place with stale rows'])
    expect(c.exceptions.map(e => `${e.text}: ${e.aside}`)).toEqual(['bifrost-ui: gap 10', 'platform-db: 2 stale rows'])
  })

  it.each(['map-domains', 'map-agent-services', 'map-checks', 'map-inventory'] as const)('%s says why when the status is not read', id => {
    const b = mapBlock(id, spec(id), src({ mapStatus: { ok: false, reason: 'domain status: viewer token required' } }), NOW)
    expect(b.card!.main.value).toBe('unknown')
    expect(b.card!.say).toBe('signed out · sign in to read.')
    expect(b.empty).toMatch(/^signed out · sign in to read: /)
  })

  it('map-off-map says why when its pool is not read', () => {
    const b = mapBlock('map-off-map', spec('map-off-map'), src({ mapOffPool: { ok: false, reason: 'HTTP 503' } }), NOW)
    expect([b.card!.main.value, b.card!.say]).toEqual(['unknown', 'read failed.'])
  })
})
