import { describe, expect, it } from 'vitest'
import { businessGap, sdkLayerBlock } from '../sdkLayerBlocks'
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

describe('the SDK frame: four layers, three questions', () => {
  // 2026-12-08 evening, the Owner: the SDK page did not say at a glance how much drifts, how much is to align and how
  // big the gap is. The conclusion's headline is that gap, in three areas that add up; the layers stay on the page.
  it('the conclusion says how far the system is from the design: drift, to align, not covered, adding up', () => {
    const align = { name: 'law_scan_ui_block_standard', value: 147, prev: 160, labels: { of: '612' } } as Reading
    const b = sdkLayerBlock('sdk-conclusion', spec, sources([...allChecks(0).map((x, i) => (i === 0 ? { ...x, value: 3 } : x)), scan('api_direct', 199), align, ...calls], lists), now)
    const t = b.card!.table!
    expect(t.columns).toEqual(['Off the design', 'Now', 'Before', 'Biggest'])
    expect(t.rows.map(r => r.cells[0]!.text)).toEqual(['Drift', 'To align', 'Not covered'])
    expect(t.rows[1]!.cells.slice(1, 3).map(c => c.text)).toEqual(['147', '13 fewer'])
    expect(t.rows[1]!.cells[3]!.text).toBe('147 misses of 612 checks · by line on Standard alignment')
    expect(t.rows[2]!.cells[1]!.text).toBe('3')
    expect(t.rows[2]!.cells[3]!.text).toBe('3 of 10 event types · no block sees')
    // Drift sums the rules measured and says how many are not yet.
    expect(t.rows[0]!.cells[1]!.text).toMatch(/^199 · \d+ not measured$/)
    expect(b.card).toMatchObject({ size: 'hero', state: 'watch', main: { value: String(199 + 147 + 3), unit: 'off the design' } })
    expect(b.card!.say).toMatch(/^Drift 199 · To align 147 · Not covered 3\. 3 of 4 layers connected\.$/)
    expect(b.card!.exceptions.map(e => e.text)).toEqual(['199 lines', '147 misses of 612 checks', '3 of 10 event types'])
    // The page under the card keeps the frame: a row a layer, a column a question.
    expect(b.columns).toEqual(['Layer', 'Has', 'Connected', 'Standard', 'Used'])
    expect(b.rows.map(r => r[0]!.text)).toEqual(['Sources', 'Reads', 'Blocks', 'Assembly'])
    expect(b.rows[0]!.slice(2).map(c => c.text)).toEqual(['70% events', 'no rule, no probe', 'no probe'])
  })

  it('before the first scan the gap is not measured, never 0, and says when it reads first', () => {
    const waiting = GRID.flatMap(l => l.wired.map(c => scan(c.reading.replace('law_scan_ui_', ''), null)))
    const card = sdkLayerBlock('sdk-conclusion', spec, sources([...waiting, ...calls], lists), now).card!
    expect(card).toMatchObject({ state: 'watch', main: { value: '–', unit: 'off the design', aside: 'not measured yet · due Dec 10' } })
    expect(card.table!.rows.map(r => r.cells[1]!.text)).toEqual(Array(3).fill('not measured · due Dec 10'))
    expect(card.table!.rows.map(r => r.cells[1]!.mark)).toEqual(['none', 'none', 'none'])
    expect(card.exceptions).toEqual([])
  })

  it('a layer page asks its question, then three sections: the checks, the rules, the uses', () => {
    const b = sdkLayerBlock('sdk-layer-blocks', spec, sources([scan('widgets_outside', 143, 242), scan('trade_widgets', null), scan('block_lacks', 23), { name: 'brief_block_reads', value: 4, labels: { block: UI_BLOCKS[0]!.id } } as Reading]), now)
    expect(b.lead).toBe('Is what is drawn a registered block? It has registered blocks, Console and Trade widgets.')
    expect(b.rows.filter(r => r[0]!.head).map(r => r[0]!.text.split(':')[0])).toEqual(['Connected', 'Standard', 'Used'])
    expect(b.rows[1]!.map(c => c.text)).toEqual(['Console widgets registered', 'law_scan_ui_widgets_outside', 'on main since Dec 8', 'tested · blind: <OpsSection> only', '99 of 242 (41%)', '143 drawn outside the registry', 'not known'])
    expect(b.rows[2]![4]!.text).toBe('first reading Dec 10')
    // The card leads with the gaps measured, and says what is not measured and how many probes are shown right; the two
    // widget probes are blind to widgets drawn another way, so not right.
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '143', unit: 'gaps', aside: '1 of 2 checks not measured · 9 probes · 7 right' } })
  })

  it('a layer nothing measures says so in its section, and a failed read says why', () => {
    const b = sdkLayerBlock('sdk-layer-sources', spec, sources([scan('events_unseen', null)]), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '–', unit: 'gaps', aside: 'not measured yet · due Dec 10 · 1 probe, 1 right' } })
    expect(b.rows.find(r => r[0]!.text === 'whether event types are used')![1]!.text).toBe('no probe')
    expect(b.rows.map(r => r[0]!.text)).toContain('no SDK rule is written for sources yet')
    const failed = sdkLayerBlock('sdk-layer-reads', spec, sources(null), now)
    expect(failed).toMatchObject({ rows: [], empty: 'readings not read: readings: HTTP 502' })
  })

  // 2026-12-08, the Owner on the layer cards: a probe is believed in order, it exists, it is right, then what it
  // measured; a number from a probe not shown right, or from another rule version, is no proof.
  it('lays out each probe of a layer as has, right, measured, in that order', () => {
    const off = (count: number): Extra => ({ capabilities: { ok: true, data: { off_map: { routes: { measured: true, count } } } as never } })
    const rows = (b: ReturnType<typeof sdkLayerBlock>) => Object.fromEntries(b.card!.table!.rows.map(r => [r.id, r.cells.slice(2).map(c => [c.text, c.mark])]))
    const reads = rows(sdkLayerBlock('sdk-layer-reads', spec, sources([scan('routes_no_block', null), scan('readings_no_block', 36, 107), scan('api_direct', 395), scan('api_imports', null)], off(0)), now))
    expect(reads.law_scan_ui_routes_no_block).toEqual([['on main since Dec 8', 'done'], ['tested · sees all (map: 0 off contracts)', 'done'], ['due Dec 10', 'none']])
    expect(reads.law_scan_ui_readings_no_block![2]).toEqual(['36', 'done'])
    // The map counting routes no contract has: the route probes miss them, so they are not right.
    expect(rows(sdkLayerBlock('sdk-layer-reads', spec, sources([scan('routes_no_block', null)], off(3)), now)).law_scan_ui_routes_no_block![1]).toEqual(['tested · misses 3 routes off contracts', 'idle'])
    // A blind spot is said, and the probe is not right whatever it reads.
    expect(rows(sdkLayerBlock('sdk-layer-sources', spec, sources([scan('events_unseen', 44, 54)]), now)).law_scan_ui_events_unseen![1]![1]).toBe('done')
    // A record under another rule version: the probe drifted.
    const drifted = { ...scan('api_direct', 395), labels: { rule: '2' } }
    const page = sdkLayerBlock('sdk-layer-reads', spec, sources([drifted]), now)
    expect(page.rows.find(r => r[1]?.text === 'law_scan_ui_api_direct')!.slice(2, 5).map(c => c.text)).toEqual(['on main since Dec 5', 'tested · sees all', '395 · probe drifted: rule 2, main has 1'])
    // On the card, Standard and Used are a row each, their probes counted step by step.
    expect(page.card!.table!.rows.find(r => r.id === 'q-Standard')!.cells.slice(1).map(c => c.text)).toEqual(['2 probes', '1 of 2', '2 of 2', '1 of 2'])
    // A name the readout does not know: no probe as far as the platform goes.
    expect(rows(sdkLayerBlock('sdk-layer-reads', spec, sources([]), now)).law_scan_ui_routes_no_block![0]).toEqual(['unknown to the platform', 'idle'])
  })

  // 2026-12-08, the Owner: whether there is a probe and whether it has measured are two questions; a probe that stays
  // quiet past its day must not read as a wait.
  it('tells a probe that has not measured yet from one that is silent or unknown to the platform', () => {
    const at = (iso: string) => sdkLayerBlock('sdk-layer-sources', spec, sources([scan('events_unseen', null)]), Date.parse(iso)).card!.say
    expect(at('2026-12-09T05:00:00Z')).toContain('probe ready · first reading Dec 10')
    expect(at('2026-12-11T12:00:00Z')).toContain('probe silent: due Dec 10')
    const unknown = sdkLayerBlock('sdk-layer-sources', spec, sources([{ name: 'law_scan_ui_events_unseen', value: null } as Reading]), now)
    expect(unknown.card!.say).toContain('probe unknown to the platform')
    const waiting = GRID.flatMap(l => l.wired.map(c => scan(c.reading.replace('law_scan_ui_', ''), null)))
    expect(sdkLayerBlock('sdk-conclusion', spec, sources(waiting, lists), Date.parse('2026-12-11T12:00:00Z')).card!.main.aside).toBe('not measured yet · silent: due Dec 10')
  })

  // 2026-12-08: every cell of a layer's row opens that layer, the Standard one too (its Standard section); a rule's probe
  // with no number says when it is due, like a check's.
  it('opens the layer from every cell of its row, and a rule probe says when it reads first', () => {
    const at = Date.parse('2026-12-09T05:00:00Z')
    const b = sdkLayerBlock('sdk-conclusion', spec, sources([scan('block_lacks', null), scan('block_asks_guessed', null)], lists), at)
    const blocks = b.rows.find(r => r[0]!.text === 'Blocks')!
    expect(blocks.slice(2).map(c => c.href)).toEqual(Array(3).fill(blocks[0]!.href))
    expect(blocks[3]!.text).toContain('2 due')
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
