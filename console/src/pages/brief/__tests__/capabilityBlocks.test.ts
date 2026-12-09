import { describe, expect, it } from 'vitest'
import { digestRows, filterAsk } from '../briefModel'
import { type Capabilities, capabilitiesOf, interfaceLine, lineCapabilitiesBlock } from '../capabilityBlocks'

// The shape GET /api/v1/catalog/capabilities answers (platform 83215daeb, the map line), with what the widget line asked
// to add (capabilities-read-spec.md): counts.flagged and tiers, totals, and the MCP naming findings of tools.json's
// naming section (b966913d5) in probes.mcp. Two lines, one sharing its domain; one finding of each probe.
const answer: Capabilities = {
  at: '2026-12-08T04:00:00Z',
  measured: true,
  calls_window_hours: 24,
  calls_measured: true,
  rules: { naming: 'mcp/platform/naming.json (tools.json naming section)' },
  lines: [
    {
      seat: '0-2-catalog', title: 'Base · Map', domains: ['foundation'], shared: { foundation: ['0-foundation-decouple'] },
      routes: [
        { domain: 'foundation', method: 'GET', path: '/api/v1/catalog/status', handler: 'catalog.StatusRoute', consumers: ['console'], calls: 120, calls_measured: true },
        { domain: 'foundation', method: 'GET', path: '/api/v1/catalog/universe', consumers: ['console'], calls: 0, calls_measured: true },
      ],
      tools: [
        { domain: 'foundation', name: 'get_cluster_summary', servers: ['bifrost-kubernetes', 'bifrost-postgres', 'bifrost-redis'], routes: ['/api/v1/cluster/summary'], live: true },
        { domain: 'foundation', name: 'gitops_sync_app', servers: ['bifrost-platform'], live: true },
        { domain: 'foundation', name: 'get_laws', servers: ['bifrost-platform'], live: true },
        { domain: 'foundation', name: 'get_gone', live: false },
      ],
      actions: [{ domain: 'foundation', id: 'unifi_firewall_apply', tier: 'D', route: 'POST /api/v1/network/firewall/apply' }],
      events: [{ domain: 'foundation', type: 'audit.action.recorded', guarantee: 'durable', consumers: ['console'] }],
      storage: [{ domain: 'foundation', table: 'agentrt.event', owner: 'the eventlog package' }],
      counts: { routes: 2, tools: 4, actions: 1, events: 1, storage: 1, flagged: 4, tiers: { D: 1 } },
      probes: {
        unused_routes: ['GET /api/v1/catalog/universe'],
        mcp: [
          { probe: 'duplicate', kind: 'across_slices', tool: 'get_cluster_summary', why: 'on two or more slices or bridges', servers: ['bifrost-kubernetes', 'bifrost-postgres', 'bifrost-redis'] },
          { probe: 'verb', tool: 'gitops_sync_app', why: 'gitops is not a listed verb' },
          { probe: 'get_collection', tool: 'get_laws', why: 'get_ before a plural noun' },
        ],
      },
    },
    {
      seat: '1-plan', title: 'Govern · Legislation', domains: ['plan'],
      tools: [{ domain: 'plan', name: 'list_pending', servers: ['bifrost-platform'], live: true }],
      counts: { routes: 0, tools: 1, actions: 0, events: 0, storage: 0, flagged: 1 },
      probes: { unused_routes: [], mcp: [{ probe: 'list_single', tool: 'list_pending', why: 'list_ before a singular noun' }] },
    },
  ],
  totals: { lines: 2, routes: 2, tools: 5, actions: 1, events: 1, storage: 1, flagged: 5 },
  domains_without_line: ['owner'],
  off_map: { tools: { measured: true, count: 66 }, routes: { measured: true, count: 8 }, files: { measured: false, count: 0, note: 'not scanned yet' } },
  naming_outside: [{ server: 'bifrost-trade-api', why: 'Trade domain server' }],
  naming_unjudged: { noun_route: ['platform_mcp_health', 'get_owner'] },
  mcp_unplaced: { count: 1, findings: [{ probe: 'noun_route', tool: 'ask_owner', why: 'no word after the verb in its route' }] },
}
const read = { ok: true as const, data: answer }
const now = Date.parse('2026-12-08T04:01:00Z')

describe('capabilitiesOf', () => {
  it('takes the platform answer and the engine envelope, and refuses one without lines', () => {
    expect(capabilitiesOf(answer).lines).toHaveLength(2)
    expect(capabilitiesOf({ data: answer }).totals!.flagged).toBe(5)
    expect(() => capabilitiesOf({})).toThrow(/no lines/)
  })
})

describe('line-capabilities, every line', () => {
  const b = lineCapabilitiesBlock(read, null, now)

  it('lists every line, most flagged first, with the counts and marks the map served', () => {
    expect(b.columns).toEqual(['Line', 'Domains', 'API routes', 'Calls', 'MCP tools', 'Actions', 'UI blocks', 'Events · Storage'])
    // Area by area, each under a head row with its sums; a line reads by its name (the title after its area), its seat under it.
    expect(b.rows.map(r => [r[0]!.text, r[0]!.head ?? false])).toEqual([['Base', true], ['Map', false], ['Govern', true], ['Legislation', false]])
    expect(b.rows[0]![0]).toMatchObject({ href: '#brief?b=line-capabilities&scope=area-base', sub: 'the platform the other lines stand on · 1 line · 2 API routes · 4 MCP tools' })
    expect(b.rows[1]![0]!.sub).toBe('0-2-catalog')
    expect(b.lead).toMatch(/^Read top down: area › line › domain › what it opens\./)
    const map = b.rows[1]!
    expect(map[1]).toMatchObject({ text: 'foundation', sub: 'shared with 1', title: 'shared: foundation also with 0-foundation-decouple' })
    // Unused under the API routes (a fact of the window, no tone); the calls over the window; naming under the MCP tools.
    expect(map[2]).toEqual({ text: '2', sub: '1 unused 24h', title: 'no call in 24h: GET /api/v1/catalog/universe' })
    expect(map[3]).toMatchObject({ text: '120', title: '120 requests in 24h' })
    expect(map[4]).toMatchObject({ text: '4', sub: '3 naming: 2+ servers · verb +1', title: 'unused · on several servers · naming: verb · get_ of many', tone: 'down' })
    expect(map[5]).toMatchObject({ text: '1', sub: 'D 1' })
    expect(map[7]).toEqual({ text: '1 · 1' })
    expect(b.rows[3]![4]).toMatchObject({ text: '1', sub: '1 naming: list_ single' })
    expect(b.rows[3]![3]).toMatchObject({ text: '0' })
    expect(b).toMatchObject({ wide: true, foldNotes: true })
  })

  it('shows the map\'s totals as figures and says what is off the map, a count not measured as such', () => {
    expect(b.figures!.filter(f => f.group === 'Totals').map(f => [f.label, f.value])).toEqual([['Lines', '2'], ['API routes', '2'], ['Unused 24h', '1'], ['Calls 24h', '120'], ['MCP tools', '5'], ['Naming findings', '4'], ['Actions', '1']])
    expect(b.notes![0]).toBe('Off the map: 66 MCP tools · 8 routes · files not measured (not scanned yet) · 1 MCP name findings on no line · names not judged on bifrost-trade-api · tool names that cannot be judged: noun_route 2. What is off the map is not seen here: nothing flagged does not mean nothing wrong.')
    // A gap's share of all there are, claimed plus unclaimed.
    expect(b.figures!.find(f => f.label === 'MCP tools no line claims')!.aside).toBe('of 71 MCP tools · in the code, in no contract')
    expect(b.notes).toContain('Domains no line sits: owner.')
    // What reads the same every time is a rule, folded with the notes on the page and one pointer line for an agent.
    expect([b.rules!.some(r => r.startsWith('Flagged marks')), b.notes!.some(n => n.startsWith('Flagged marks'))]).toEqual([true, false])
    expect(b.notes).toContain('MCP name findings on no line: ask_owner (noun not its route).')
  })

  it('S card: the flagged total, the lines with marks as exceptions, the off-map counts under it', () => {
    expect(b.card).toMatchObject({ id: 'line-capabilities', size: 's', state: 'watch', main: { value: '5', unit: 'flagged' }, say: '2 lines open 2 API routes, 5 MCP tools, 1 actions' })
    expect(b.card!.exceptions.map(e => [e.text, e.href])).toEqual([['0-2-catalog', '#brief?b=line-capabilities&line=0-2-catalog'], ['1-plan', '#brief?b=line-capabilities&line=1-plan']])
    expect(b.card!.side).toEqual(['Off the map: 66 MCP tools · 8 routes · files not measured (not scanned yet) · 1 MCP name findings on no line · names not judged on bifrost-trade-api · tool names that cannot be judged: noun_route 2'])
  })

  it('totals and flagged the map does not serve read not served, never a sum of the block\'s own', () => {
    const bare: Capabilities = { ...answer, totals: undefined, lines: answer.lines.map(l => ({ ...l, counts: { ...l.counts, flagged: undefined } })) }
    const x = lineCapabilitiesBlock({ ok: true, data: bare }, null, now)
    expect(x.lead).toBe('2 lines · totals not served')
    expect(x.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, notMeasured: ['flagged: not served by the map'] })
    expect(x.figures!.find(f => f.label === 'API routes')).toMatchObject({ value: '–', aside: 'not served' })
  })
})

describe('line-capabilities, one line', () => {
  const b = lineCapabilitiesBlock(read, '0-2-catalog', now)

  it('one row per thing the line opens, each marked by the probe that marked it', () => {
    expect(b.columns).toEqual(['Name', 'Domain', 'Detail', 'Flagged'])
    expect(b.title).toBe('What Map opens')
    // The card on a summary page says the line by its name; its address keeps the seat.
    expect(b.card).toMatchObject({ name: 'What Map opens', scope: '0-2-catalog', href: '#brief?b=line-capabilities&line=0-2-catalog' })
    // A heading row before each kind's rows, with how many and what is marked among them.
    expect(b.rows.filter(r => r[0]!.head).map(r => [r[0]!.text, r[0]!.sub])).toEqual([['API routes', '2 · 1 unused'], ['MCP tools', '4 · 3 with name marks'], ['Actions', '1 · D 1'], ['Events', '1'], ['Storage', '1']])
    const by = new Map(b.rows.filter(r => !r[0]!.head).map(r => [r[0]!.text, r]))
    expect(by.get('GET /api/v1/catalog/status')![2]).toMatchObject({ text: '120 calls in 24 h', sub: 'used by console' })
    expect(by.get('GET /api/v1/catalog/universe')![3]).toMatchObject({ text: 'unused', tone: 'down' })
    expect(by.get('get_cluster_summary')![3]).toMatchObject({ text: '2+ servers', title: 'on several servers: on two or more slices or bridges (bifrost-kubernetes, bifrost-postgres, bifrost-redis)' })
    expect(by.get('gitops_sync_app')![3]).toMatchObject({ text: 'verb', title: 'naming: verb: gitops is not a listed verb' })
    expect(by.get('get_gone')![2]).toMatchObject({ text: 'no server registers it', tone: 'down' })
    expect(by.get('unifi_firewall_apply')![2]).toMatchObject({ text: 'tier D', sub: 'POST /api/v1/network/firewall/apply' })
    expect(by.get('agentrt.event')![2]!.text).toBe('written by the eventlog package')
    expect(b.rows).toHaveLength(14)
  })

  it('calls not read: each route says not measured, and unused is unknown, not none', () => {
    const off: Capabilities = {
      ...answer, calls_measured: false, calls_unmeasured: 'Prometheus did not answer',
      lines: answer.lines.map(l => ({ ...l, routes: l.routes?.map(r => ({ ...r, calls: null, calls_measured: false })), probes: { ...l.probes, unused_routes: null } })),
    }
    const x = lineCapabilitiesBlock({ ok: true, data: off }, '0-2-catalog', now)
    const route = x.rows.find(r => r[0]!.text === 'GET /api/v1/catalog/universe')!
    expect(route[2]).toMatchObject({ text: 'calls not measured', tone: 'muted' })
    expect(route[3]).toMatchObject({ text: 'unused not measured' })
    expect(x.notes).toContain('Route calls not measured: Prometheus did not answer; which routes are unused is unknown, not none.')
  })

  it('a slice_of_full duplicate is a problem and names the server it stays on', () => {
    const hint: Capabilities = { ...answer, lines: [{ ...answer.lines[1]!, probes: { unused_routes: [], mcp: [{ probe: 'duplicate', kind: 'slice_of_full', tool: 'list_pending', why: 'on 2 servers', home: 'bifrost-platform' }] } }] }
    expect(lineCapabilitiesBlock({ ok: true, data: hint }, '1-plan', now).rows[1]![3]).toMatchObject({ text: 'slice', tone: 'down', title: 'also in its slice: on 2 servers; stays on bifrost-platform' })
  })

  it('S card: the line\'s flagged count and its first three marks', () => {
    expect(b.card).toMatchObject({ main: { value: '4' }, state: 'watch', say: '2 API routes, 4 MCP tools, 1 actions in foundation' })
    expect(b.card!.exceptions.map(e => e.text)).toEqual(['GET /api/v1/catalog/universe', 'get_cluster_summary', 'gitops_sync_app'])
  })

  it('a seat the map does not list says so; before the first scan, why there are no lines', () => {
    const x = lineCapabilitiesBlock(read, '9-nobody', now)
    expect(x.rows).toEqual([])
    expect(x.empty).toBe('9-nobody is not a line on the map (no owner seat of that id sits a domain)')
    expect(x.card!.state).toBe('unmeasured')
    const first = lineCapabilitiesBlock({ ok: true, data: { lines: [], note: 'not computed yet' } }, null, now)
    expect(first.empty).toBe('no line yet: not computed yet')
  })
})

describe('line-capabilities, not read', () => {
  it('says why on both faces, never a 0', () => {
    const b = lineCapabilitiesBlock({ ok: false, reason: 'capabilities (engine): not served by the engine' }, null, now)
    expect(b.empty).toBe('capabilities not read: capabilities (engine): not served by the engine')
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' } })
  })
})

describe('interfaceLine (the conclusion format\'s Interface line)', () => {
  it('says what the line opens and what is flagged, linking to its line-capabilities; a read failed says so', () => {
    expect(interfaceLine(read, '0-2-catalog')).toEqual({ text: 'Interface: 2 routes · 4 MCP tools · 1 actions · 4 flagged', href: '#brief?b=line-capabilities&line=0-2-catalog' })
    expect(interfaceLine({ ok: false, reason: 'timeout' }, '1-plan').text).toBe('Interface: not read (timeout)')
    expect(interfaceLine(read, '9-nobody').text).toBe('Interface: 9-nobody is not a line on the map')
    expect(interfaceLine(undefined, '1-plan').text).toBe('Interface: not read')
  })
})

// Owner 2026-12-07: line-capabilities switches by line, and its top shows three gaps between the map and the code.
describe('line-capabilities, the three gaps and the line switch', () => {
  const gaps: Capabilities = {
    ...answer,
    gaps: {
      claimed_absent: { tools: { measured: true, count: 2, names: ['get_x', 'get_y'] }, routes: { measured: false, count: 0, note: 'registered routes not read' } },
      no_route: { measured: true, count: 3, names: ['a', 'b', 'c'] },
    },
    lines: answer.lines.map(l => (l.seat === '1-plan' ? { ...l, gaps: { claimed_absent: { tools: { measured: true, count: 1, names: ['get_x'] } } } } : l)),
  }
  const gapsOf = (x: ReturnType<typeof lineCapabilitiesBlock>) => x.figures!.filter(f => f.group === 'Gaps').map(f => [f.label, f.value])
  it('takes every gap as the map counts it; a gap the map does not serve says so, never 0', () => {
    expect(gapsOf(lineCapabilitiesBlock(read, null, now))).toEqual([
      ['MCP tools no line claims', '66'], ['API routes no line claims', '8'], ['Claimed, not in the code', '–'], ['MCP tools with no route', '–'],
    ])
    const g = lineCapabilitiesBlock({ ok: true, data: gaps }, null, now)
    expect(gapsOf(g)).toEqual([['MCP tools no line claims', '66'], ['API routes no line claims', '8'], ['Claimed, not in the code', '2'], ['MCP tools with no route', '3']])
    const absent = g.figures!.find(f => f.label === 'Claimed, not in the code')!
    expect(absent).toMatchObject({ aside: 'API routes not measured', title: 'registered routes not read', tone: 'down' })
    expect(g.notes).toContain('Claimed, no MCP server registers it: get_x, get_y.')
  })
  it('switches by line: All lines, then each line by area and name with its seat on hover; each line cell a link', () => {
    const all = lineCapabilitiesBlock(read, null, now)
    // Every line or one area; no line listed until an area is picked (the table lists them all).
    expect(all.filters!.map(f => [f.group, f.label, f.on])).toEqual([['Scope', 'All 2 lines', true], ['Scope', 'By domain', false], ['Scope', 'Base · 1', false], ['Scope', 'Govern · 1', false]])
    expect(all.filters![2]!.href).toBe('#brief?b=line-capabilities&scope=area-base')
    expect(all.rows[1]![0]!.href).toBe('#brief?b=line-capabilities&line=0-2-catalog')
    const one = lineCapabilitiesBlock({ ok: true, data: gaps }, '1-plan', now)
    // One line: its area's lines listed after the scope, the line picked, its seat on hover.
    expect(one.filters!.filter(f => f.group === 'Govern').map(f => [f.label, f.on, f.title])).toEqual([['Legislation', true, '1-plan']])
    expect(one.figures!.filter(f => f.group === 'This line').map(f => f.label)).toEqual(['API routes', 'Unused 24h', 'Calls 24h', 'MCP tools', 'Naming findings', 'Actions'])
    expect(one.figures!.find(f => f.label === 'Claimed, not in the code')!.aside).toBe('API routes not measured · 1-plan: 1 MCP tools')
  })
  it('an area: only its lines, the figures summed over them, the gaps still the whole system', () => {
    const base = lineCapabilitiesBlock(read, 'area-base', now)
    expect(base.title).toBe('What the Base lines open')
    expect(base.rows.map(r => r[0]!.text)).toEqual(['Map'])
    expect(base.lead).toMatch(/^Base: the platform the other lines stand on\. 1 lines/)
    expect(base.filters!.find(f => f.on)).toMatchObject({ label: 'Base · 1', group: 'Scope' })
    expect(base.filters!.filter(f => f.group === 'Base').map(f => f.label)).toEqual(['Map'])
    expect(base.figures!.filter(f => f.group === 'Base').map(f => f.label)).toEqual(['Lines', 'API routes', 'Unused 24h', 'Calls 24h', 'MCP tools', 'Naming findings', 'Actions'])
    expect(base.figures!.find(f => f.group === 'Base' && f.label === 'Lines')!.value).toBe('1')
    expect(base.figures!.some(f => f.group === 'Gaps')).toBe(true)
    expect(lineCapabilitiesBlock(read, 'area-nowhere', now).empty).toBe('no line on the map sits in nowhere')
  })
  it('by domain: one row a domain, its owners, and who imports whom with the unregistered marked', () => {
    const refs = { ok: true as const, data: { references: [
      { kind: 'domain', from: 'plan', to: 'foundation', imports: 5, prod_imports: 4, test_imports: 1, events: 0, registered: 3, unregistered: 1, wrong_way: false, unregistered_pairs: ['plan/a -> catalog/b'] },
      { kind: 'domain', from: 'foundation', to: 'plan', imports: 1, prod_imports: 0, test_imports: 1, events: 0, registered: 0, unregistered: 0, wrong_way: false },
    ], references_to_base: 338 } }
    const d = lineCapabilitiesBlock(read, 'domains', now, refs)
    expect(d.columns).toEqual(['Domain', 'Lines', 'API routes', 'MCP tools', 'Uses', 'Used by'])
    expect(d.filters!.find(f => f.on)!.label).toBe('By domain')
    const foundation = d.rows.find(r => r[0]!.text === 'foundation')!
    expect(foundation[1]).toMatchObject({ text: 'Map' })
    // foundation is the base: its imports are counted apart, every domain may use it.
    expect(foundation[4]).toMatchObject({ text: 'the base' })
    expect(foundation[5]).toMatchObject({ text: 'every domain · 338' })
    const plan = d.rows.find(r => r[0]!.text === 'plan')!
    expect(plan[4]).toMatchObject({ text: 'foundation: 4 imports', sub: 'foundation: 1 unregistered', tone: 'down' })
    // A test-only import is no link between the domains in production.
    expect(plan[5]).toMatchObject({ text: 'none' })
    expect(d.figures!.filter(f => f.group === 'Links').map(f => [f.label, f.value])).toEqual([['Domain pairs linked', '1'], ['Unregistered imports', '1'], ['Against the layers', '0'], ['Imports of the base', '338']])
    // Not read is not none: every link cell says so.
    const blind = lineCapabilitiesBlock(read, 'domains', now, undefined)
    expect(blind.rows[0]![4]).toMatchObject({ text: '–', title: 'domain references not read' })
  })
  it('an area counts a route two lines share once (18 rows summed 357 routes against the map\'s 275, 2026-12-08)', () => {
    const map = answer.lines[0]!
    const twin = { ...map, seat: '8-3-metrics', title: 'Base · Metrics' }
    const b = lineCapabilitiesBlock({ ok: true, data: { ...answer, lines: [map, twin, answer.lines[1]!] } }, 'area-base', now)
    expect(b.figures!.find(f => f.group === 'Base' && f.label === 'API routes')!.value).toBe(String(map.counts.routes))
    expect(b.figures!.find(f => f.group === 'Base' && f.label === 'MCP tools')!.value).toBe(String(map.counts.tools))
  })
})

// The agent's face (as=text) of the same block: Owner 12-08 asked that it carry what the page shows, not a cut of it.
describe('line-capabilities in the agent text', () => {
  it('keeps every row and says what each area heading means', () => {
    const many = { wholeInText: true as const, rows: [[{ text: 'Base', head: true, sub: 'the platform the other lines stand on · 30 lines' }], ...Array.from({ length: 30 }, (_, i) => [{ text: `line ${i}` }, { text: String(i) }])] }
    const out = digestRows(many)
    expect(out).toHaveLength(31)
    expect(out[0]).toBe('Base (the platform the other lines stand on · 30 lines)')
    expect(out.some(l => l.includes('more row'))).toBe(false)
  })
})

describe('filters in the agent text', () => {
  it('names the address part that picks each view', () => {
    expect(filterAsk('#brief?b=line-capabilities&line=0-2-catalog')).toBe(' (line=0-2-catalog)')
    expect(filterAsk('#brief?b=line-capabilities&scope=domains')).toBe(' (scope=domains)')
    expect(filterAsk('#brief?b=line-capabilities')).toBe('')
  })
})

// m_01M9A8NH1P0E: the MCP line keeps some findings on purpose; each shows with its reason, so "every one left has a reason" can be seen.
describe('naming findings kept on purpose', () => {
  it('counts them and gives each tool its reason, in the page and the text', () => {
    const c = { ...answer, naming_kept: [{ probe: 'get_collection', tool: 'list_pending', why: 'plural', reason: 'named before v2' }] }
    const all = lineCapabilitiesBlock({ ok: true, data: c }, null, now)
    expect(all.figures!.find(f => f.label === 'Names kept')!.value).toBe('1')
    const one = lineCapabilitiesBlock({ ok: true, data: c }, '1-plan', now)
    const row = one.rows.find(r => r[0]!.text === 'list_pending')!
    expect(row[3]!.text).toBe('list_ single · kept get_collection: named before v2')
    expect(digestRows(one).some(l => l.includes('kept get_collection: named before v2'))).toBe(true)
    expect(lineCapabilitiesBlock({ ok: true, data: answer }, null, now).figures!.some(f => f.label === 'Names kept')).toBe(false)
  })
})

// Map 80d5d7b43 / ae77b1fed: a line's blocks and the prefixes several domains share are the map's; the block shows both.
describe('UI blocks and shared URL prefixes', () => {
  it('counts each line\'s blocks, lists them on its own view, and says which prefixes span domains', () => {
    const lines = answer.lines.map((l, i) => (i === 0 ? { ...l, blocks: ['ci-runs', 'ci-queue'] } : l))
    const c = { ...answer, lines, prefix_spread: [{ prefix: '/api/v1/agentrt', domains: { plan: 10, coordination: 21 } }] }
    const all = lineCapabilitiesBlock({ ok: true, data: c }, null, now)
    const at = all.columns.indexOf('UI blocks')
    expect(all.rows.find(r => r[0]!.sub === lines[0]!.seat)![at]!.text).toBe('2')
    const one = lineCapabilitiesBlock({ ok: true, data: c }, lines[0]!.seat, now)
    expect(one.rows.find(r => r[0]!.text === 'ci-runs')![0]!.href).toBe('#brief?b=ci-runs')
    const dom = lineCapabilitiesBlock({ ok: true, data: c }, 'domains', now, { ok: true, data: { references: [], references_to_base: 0 } })
    expect(dom.figures!.find(f => f.label === 'URL prefixes on 2+ domains')!.value).toBe('1')
    expect(dom.notes!.some(n => n.includes('/api/v1/agentrt (coordination 21 · plan 10)'))).toBe(true)
  })
})
