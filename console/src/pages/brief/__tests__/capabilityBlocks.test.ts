import { describe, expect, it } from 'vitest'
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
      storage: [{ domain: 'foundation', table: 'agentrt.event', owner: 'api/internal/agentrt/eventlog' }],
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
  naming_outside: ['bifrost-trade-api'],
  mcp_unplaced: { count: 1, findings: [{ probe: 'get_collection', tool: 'get_events', why: 'get_ before a plural noun' }] },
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
    expect(b.columns).toEqual(['Line', 'Domains', 'Routes', 'MCP tools', 'Actions', 'Events', 'Storage', 'Flagged'])
    expect(b.rows.map(r => r[0]!.text)).toEqual(['0-2-catalog', '1-plan'])
    const map = b.rows[0]!
    expect(map[1]).toMatchObject({ text: 'foundation', sub: 'shared: foundation also with 0-foundation-decouple' })
    expect(map[4]).toMatchObject({ text: '1', sub: 'D 1' })
    expect(map[7]).toMatchObject({ text: '4', sub: 'unused · on several servers · naming: verb · get_ of many', tone: 'down' })
    expect(b.rows[1]![7]).toMatchObject({ text: '1', sub: 'list_ of one' })
  })

  it('leads with the map\'s totals and says what is off the map, a count not measured as such', () => {
    expect(b.lead).toBe('2 lines · 2 routes · 5 MCP tools · 1 actions · 5 flagged')
    expect(b.notes![0]).toBe('Off the map: 66 MCP tools · 8 routes · files not measured (not scanned yet) · 1 MCP name findings on no line · names not judged on bifrost-trade-api. What is off the map is not seen here: nothing flagged does not mean nothing wrong.')
    expect(b.notes).toContain('Domains no line sits: owner.')
    expect(b.notes).toContain('MCP name findings on no line: get_events (get_ of many).')
  })

  it('S card: the flagged total, the lines with marks as exceptions, the off-map counts under it', () => {
    expect(b.card).toMatchObject({ id: 'line-capabilities', size: 's', state: 'watch', main: { value: '5', unit: 'flagged' }, say: '2 lines open 2 routes, 5 MCP tools, 1 actions' })
    expect(b.card!.exceptions.map(e => [e.text, e.href])).toEqual([['0-2-catalog', '#brief?b=line-capabilities&line=0-2-catalog'], ['1-plan', '#brief?b=line-capabilities&line=1-plan']])
    expect(b.card!.side).toEqual(['Off the map: 66 MCP tools · 8 routes · files not measured (not scanned yet) · 1 MCP name findings on no line · names not judged on bifrost-trade-api'])
  })

  it('totals and flagged the map does not serve read not served, never a sum of the block\'s own', () => {
    const bare: Capabilities = { ...answer, totals: undefined, lines: answer.lines.map(l => ({ ...l, counts: { ...l.counts, flagged: undefined } })) }
    const x = lineCapabilitiesBlock({ ok: true, data: bare }, null, now)
    expect(x.lead).toBe('2 lines · totals not served')
    expect(x.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, notMeasured: ['flagged: not served by the map'] })
    expect(x.rows[0]![7]).toMatchObject({ text: 'not served' })
  })
})

describe('line-capabilities, one line', () => {
  const b = lineCapabilitiesBlock(read, '0-2-catalog', now)

  it('one row per thing the line opens, each marked by the probe that marked it', () => {
    expect(b.columns).toEqual(['Kind', 'Name', 'Domain', 'Detail', 'Flagged'])
    const by = new Map(b.rows.map(r => [r[1]!.text, r]))
    expect(by.get('GET /api/v1/catalog/status')![3]).toMatchObject({ text: '120 calls in 24 h', sub: 'used by console' })
    expect(by.get('GET /api/v1/catalog/universe')![4]).toMatchObject({ text: 'unused', tone: 'down' })
    expect(by.get('get_cluster_summary')![4]!.text).toBe('on several servers: on two or more slices or bridges (bifrost-kubernetes, bifrost-postgres, bifrost-redis)')
    expect(by.get('gitops_sync_app')![4]!.text).toBe('naming: verb: gitops is not a listed verb')
    expect(by.get('get_gone')![3]).toMatchObject({ text: 'no server registers it', tone: 'down' })
    expect(by.get('unifi_firewall_apply')![3]).toMatchObject({ text: 'tier D', sub: 'POST /api/v1/network/firewall/apply' })
    expect(by.get('audit.action.recorded')![0]!.text).toBe('event')
    expect(by.get('agentrt.event')![3]!.text).toBe('written by api/internal/agentrt/eventlog')
    expect(b.rows).toHaveLength(9)
  })

  it('calls not read: each route says not measured, and unused is unknown, not none', () => {
    const off: Capabilities = {
      ...answer, calls_measured: false, calls_unmeasured: 'Prometheus did not answer',
      lines: answer.lines.map(l => ({ ...l, routes: l.routes?.map(r => ({ ...r, calls: null, calls_measured: false })), probes: { ...l.probes, unused_routes: null } })),
    }
    const x = lineCapabilitiesBlock({ ok: true, data: off }, '0-2-catalog', now)
    const route = x.rows.find(r => r[1]!.text === 'GET /api/v1/catalog/universe')!
    expect(route[3]).toMatchObject({ text: 'calls not measured', tone: 'muted' })
    expect(route[4]).toMatchObject({ text: 'unused not measured' })
    expect(x.notes).toContain('Route calls not measured: Prometheus did not answer; which routes are unused is unknown, not none.')
  })

  it('a slice_of_full duplicate reads as a hint', () => {
    const hint: Capabilities = { ...answer, lines: [{ ...answer.lines[1]!, probes: { unused_routes: [], mcp: [{ probe: 'duplicate', kind: 'slice_of_full', tool: 'list_pending', why: 'on the full server and its slice' }] } }] }
    expect(lineCapabilitiesBlock({ ok: true, data: hint }, '1-plan', now).rows[0]![4]!.text).toBe('also in its slice (hint): on the full server and its slice')
  })

  it('S card: the line\'s flagged count and its first three marks', () => {
    expect(b.card).toMatchObject({ main: { value: '4' }, state: 'watch', say: '2 routes, 4 MCP tools, 1 actions in foundation' })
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
