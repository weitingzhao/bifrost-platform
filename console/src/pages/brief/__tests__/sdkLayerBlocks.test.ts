import { describe, expect, it } from 'vitest'
import { businessGap, sdkLayerBlock } from '../sdkLayerBlocks'
import { sdkRulesBlock } from '../sdkRulesBlock'
import { GRID, gapsByLine } from '../sdkGrid'
import { UI_BLOCKS } from '../blockRegistry'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources, Reading } from '../briefCells'

// Origin: 2026-12-08, the Owner's second review of the SDK page: the layer table mixed what is connected with what
// follows the rules and gave no frame to judge by. The frame (sdkGrid, Brief spec 5b): four layers, each asked Connected, Standard and Used. The three cases
// every block keeps: read, not measured (never 0), a failed read (LAW-8).

const now = Date.parse('2026-12-08T18:00:00Z')
const spec = parseBriefHash('#brief?b=sdk-conclusion')
type Extra = Partial<BriefSources>
const sources = (readings: Reading[] | null, extra: Extra = {}) => ({ evaluation: readings ? { ok: true, data: { readings } } : { ok: false, reason: 'readings: HTTP 502' }, ...extra }) as BriefSources
// A probe the platform knows carries its definition in the readout, read or not.
const scan = (name: string, value: number | null, of?: number): Reading => ({ name: `law_scan_ui_${name}`, value, definition: { version: '3' }, ...(of != null ? { labels: { of: String(of) } } : {}), ...(value == null ? { note: 'no law.scan.recorded for this scan in the window' } : {}) })
const allChecks = (gaps: number) => GRID.flatMap(l => l.wired.map(c => ({ name: c.reading, value: gaps, labels: { of: '10' } }) as Reading))
const lists: Extra = {
  mcpTools: { ok: true, data: { tools: [{ name: 'get_brief' }, { name: 'whoami' }] as never, implemented_count: 2 } },
  instruments: { ok: true, data: { skills: [{ name: 'progress-blocks', description: '', path: '', laws: [] }, { name: 'dev-services', description: '', path: '', laws: [] }], mcp: { servers: [] } } },
}
const calls = [{ name: 'mcp_tool_calls', value: 5, labels: { tool: 'get_brief' } }, { name: 'skill_calls', value: 2, labels: { skill: 'progress-blocks' } }] as Reading[]

describe('the SDK frame: five layers, three questions', () => {
  // 2026-12-08 evening, the Owner: the SDK page did not say at a glance how much drifts, how much is to align and how
  // big the gap is. The conclusion's headline is that gap, in three areas that add up; the layers stay on the page.
  // 2026-12-08 evening, the Owner: a count says nothing without its whole; how many are checked, how many keep it, how
  // many do not, the share, and of what kind and how hard each is to fix.
  // 2026-12-08 evening, the Owner: the SDK card and the cards under it must be one book; every total adds up, or the
  // numbers mean nothing. The readings are the local scan's of that evening (scan.py --records), each with its total.
  const LOCAL: Record<string, [number, number]> = {
    events_unseen: [44, 54], routes_no_block: [151, 189], readings_no_block: [70, 109], api_direct: [92, 1004], api_imports: [209, 817],
    widgets_outside: [143, 245], trade_widgets: [51, 51], layer_unset: [85, 102], layer_inverted: [0, 102], layer_order: [0, 102],
    hardcoded_ids: [2, 1094], block_standard: [132, 552], blocks_no_summary: [17, 69], routes_no_tool: [101, 189], skills_dangling: [0, 189],
    skill_ungenerated: [0, 24], block_lacks: [23, 102], block_asks_guessed: [76, 102],
    page_logic: [39, 39], code_copied: [88, 926], api_copied: [289, 1179],
  }
  const local = () => Object.entries(LOCAL).map(([k, [n, of]]) => ({ ...scan(k, n), labels: { of: String(of), rule: '2' } }))
  // The checks the map counts (book from: map): rows of its structure standard.
  const MAP: Record<string, [number, number]> = { S10: [0, 14], S11: [2, 300], S12: [5, 40] }
  const map = { capabilities: { ok: true, data: { lines: [], standard: Object.entries(MAP).map(([id, [value, of]]) => ({ id, title: id, value, of, measured: true })) } } } as unknown as Extra
  const counts = (aside: string) => { const m = aside.match(/^(\d+) of (\d+)/)!; return [Number(m[1]), Number(m[2])] }
  // A question with no check in a layer (Sources has no SDK rule) is not said: 0 of 0.
  const part = (aside: string, name: string) => { const m = aside.match(new RegExp(`${name} (\\d+) of (\\d+)`)); return m ? [Number(m[1]), Number(m[2])] : [0, 0] }

  it('keeps one book: the layer cards add up to the SDK card, Rules and guards to its Standard, by construction', () => {
    const src = sources([...local(), ...calls], { ...lists, ...map })
    const sdk = sdkLayerBlock('sdk-conclusion', spec, src, now).card!
    const layers = GRID.map(l => sdkLayerBlock(l.id, spec, src, now).card!)
    const sum = layers.map(c => [c.gauge!.good, c.gauge!.of]).reduce((a, b) => [a[0]! + b[0]!, a[1]! + b[1]!])
    expect(counts(sdk.main.aside!)).toEqual(sum)
    // Every place of the book, once: block_lacks and asks_guessed are outside it (their blocks are block_standard's).
    const book = [...Object.entries(LOCAL), ...Object.entries(MAP)].filter(([k]) => !['block_lacks', 'block_asks_guessed'].includes(k))
    const of = book.reduce((n, [, v]) => n + v[1], 0), off = book.reduce((n, [, v]) => n + v[0], 0)
    expect(sum).toEqual([of - off, of])
    expect([sdk.main.value, sdk.main.aside]).toEqual([String(off), expect.stringContaining(`(${Math.round(((of - off) / of) * 1000) / 10}%)`)])
    // Each layer card is its Connected and its Standard; the columns add up to the SDK card too.
    for (const c of layers) {
      const { good: k, of: o } = c.gauge!, cs = part(c.main.aside!, 'Connected'), ss = part(c.main.aside!, 'Standard')
      expect([cs[0]! + ss[0]!, cs[1]! + ss[1]!]).toEqual([k, o])
    }
    const conn = part(sdk.main.aside!, 'Connected'), std = part(sdk.main.aside!, 'Standard')
    expect([conn[0]! + std[0]!, conn[1]! + std[1]!]).toEqual(sum)
    const rules = sdkRulesBlock('sdk-rules', parseBriefHash('#brief?b=sdk-rules'), src, now).card!
    expect(counts(rules.main.aside!)).toEqual(std)
    expect(rules.main.value).toBe(`${Math.round((std[0]! / std[1]!) * 1000) / 10}%`)
    // The bar splits the same places: what keeps it, then what does not by effort.
    const parts = (sdk.chart as { parts: { value: number }[] }).parts
    expect(parts.reduce((n, p) => n + p.value, 0)).toBe(of)
  })

  it('breaks the widget standard down by clause once its places are read, the clauses adding up to its reading', () => {
    const place = (target: string) => ({ repo: 'bifrost-platform', file: 'console/ui-blocks.json', line: 1, target, owner: 'ui' })
    const extra: Extra = { ...lists, alignmentPlaces: { ok: true, data: { ok: true, places: [place('8-5-ci-brief/ci-runs: tab'), place('8-5-ci-brief/ci-flaky: own-card'), place('11-station/desk: own-card')], count: 3, truncated: false } } }
    const std = { ...scan('block_standard', 3), labels: { of: '14', rule: '2' } }
    const card = sdkLayerBlock('sdk-conclusion', spec, sources([std, ...calls], extra), now).card!
    const rows = card.table!.rows.map(r => r.cells.map(c => c.text))
    expect(rows.slice(0, 2).map(r => r.slice(0, 3))).toEqual([['Blocks own-card', '2 of 2 blocks · 100%', 'Build'], ['Blocks tab', '1 of 2 blocks · 50%', 'Quick']])
    expect(rows[0]![3]).toBe('11-station 1 · 8-5-ci-brief 1')
    // Places that do not add up to the reading (a truncated list) leave it one line, never a guessed split.
    const short = sdkLayerBlock('sdk-conclusion', spec, sources([{ ...std, value: 5 }, ...calls], extra), now).card!
    expect(short.table!.rows[0]!.cells.slice(0, 2).map(c => c.text)).toEqual(['Blocks widget standard', '5 of 14 clause checks · 35.7%'])
  })

  // 2026-12-08 evening, the Owner on PROD's card: a bare 720 summed lines, imports and blocks. Counts from the old scan
  // (RULE 1, lines) have no total: no sum and no share, each said as the old scan's.
  it('adds nothing up while the counts have no total, and says which come from the old scan', () => {
    const old = (name: string, value: number) => ({ ...scan(name, value), labels: { rule: '1' } })
    const card = sdkLayerBlock('sdk-conclusion', spec, sources([old('api_direct', 395), old('api_imports', 272), scan('layer_unset', 53), ...calls], lists), now).card!
    expect(card.main).toMatchObject({ value: '–', unit: 'places off the design' })
    expect(card.main.aside).toBe('no check with its total yet: the next daily scan sends each total · 3 sent no total · 20 not measured (unknown to the platform)')
    expect(card.chart).toBeNull()
    expect(card.table!.rows.slice(0, 3).map(r => r.cells[1]!.text)).toEqual(['395 places · old scan, no total', '272 places · old scan, no total', '53 · no total sent'])
  })

  it('before the first scan the gap is not measured, never 0, and says when it reads first', () => {
    const waiting = GRID.flatMap(l => l.wired.map(c => scan(c.reading.replace('law_scan_ui_', ''), null)))
    const card = sdkLayerBlock('sdk-conclusion', spec, sources([...waiting, ...calls], lists), now).card!
    expect(card).toMatchObject({ state: 'watch', main: { value: '–', unit: 'places off the design', aside: 'no check with its total yet: the next daily scan sends each total · 23 not measured (due Dec 9)' } })
    expect(card.chart).toBeNull()
    expect(card.table!.rows.map(r => r.cells.slice(0, 2).map(c => c.text))).toEqual([['23 checks not measured', 'due Dec 9']])
    expect(card.exceptions).toEqual([])
  })

  // 2026-12-09, the Owner: the page has to show and score whether the code is reused and whether it is worked out behind
  // the API (sdk-widget-shell/I43): the Code layer, from the daily scan and the map's structure standard.
  it('the Code layer scores copies, the page\'s own sums and the domains\' walls, and asks no use', () => {
    const b = sdkLayerBlock('sdk-layer-code', spec, sources(local(), { ...lists, ...map }), now)
    expect(b.card!.main).toMatchObject({ value: `${Math.round(1000 - 423 / 2498 * 1000) / 10}%`, unit: 'keep the design' })
    expect(b.card!.scope).toBe('SDK layer 5 of 5 · Console and Go files, the domains of the map')
    expect(b.rows.filter(r => r[0]!.head).map(r => r[0]!.text.split(':')[0])).toEqual(['Connected', 'Standard'])
    // A line for each thing asked, the worst first, so the three answers are not one number.
    expect(b.card!.table!.rows.map(r => r.cells.slice(0, 4).map(c => c.text))).toEqual([
      ['Worked out behind the API', '0 of 39', '0%', 'worked out on the page 39'],
      ['Written once', '1728 of 2105', '82.1%', 'Go files copied 289 · Console files copied 88'],
      ['Domains keep to themselves', '347 of 354', '98%', "another domain's tables 5 · imports past a contract 2"]])
    const tables = b.rows.find(r => /tables are read/.test(r[0]!.text))!
    expect(tables.map(c => c.text).join(' | ')).toContain('map_standard_s12 | a platform reading | tested · sees all')
    // The map not read: its three checks say why and are in no sum.
    const without = sdkLayerBlock('sdk-layer-code', spec, sources(local(), lists), now)
    expect(without.card!.main.aside).toContain('3 not in the sum')
  })

  it('a layer page asks its question, then three sections: the checks, the rules, the uses', () => {
    const b = sdkLayerBlock('sdk-layer-blocks', spec, sources([scan('widgets_outside', 143, 242), scan('trade_widgets', null), scan('layer_unset', 23, 102), { name: 'brief_block_reads', value: 4, labels: { block: UI_BLOCKS[0]!.id } } as Reading]), now)
    expect(b.lead).toBe('Is what is drawn a registered block? It has registered blocks, Console and Trade widgets.')
    expect(b.rows.filter(r => r[0]!.head).map(r => r[0]!.text.split(':')[0])).toEqual(['Connected', 'Standard', 'Used'])
    expect(b.rows[1]!.map(c => c.text)).toEqual(['Console widgets registered', 'law_scan_ui_widgets_outside', 'on main since Dec 8', 'tested · blind: <OpsSection> only', '99 of 242 (41%)', '143 drawn outside the registry', 'not known'])
    expect(b.rows[2]![4]!.text).toBe('first reading Dec 9')
    // The card leads with the gaps measured, and says what is not measured and how many probes are shown right; the two
    // widget probes are blind to widgets drawn another way, so not right.
    // The card is the layer's row of the book: its Connected and its Standard checks that sent a total.
    expect(b.card).toMatchObject({ state: 'watch', gauge: { good: 178, of: 344 }, main: { value: '51.7%', grade: 'Poor', unit: 'keep the design', aside: 'Connected 99 of 242 · Standard 79 of 102 · 5 not in the sum' } })
  })

  it('a layer nothing measures says so in its section, and a failed read says why', () => {
    const b = sdkLayerBlock('sdk-layer-sources', spec, sources([scan('events_unseen', null)]), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '–', unit: 'keep the design', aside: 'not measured yet · due Dec 9 · 3 probes · 2 right' } })
    expect(b.rows.find(r => r[0]!.text === 'event types happened on PROD')!.slice(1, 5).map(c => c.text)).toEqual(['bus_events', 'unknown to the platform', 'tested · sees all', 'not measured'])
    expect(b.rows.map(r => r[0]!.text)).toContain('Every event type the code declares is in the register')
    const failed = sdkLayerBlock('sdk-layer-reads', spec, sources(null), now)
    expect(failed).toMatchObject({ rows: [], empty: 'readings not read: readings: HTTP 502' })
  })

  // 2026-12-08, the Owner on the layer cards: a probe is believed in order, it exists, it is right, then what it
  // measured; a number from a probe not shown right, or from another rule version, is no proof.
  it('lays out each probe of a layer as has, right, measured, in that order', () => {
    const off = (count: number): Extra => ({ capabilities: { ok: true, data: { off_map: { routes: { measured: true, count } } } as never } })
    const rows = (b: ReturnType<typeof sdkLayerBlock>) => Object.fromEntries(b.card!.table!.rows.map(r => [r.id, r.cells.slice(2).map(c => [c.text, c.mark])]))
    const reads = rows(sdkLayerBlock('sdk-layer-reads', spec, sources([scan('routes_no_block', null), scan('readings_no_block', 36, 107), scan('api_direct', 395), scan('api_imports', null)], off(0)), now))
    expect(reads.law_scan_ui_routes_no_block).toEqual([['on main since Dec 8', 'done'], ['tested · sees all (map: 0 off contracts)', 'done'], ['due Dec 9', 'none']])
    expect(reads.law_scan_ui_readings_no_block![2]).toEqual(['36', 'done'])
    // The map counting routes no contract has: the route probes miss them, so they are not right.
    expect(rows(sdkLayerBlock('sdk-layer-reads', spec, sources([scan('routes_no_block', null)], off(3)), now)).law_scan_ui_routes_no_block![1]).toEqual(['tested · misses 3 routes off contracts', 'idle'])
    // A blind spot is said, and the probe is not right whatever it reads.
    expect(rows(sdkLayerBlock('sdk-layer-sources', spec, sources([scan('events_unseen', 44, 54)]), now)).law_scan_ui_events_unseen![1]![1]).toBe('done')
    // A record under another rule version: the probe drifted.
    const drifted = { ...scan('api_direct', 395), labels: { rule: '1' } }
    const page = sdkLayerBlock('sdk-layer-reads', spec, sources([drifted]), now)
    expect(page.rows.find(r => r[1]?.text === 'law_scan_ui_api_direct')!.slice(2, 5).map(c => c.text)).toEqual(['on main since Dec 5', 'tested · sees all', '395 · probe drifted: rule 1, main has 2'])
    // 2026-12-09, the Owner on the card: two old scans read as "2 of 2" measured; a number in no sum is not measured.
    // On the card, Standard and Used are a row each, their probes counted step by step.
    expect(page.card!.table!.rows.find(r => r.id === 'q-Standard')!.cells.slice(1).map(c => c.text)).toEqual(['2 probes', '1 of 2', '2 of 2', '0 of 2'])
    // A name the readout does not know: no probe as far as the platform goes.
    expect(rows(sdkLayerBlock('sdk-layer-reads', spec, sources([]), now)).law_scan_ui_routes_no_block![0]).toEqual(['unknown to the platform', 'idle'])
  })

  // 2026-12-09, the Owner on PROD's page: a cell with no probe gives no number however long one waits. Every layer is
  // asked its Used from a record the system keeps: the bus's events by type, the map's calls by route.
  it('has a probe in every cell, and reads the uses of events and routes from the bus and the map', () => {
    const route = (path: string, calls: number, method = 'GET') => ({ domain: 'd', method, path, calls, calls_measured: true })
    const caps: Extra = { capabilities: { ok: true, data: { off_map: { routes: { measured: true, count: 0 } }, lines: [
      { seat: 'a', domains: [], counts: {}, routes: [route('/a', 3), route('/b', 0), route('/w', 0, 'POST')], events: [{ domain: 'd', type: 'x.y.z' }, { domain: 'd', type: 'x.y.q' }] },
      { seat: 'b', domains: [], counts: {}, routes: [route('/a', 3)], events: [{ domain: 'd', type: 'x.y.z' }] },
    ] } as never } }
    const bus = (type: string, env: string, value: number) => ({ name: 'bus_events', value, labels: { type, env }, definition: { version: '2' } }) as Reading
    for (const l of GRID) expect(sdkLayerBlock(l.id, spec, sources([], caps), now).card!.table!.rows.flatMap(r => r.cells.map(c => c.text)), l.id).not.toContain('no probe')
    const used = (id: 'sdk-layer-sources' | 'sdk-layer-reads', extra: Extra) => sdkLayerBlock(id, spec, sources([bus('x.y.z', 'prod', 4), bus('x.y.q', 'stg', 9)], extra), now).rows.at(-1)!.slice(4).map(c => c.text)
    // A type only STG's bus carried did not happen on PROD; a route two lines sit counts once, and only GET counts.
    expect(used('sdk-layer-sources', caps)).toEqual(['1 of 2 (50%)', '1 did not happen', 'x.y.q'])
    expect(used('sdk-layer-reads', caps)).toEqual(['1 of 2 (50%)', '1 not called', 'GET /b'])
    expect(used('sdk-layer-reads', { capabilities: { ok: true, data: { lines: [], calls_measured: false, calls_unmeasured: 'prometheus down' } as never } })[0]).toBe('not measured')
    expect(used('sdk-layer-reads', {})[0]).toBe('not measured')
  })

  // 2026-12-08, the Owner: whether there is a probe and whether it has measured are two questions; a probe that stays
  // quiet past its day must not read as a wait.
  it('tells a probe that has not measured yet from one that is silent or unknown to the platform', () => {
    const at = (iso: string) => sdkLayerBlock('sdk-layer-sources', spec, sources([scan('events_unseen', null)]), Date.parse(iso)).card!.say
    expect(at('2026-12-09T05:00:00Z')).toContain('probe ready · first reading Dec 9')
    expect(at('2026-12-11T12:00:00Z')).toContain('probe silent: due Dec 9')
    const unknown = sdkLayerBlock('sdk-layer-sources', spec, sources([{ name: 'law_scan_ui_events_unseen', value: null } as Reading]), now)
    expect(unknown.card!.say).toContain('probe unknown to the platform')
    const waiting = GRID.flatMap(l => l.wired.map(c => scan(c.reading.replace('law_scan_ui_', ''), null)))
    expect(sdkLayerBlock('sdk-conclusion', spec, sources(waiting, lists), Date.parse('2026-12-11T12:00:00Z')).card!.main.aside).toBe('no check with its total yet: the next daily scan sends each total · 23 not measured (silent: due Dec 9)')
  })

  // 2026-12-08: every cell of a layer's row opens that layer, the Standard one too (its Standard section); a rule's probe
  // with no number says when it is due, like a check's.
  it('opens the layer from every cell of its row, and a rule probe says when it reads first', () => {
    const at = Date.parse('2026-12-09T05:00:00Z')
    const b = sdkLayerBlock('sdk-conclusion', spec, sources([scan('block_standard', null)], lists), at)
    const blocks = b.rows.find(r => r[0]!.text === 'Blocks')!
    // Layer, Connected, Standard (two columns wide), Used.
    expect(blocks.slice(1).map(c => c.href)).toEqual(Array(3).fill(blocks[0]!.href))
    expect(blocks[2]!.text).toContain('1 due')
  })

  it('says whose each gap is from its places: the ref first, the file owner for widgets, never a guess', () => {
    const routes = GRID[1]!.wired[0]!
    const places = (ps: object[]) => ({ ok: true as const, count: ps.length, truncated: false, places: ps.map(p => ({ repo: 'bifrost-platform', file: 'config/domain-ownership.json', line: 1, target: 'route-no-block', owner: 'catalog', ...p })) })
    expect(gapsByLine(routes, places([{ ref: 'foundation: GET /a' }, { ref: 'foundation: GET /b' }, { ref: 'delivery: GET /c' }])).by).toEqual([['foundation', 2], ['delivery', 1]])
    // Without the ref the file's owner would name the contract file's domain for every route: said, not guessed.
    expect(gapsByLine(routes, places([{}])).by).toEqual([])
    const widgets = GRID[2]!.wired[0]!
    expect(gapsByLine(widgets, places([{ owner: 'plan' }, { owner: 'plan,ui' }, { owner: 'tenant' }])).by).toEqual([['plan', 2], ['tenant', 1]])
  })

  // The Owner's order step 3 (12-08): the business domains with no summary show on the SDK page; each builds its own.
  it('names the business domains with no summary of their own', () => {
    expect(businessGap([])).toEqual({ summaries: 0, without: ['Trade', 'Research'] })
    expect(businessGap([{ id: 'trade', name: 'Trade', owner: 'trade', group: 'domain' }, { id: 'ci', name: 'CI', owner: 'ui', group: 'interface' }])).toEqual({ summaries: 1, without: ['Research'] })
    expect(sdkLayerBlock('sdk-conclusion', spec, sources(allChecks(0)), now).card!.side!.at(-1)).toBe('Business domains: 0 summaries; Trade, Research have none (each domain builds its own)')
  })
})
