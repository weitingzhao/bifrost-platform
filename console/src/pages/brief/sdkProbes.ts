/*
 * The SDK's probes (Owner 12-08: whether there is a probe and whether it has measured are two questions). Every
 * law_scan_ui_* reading the SDK page shows, with the Chicago day its scan landed on main (scripts/ui-blocks/scan.py,
 * git log -S on origin/main). A probe that landed on day D runs in the daily laws-checkup at 00:30 CT of D+1; the
 * readout counts whole Chicago days, so its first number shows once D+1 has ended (D+2 00:00 CT). Precedent: the
 * probes of 12-05 (ui_api_direct and five more) read first for the day of 12-06.
 */

import type { BriefSources, Reading } from './briefCells'
import { CT_DAY } from './briefKit'

export const PROBE_SINCE: Record<string, string> = {
  law_scan_ui_api_direct: '2026-12-05', law_scan_ui_api_imports: '2026-12-05', law_scan_ui_skill_ungenerated: '2026-12-05',
  law_scan_ui_layer_unset: '2026-12-05', law_scan_ui_layer_inverted: '2026-12-05', law_scan_ui_layer_order: '2026-12-05',
  law_scan_ui_hardcoded_ids: '2026-12-06',
  law_scan_ui_block_lacks: '2026-12-08', law_scan_ui_block_asks_guessed: '2026-12-08',
  law_scan_ui_widgets_outside: '2026-12-08', law_scan_ui_trade_widgets: '2026-12-08', law_scan_ui_routes_no_block: '2026-12-08',
  law_scan_ui_events_unseen: '2026-12-08', law_scan_ui_readings_no_block: '2026-12-08', law_scan_ui_routes_no_tool: '2026-12-08',
  law_scan_ui_blocks_no_summary: '2026-12-08', law_scan_ui_skills_dangling: '2026-12-08',
}

/**
 * Whether there is a probe, and whether it has measured: two questions, never one "not measured" (Owner 12-08).
 *   read      the probe sent a record; the number is its own
 *   waiting   the probe is on main and the platform knows its name, no record yet: the daily job (laws-checkup,
 *             06:30 UTC, 00:30 CT) runs it the night after it landed, and the readout, which counts whole Chicago
 *             days, shows that record the day after: first is that day
 *   silent    first has passed by six hours with no record: the job or the scan failed, a fault, not a wait
 *   unknown   the platform's readout does not know the name: the probe's records would be refused
 */
export type ProbeState = 'read' | 'waiting' | 'silent' | 'unknown'
export type Probe = { state: ProbeState; first: number | null }
const DAY = 86_400_000
/** The first day the readout can show a probe that landed on `since` (CST: Dec is UTC-6). */
export const firstReading = (since: string) => Date.parse(`${since}T00:00:00-06:00`) + 2 * DAY
export function probeOf(rows: Reading[], since: string | undefined, now: number): Probe {
  if (rows.some(r => r.value != null)) return { state: 'read', first: null }
  if (!rows.length || !rows.some(r => r.definition)) return { state: 'unknown', first: null }
  const first = since ? firstReading(since) : null
  return { state: first != null && now > first + DAY / 4 ? 'silent' : 'waiting', first }
}

/** A probe that has not measured, in words: when its first reading is due, or that it is silent, or unknown. */
export function probeText(p: Probe): string {
  const day = p.first != null ? CT_DAY.format(new Date(p.first)) : null
  if (p.state === 'silent') return `probe silent: due ${day}`
  if (p.state === 'unknown') return 'probe unknown to the platform'
  return day ? `probe ready · first reading ${day}` : 'probe ready · no record yet'
}



/*
 * A probe is believed in three steps, in this order (Owner 12-08): it exists, it is right, then what it measured.
 *   Has       on main since a day, and the platform's readout knows its name (its records are not refused)
 *   Right     it counts the right thing: a test of it, with a case it must find (a probe that finds nothing fails;
 *             each scan.py probe was broken on 12-08 to return nothing and its test failed), and it sees the whole of
 *             what it counts: every one of them (the list it reads is the register itself), or checked against the
 *             map (routes in the code with no contract: GET /api/v1/catalog/capabilities off_map.routes), or a blind
 *             spot said in words
 *   Measured  its number, or when it is due; once read, a record under another rule version or from another
 *             checkout than the platform's says the probe drifted
 * A probe that is not right is shown so, whatever it measured.
 */
const T_LAYERS = 'scripts/ui-blocks/test_scan_layers.py'
const T_PROBES = 'scripts/ui-blocks/test_scan_probes.py'
const T_DIRECT = 'scripts/ui-blocks/test_scan_direct.py'
/** How a probe is shown to see the whole: it reads the register itself; the map's off-contract routes are 0; a test
 *  holds the register against the code (checked: the test and what it compares); or a blind spot said in words. */
export type Population = 'whole' | 'map-routes' | { checked: string; by: string } | { blind: string; why: string }
export type ProbeMeta = { test: string; ci: boolean; looks: string; population: Population }
/** scan.py's rule version (RULE): a record under another one was counted by another probe. */
export const SCAN_RULE = '2'
export const PROBE_META: Record<string, ProbeMeta> = {
  law_scan_ui_events_unseen: { test: `${T_LAYERS}::test_events_whose_ref_no_block_reads`, ci: false, looks: 'event types of api/internal/bus/registry/rocket.yaml', population: { checked: 'code: 0 types off rocket.yaml', by: `${T_PROBES}::test_the_platform_declares_no_event_type_off_the_register: every bus event type the Go code declares in a *Type* constant is in rocket.yaml; a type built at run time is not checked` } },
  law_scan_ui_routes_no_block: { test: `${T_PROBES}::test_routes_no_block_reads`, ci: false, looks: 'GET routes of the contracts (config/domain-ownership.json), liveness left out', population: 'map-routes' },
  law_scan_ui_readings_no_block: { test: `${T_LAYERS}::test_readings_no_block_names`, ci: false, looks: "reading names of evalreadings.go's list, the list the readout serves", population: 'whole' },
  law_scan_ui_widgets_outside: { test: `${T_PROBES}::test_sections_drawn_outside_the_registry`, ci: false, looks: '<OpsSection> drawn in console/src, tests left out', population: { blind: '<OpsSection> only', why: 'a Console widget drawn another way is not counted' } },
  law_scan_ui_trade_widgets: { test: `${T_PROBES}::test_trade_panels`, ci: false, looks: '<SectionPanel> drawn in bifrost-trade-frontend src', population: { blind: '<SectionPanel> only', why: 'a Trade panel drawn another way is not counted' } },
  law_scan_ui_blocks_no_summary: { test: `${T_LAYERS}::test_brief_blocks_no_preset_shows`, ci: false, looks: 'brief blocks of console/ui-blocks.json against its presets', population: 'whole' },
  law_scan_ui_routes_no_tool: { test: `${T_LAYERS}::test_routes_no_tool_calls`, ci: false, looks: 'GET routes of the contracts against the routes of api/internal/mcp/tools.json', population: 'map-routes' },
  law_scan_ui_skills_dangling: { test: `${T_LAYERS}::test_skill_addresses_naming_nothing`, ci: false, looks: 'block addresses written in every skill of agent-config/claude/skills', population: 'whole' },
  law_scan_ui_api_direct: { test: `${T_DIRECT}::test_comments_and_the_test_helpers_are_left_out`, ci: false, looks: 'code lines of console/src and bifrost-ui src', population: 'whole' },
  law_scan_ui_api_imports: { test: `${T_PROBES}::test_api_imports_of_clients_but_the_engine`, ci: false, looks: 'imports of console/src', population: 'whole' },
  law_scan_ui_layer_unset: { test: `${T_PROBES}::test_layer_unset_inverted_and_out_of_order`, ci: false, looks: 'blocks of console/ui-blocks.json', population: 'whole' },
  law_scan_ui_layer_inverted: { test: `${T_PROBES}::test_layer_unset_inverted_and_out_of_order`, ci: false, looks: 'blocks of console/ui-blocks.json', population: 'whole' },
  law_scan_ui_layer_order: { test: `${T_PROBES}::test_layer_unset_inverted_and_out_of_order`, ci: false, looks: 'products of console/ui-blocks.json', population: 'whole' },
  law_scan_ui_hardcoded_ids: { test: `${T_PROBES}::test_hardcoded_seat_and_entry_ids`, ci: false, looks: 'string literals of console/src and bifrost-ui src against seats.yaml', population: 'whole' },
  law_scan_ui_block_lacks: { test: `${T_PROBES}::test_block_lacks_a_part_and_asks_guessed`, ci: false, looks: 'blocks of console/ui-blocks.json', population: 'whole' },
  law_scan_ui_block_asks_guessed: { test: `${T_PROBES}::test_block_lacks_a_part_and_asks_guessed`, ci: false, looks: 'blocks of console/ui-blocks.json', population: 'whole' },
  law_scan_ui_skill_ungenerated: { test: `${T_PROBES}::test_skill_rows_naming_a_block_by_hand`, ci: false, looks: 'lines of every skill of agent-config/claude/skills', population: 'whole' },
  brief_block_reads: { test: 'api/internal/httpmetrics/views_test.go::TestViewsCountBlocksAndPages', ci: true, looks: 'reads of each block, every harness (platform-api counter)', population: 'whole' },
  mcp_tool_calls: { test: 'api/internal/evalreadings/mcp_test.go::TestMCPToolReadings', ci: true, looks: 'calls of every MCP tool', population: 'whole' },
  skill_calls: { test: 'api/internal/evalreadings/skills_test.go::TestSkillCallReadings', ci: true, looks: 'runs of every skill', population: 'whole' },
}

export type Step = { ok: boolean | null; text: string; title?: string }
export type Ladder = { reading: string; has: Step; right: Step; measured: Step & { value: number | null } }

const day = (d: string) => CT_DAY.format(new Date(`${d}T12:00:00-06:00`))
const testName = (t: string) => t.split('::')[1] ?? t

/** The three steps of one probe, from its readout rows and, for the route probes, the map. */
export function ladderOf(reading: string, rows: Reading[], src: BriefSources, now: number): Ladder {
  const meta = PROBE_META[reading]
  const since = PROBE_SINCE[reading]
  const known = rows.some(r => r.definition)
  const has: Step = known
    ? { ok: true, text: since ? `on main since ${day(since)}` : 'a platform reading', title: `${reading}: the readout knows it (definition ${rows.find(r => r.definition)?.definition?.version ?? '?'})` }
    : { ok: false, text: 'unknown to the platform', title: `${reading}: the readout serves no definition, so its records would be refused` }
  let right: Step
  if (!meta) right = { ok: false, text: 'no test named', title: 'nothing shows it counts the right thing' }
  else {
    const caps = src.capabilities?.ok ? src.capabilities.data.off_map?.routes : undefined
    const sees = meta.population === 'whole' ? { ok: true, text: 'sees all' }
      : meta.population === 'map-routes'
        ? caps?.measured ? { ok: caps.count === 0, text: caps.count === 0 ? 'sees all (map: 0 off contracts)' : `misses ${caps.count} routes off contracts` } : { ok: null, text: 'whole not checked: the map not read' }
        : 'checked' in meta.population ? { ok: true, text: `sees all (${meta.population.checked})`, why: meta.population.by }
        : { ok: false, text: `blind: ${meta.population.blind}`, why: meta.population.why }
    right = { ok: sees.ok === true ? true : sees.ok === false ? false : null, text: `tested · ${sees.text}`,
      title: `${meta.looks}.${'why' in sees && sees.why ? ` ${'checked' in (meta.population as object) ? 'Whole' : 'Blind'}: ${sees.why}.` : ''} Test: ${meta.test} (a case it must find)${meta.ci ? '; CI runs it' : '; CI does not run it yet'}` }
  }
  const valued = rows.filter(r => r.value != null)
  const probe = probeOf(rows, since, now)
  let measured: Ladder['measured']
  if (valued.length) {
    const value = valued.reduce((n, r) => n + (r.value ?? 0), 0)
    const rule = valued.find(r => r.labels?.rule && r.labels.rule !== SCAN_RULE)?.labels?.rule
    const stale = valued.find(r => r.labels?.stale)?.labels?.stale
    measured = rule ? { ok: false, value, text: `${value} · probe drifted: rule ${rule}, main has ${SCAN_RULE}` }
      : stale ? { ok: false, value, text: `${value} · read another checkout (${stale})` }
      : { ok: true, value, text: String(Math.round(value)) }
  } else measured = { ok: probe.state === 'waiting' ? null : false, value: null, text: dueText(probe) }
  return { reading, has, right, measured }
}

/** The ladder of many probes, counted: how many exist, how many are right, how many measured. */
export function ladderCount(ls: Ladder[]): { has: number; right: number; measured: number; of: number } {
  return { of: ls.length, has: ls.filter(l => l.has.ok).length, right: ls.filter(l => l.right.ok).length, measured: ls.filter(l => l.measured.value != null).length }
}

export const testOf = (reading: string) => (PROBE_META[reading] ? testName(PROBE_META[reading]!.test) : null)

/** A probe with no number, in the fewest words: when it is due, since when it is silent, or unknown. */
export function dueText(p: Probe): string {
  const d = p.first != null ? CT_DAY.format(new Date(p.first)) : null
  return p.state === 'silent' ? `silent: due ${d}` : p.state === 'unknown' ? 'unknown to the platform' : d ? `due ${d}` : 'no record yet'
}
