/*
 * The SDK's frame of judgement (Brief spec 5b): four layers, each asked the same three questions, so every number on
 * the SDK page says which layer it is of, which question it answers, what its denominator is and whose gap it is.
 *
 * Layers, the path a fact takes to be seen:
 *   Sources   what happens in the system: event types
 *   Reads     what the platform opens: GET routes, reading names
 *   Blocks    what is drawn: registered blocks, Console and Trade widgets
 *   Assembly  where a person or an agent reaches a block: summaries, MCP tools, skills
 * Questions:
 *   Connected  is what the layer has used by the layer above (have or lack: the hard count)
 *   Standard   does it follow the SDK's rules (drift; the rules and their guards are sdk-rules)
 *   Used       did anyone use it in the window (value)
 * Denominator: a thing is connected, a gap (it should be and is not, listed by the line it belongs to), or exempt (it
 * needs no consumer, with a registered reason). No exemption is registered yet, so every one counts: that is said on
 * the page. A layer is connected when every check of it reads 0 gaps.
 *
 * Every number is a reading's own (GET /api/v1/readings/evaluation; law_scan_ui_* from scripts/ui-blocks/scan.py, run
 * by the daily laws-checkup) or a list the platform serves (MCP tools, skills, the block registry). A cell nothing
 * measures says so, never 0 (LAW-8). This file only picks and lays out what was read (ZONE-2).
 */

import { UI_BLOCKS } from './blockRegistry'
import { type BriefSources, type Reading, failKind, plainReason, rowsOf } from './briefCells'
import { dueText, type Probe, PROBE_SINCE, probeOf, probeText } from './sdkProbes'
import { type Drift, type RuleLayer, SDK_RULE_LIST, driftsOf } from './sdkRulesBlock'
import type { ScanPlaces, ScanPlacesOne } from './scanPlaces'

export type QuestionId = 'wired' | 'rules' | 'used'
export const QUESTIONS: { id: QuestionId; name: string; asks: string }[] = [
  { id: 'wired', name: 'Connected', asks: 'is what the layer has used by the layer above' },
  { id: 'rules', name: 'Standard', asks: "does it follow the SDK's rules (drift)" },
  { id: 'used', name: 'Used', asks: 'did anyone use it in the window' },
]

export type GridLayerId = 'sdk-layer-sources' | 'sdk-layer-reads' | 'sdk-layer-blocks' | 'sdk-layer-assembly'

/** One check of Connected: the scan's reading (its value the gaps, its of label the total), its words, and where the
 *  line a gap belongs to is found: the place's ref ("foundation: GET …"), the file's owner, or nowhere. */
export type Check = { reading: string; short: string; what: string; wired: string; gap: string; by: 'ref' | 'file' | null; /** What clears one gap. */ fix: string }
/** One measure of Used: a reading counted by a label, over a list of everything there is. */
export type Use = { id: 'blocks' | 'tools' | 'skills'; short: string; what: string; used: string; idle: string; reading: string; label: string; href: string }
export type GridLayer = { id: GridLayerId; key: RuleLayer; layer: string; asks: string; has: string; wired: Check[]; used: Use[] }

const SERVICES_TOOLS = '#brief?b=services-tools'
const SERVICES_SKILLS = '#brief?b=services-skills'
const BRIEF_USE = '#brief?b=brief-use'

export const GRID: GridLayer[] = [
  { id: 'sdk-layer-sources', key: 'sources', layer: 'Sources', asks: 'Is what happens in the system seen?', has: 'event types', wired: [
    { reading: 'law_scan_ui_events_unseen', short: 'events', what: 'event types', wired: 'a block sees', gap: 'no block sees', by: 'ref', fix: 'A block shows the event type, or it is registered as needing none' },
  ], used: [] },
  { id: 'sdk-layer-reads', key: 'reads', layer: 'Reads', asks: 'Is what the platform opens read by a block?', has: 'GET routes, reading names', wired: [
    { reading: 'law_scan_ui_routes_no_block', short: 'routes', what: 'GET routes', wired: 'a block reads', gap: 'no block reads', by: 'ref', fix: 'A block reads the route, or it is registered as needing none' },
    { reading: 'law_scan_ui_readings_no_block', short: 'readings', what: 'reading names', wired: 'a block names', gap: 'no block names', by: null, fix: 'A block names the reading' },
  ], used: [] },
  { id: 'sdk-layer-blocks', key: 'blocks', layer: 'Blocks', asks: 'Is what is drawn a registered block?', has: 'registered blocks, Console and Trade widgets', wired: [
    { reading: 'law_scan_ui_widgets_outside', short: 'Console', what: 'Console widgets', wired: 'registered', gap: 'drawn outside the registry', by: 'file', fix: 'Register the section as a block in ui-blocks.json, or move it into one' },
    { reading: 'law_scan_ui_trade_widgets', short: 'Trade', what: 'Trade panels', wired: 'registered', gap: 'in no registry', by: 'file', fix: 'Register the panel as a block, or move it into one' },
  ], used: [
    { id: 'blocks', short: 'blocks', what: 'registered blocks', used: 'an agent read', idle: 'no agent read', reading: 'brief_block_reads', label: 'block', href: BRIEF_USE },
  ] },
  { id: 'sdk-layer-assembly', key: 'assembly', layer: 'Assembly', asks: 'Can a person or an agent reach each block and read?', has: 'summaries, MCP tools, skills', wired: [
    { reading: 'law_scan_ui_blocks_no_summary', short: 'blocks', what: 'brief blocks', wired: 'a summary shows', gap: 'in no summary', by: 'ref', fix: 'Put the block in a summary preset' },
    { reading: 'law_scan_ui_routes_no_tool', short: 'routes', what: 'GET routes', wired: 'an MCP tool calls', gap: 'no MCP tool calls', by: 'ref', fix: 'An MCP tool calls the route, or it is registered as needing none' },
    { reading: 'law_scan_ui_skills_dangling', short: 'skills', what: 'skill addresses', wired: 'name a block', gap: 'name nothing', by: 'ref', fix: "Point the skill's address at a block that exists" },
  ], used: [
    { id: 'tools', short: 'tools', what: 'MCP tools', used: 'called', idle: 'not called', reading: 'mcp_tool_calls', label: 'tool', href: SERVICES_TOOLS },
    { id: 'skills', short: 'skills', what: 'skills', used: 'run', idle: 'not run', reading: 'skill_calls', label: 'skill', href: SERVICES_SKILLS },
  ] },
]

/** The readings each layer reads (its checks, its rules' scans, its uses); the conclusion reads them all. */
export const gridReadings = (l: GridLayer): string[] => [
  ...l.wired.map(c => c.reading),
  ...SDK_RULE_LIST.filter(r => r.layer === l.key && r.reading).map(r => r.reading!),
  ...l.used.map(u => u.reading),
]
export const GRID_READINGS = [...new Set(GRID.flatMap(gridReadings))]
/** The scans whose places a layer's page reads, to say whose each gap is. */
export const gridPlaces = (l: GridLayer): string[] => l.wired.filter(c => c.by).map(c => c.reading)
/** Whether a layer's Used needs the MCP tool list or the skill list. */
export const usesTools = (l: GridLayer) => l.used.some(u => u.id === 'tools')
export const usesSkills = (l: GridLayer) => l.used.some(u => u.id === 'skills')

/** A check as read: the gaps (the value), the total (the of label), or why there is no number; and its probe. */
export type Gauge = { check: Check; gaps: number | null; of: number | null; why: string; probe: Probe }
/** A use as read: how many of everything were used, of how many, which were not, or why there is no number. */
export type UseRead = { use: Use; have: number | null; of: number | null; idle: string[]; why: string }
export type LayerRead = { layer: GridLayer; wired: Gauge[]; rules: Drift[]; used: UseRead[] }
export type GridRead = { ok: true; layers: LayerRead[] } | { ok: false; kind: ReturnType<typeof failKind>; why: string }

function gaugeOf(check: Check, rows: Reading[], now: number): Gauge {
  const r = rows[0]
  const probe = probeOf(rows, PROBE_SINCE[check.reading], now)
  if (!r || r.value == null) return { check, gaps: null, of: null, why: r?.note ?? `${check.reading}: the readout served no row`, probe }
  const raw = r.labels?.of
  const of = raw != null && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null
  return { check, gaps: r.value, of, why: of == null ? 'the scan did not send what it looked at (of)' : '', probe }
}

/** Everything a use counts over: the registry's blocks, the tools the platform lists, the skills main declares. */
function allOf(use: Use, src: BriefSources): string[] | string {
  if (use.id === 'blocks') return UI_BLOCKS.filter(b => b.kind === 'block').map(b => b.id)
  if (use.id === 'tools') return src.mcpTools?.ok ? src.mcpTools.data.tools.map(t => t.name) : `the MCP tool list: ${src.mcpTools && !src.mcpTools.ok ? plainReason(src.mcpTools.reason).text : 'not read'}`
  return src.instruments?.ok ? src.instruments.data.skills.map(s => s.name) : `the skill list: ${src.instruments && !src.instruments.ok ? plainReason(src.instruments.reason).text : 'not read'}`
}

function useOf(use: Use, rows: Reading[], src: BriefSources): UseRead {
  const all = allOf(use, src)
  if (typeof all === 'string') return { use, have: null, of: null, idle: [], why: all }
  if (!rows.some(r => r.value != null)) return { use, have: null, of: all.length, idle: [], why: rows.find(r => r.note)?.note ?? `${use.reading}: no record in the window` }
  const used = new Set(rows.filter(r => (r.value ?? 0) > 0 && r.labels?.[use.label]).map(r => r.labels![use.label]!))
  const idle = all.filter(n => !used.has(n))
  return { use, have: all.length - idle.length, of: all.length, idle, why: '' }
}

export { type Probe, type ProbeState, probeOf, probeText, PROBE_SINCE } from './sdkProbes'

export function gridRead(src: BriefSources, layers: readonly GridLayer[] = GRID, now = Date.now()): GridRead {
  if (!src.evaluation.ok) return { ok: false, kind: failKind(src.evaluation.reason), why: plainReason(src.evaluation.reason).text }
  const ev = src.evaluation.data
  const drifts = driftsOf(src, now)
  const rules = drifts.ok ? drifts.drifts : []
  return { ok: true, layers: layers.map(layer => ({
    layer,
    wired: layer.wired.map(c => gaugeOf(c, rowsOf(ev, c.reading), now)),
    rules: rules.filter(d => d.rule.layer === layer.key),
    used: layer.used.map(u => useOf(u, rowsOf(ev, u.reading), src)),
  })) }
}

export const pct = (have: number, of: number) => (of > 0 ? Math.round((have / of) * 100) : 100)
export const placesHref = (reading: string) => `/api/v1/readings/law-scan/places?scan=${reading.replace(/^law_scan_/, '')}`

/** A cell's verdict: done (whole), idle (gaps or drift), todo (nothing checks it), none (not measured yet). */
export type Verdict = 'done' | 'idle' | 'todo' | 'none'
export type GridCell = { text: string; verdict: Verdict; title: string }

/** Connected, in one cell: each check's share wired, by its short name. */
export function wiredCell(l: LayerRead): GridCell {
  const known = l.wired.filter(g => g.gaps != null)
  if (!known.length) {
    // The worst probe speaks for the cell: a silent or unknown one is a fault, a waiting one says when.
    const worst = l.wired.find(g => g.probe.state === 'silent') ?? l.wired.find(g => g.probe.state === 'unknown') ?? l.wired[0]!
    const n = l.wired.length
    return { text: `${n} probe${n === 1 ? '' : 's'} · ${dueText(worst.probe)}`, verdict: worst.probe.state === 'waiting' ? 'none' : 'idle', title: l.wired.map(g => `${g.check.reading}: ${probeText(g.probe)} (${g.why})`).join('; ') }
  }
  const text = l.wired.map(g => (g.gaps == null ? `– ${g.check.short}` : g.of == null ? `${g.gaps} ${g.check.short} gaps` : `${pct(g.of - g.gaps, g.of)}% ${g.check.short}`)).join(' · ')
  const gaps = known.reduce((n, g) => n + (g.gaps ?? 0), 0)
  return { text, verdict: known.length < l.wired.length ? 'none' : gaps ? 'idle' : 'done',
    title: l.wired.map(g => `${g.check.what} ${g.check.wired}: ${g.gaps == null ? 'not measured' : g.of == null ? `${g.gaps} gaps, total not read` : `${g.of - g.gaps} of ${g.of}`}`).join('; ') }
}

/** Standard, in one cell: how many of the layer's rules drift, and what nothing checks. */
export function rulesCell(l: LayerRead): GridCell {
  const rs = l.rules
  if (!rs.length) return { text: 'no rule, no probe', verdict: 'todo', title: `No SDK rule is written for ${l.layer.layer.toLowerCase()} yet` }
  const drifting = rs.filter(d => d.rule.held === 'scan' && (d.value ?? 0) > 0)
  const unread = rs.filter(d => d.rule.held === 'scan' && d.value == null)
  const none = rs.filter(d => d.rule.held === 'none')
  // A probe with no number yet says when it is due; a silent one is a fault and marks the cell as drift does.
  const late = unread.filter(d => d.probe && d.probe.state !== 'waiting')
  const waiting = unread.length - late.length
  const probes = (n: number, word: string) => (n ? `${n} probe${n === 1 ? '' : 's'} ${word}` : '')
  const text = [`${drifting.length} of ${rs.length} drift`, probes(late.filter(d => d.probe!.state === 'silent').length, 'silent'),
    probes(late.filter(d => d.probe!.state === 'unknown').length, 'unknown'),
    (waiting ? `${waiting} due` : ''), none.length ? `${none.length} unchecked` : ''].filter(Boolean).join(' · ')
  return { text, verdict: drifting.length || late.length ? 'idle' : none.length ? 'todo' : unread.length ? 'none' : 'done',
    title: rs.map(d => `${d.rule.rule}: ${d.rule.held === 'frame' ? 'held by the frame' : d.rule.held === 'none' ? 'nothing checks it' : d.value == null ? (d.probe ? probeText(d.probe) : 'not measured') : `${d.value} ${d.rule.unit}`}`).join('; ') }
}

/** Used, in one cell: each measure's share used, or that nothing measures it. */
export function usedCell(l: LayerRead): GridCell {
  if (!l.used.length) return { text: 'no probe', verdict: 'todo', title: `No reading says whether ${l.layer.has} are used` }
  const text = l.used.map(u => (u.have == null || u.of == null ? `– ${u.use.short}` : `${pct(u.have, u.of)}% ${u.use.short}`)).join(' · ')
  const known = l.used.filter(u => u.have != null)
  return { text, verdict: known.length < l.used.length ? 'none' : known.some(u => u.have! < u.of!) ? 'idle' : 'done',
    title: l.used.map(u => `${u.use.what} ${u.use.used}: ${u.have == null ? u.why : `${u.have} of ${u.of}`}`).join('; ') }
}

/** A layer is connected when every check is measured at 0 gaps. */
export const connected = (l: LayerRead) => l.wired.every(g => g.gaps === 0)
export const measured = (l: LayerRead) => l.wired.every(g => g.gaps != null)

/** Whose each gap of a check is, from its places: the line a ref names first ("foundation: GET …"), or the owner the
 *  map gives the file. Most first; null with why when it cannot be said. */
export function gapsByLine(check: Check, one: ScanPlacesOne | undefined): { by: [string, number][]; why: string } {
  if (!check.by) return { by: [], why: `a ${check.what.replace(/s$/, '')} names no owner` }
  if (!one) return { by: [], why: 'the places were not read' }
  if (!one.ok) return { by: [], why: `places not read: ${one.why}` }
  const counts = new Map<string, number>()
  for (const p of one.places) {
    const key = check.by === 'ref' ? /^([a-z0-9][a-z0-9-]*): /.exec(p.ref ?? '')?.[1] : (p.owner || 'unknown').split(',')[0]
    if (key == null) return { by: [], why: 'the places name the file, not whose each one is (asked of 8-3-metrics: send the ref)' }
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return { by: [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), why: one.truncated ? 'the record lists fewer places than it counts' : '' }
}

export const byLineText = (by: [string, number][], most = 4) =>
  `${by.slice(0, most).map(([k, n]) => `${k} ${n}`).join(' · ')}${by.length > most ? ` · +${by.length - most} more` : ''}`

export type { ScanPlaces }
