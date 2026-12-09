/*
 * The SDK's conclusion and its four layer blocks (#brief?preset=sdk; Brief spec 5b), drawn from the frame of
 * sdkGrid.ts: four layers × three questions (Connected, Standard, Used).
 *   sdk-conclusion   the matrix: a row a layer, a cell a question, each cell its share and its verdict
 *   sdk-layer-*      one layer: what it asks and has, then the three questions as three sections; under Connected
 *                    each check's gaps by the line they belong to, linked to the places (file and line each)
 * A cell nothing measures says so; a reading with no record says not measured, never 0 (LAW-8). This file lays out
 * what sdkGrid read (ZONE-2).
 */

import { ALIGNMENT_READING } from './alignmentBlocks'
import { defineBlocks, UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, muted, notMeasured } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardSummary, CardTable, ChartPart } from './cards/cardTypes'
import { blockModule } from './blockModule'
import { driftOf, SDK_RULE_LIST } from './sdkRulesBlock'
import { type Ladder, dueText, ladderCount, ladderOf, PROBE_META, PROBE_SINCE } from './sdkProbes'
import { rowsOf } from './briefCells'
import {
  type Gauge, type GridCell, type GridLayer, type GridLayerId, type LayerRead, type UseRead, GRID, GRID_READINGS, QUESTIONS,
  byLineText, connected, gapsByLine, gridRead, gridReadings, measured, pct, placesHref, probeText, rulesCell, usedCell, wiredCell,
} from './sdkGrid'

export const SDK_LAYER_BLOCKS = defineBlocks('sdk-conclusion', 'sdk-layer-sources', 'sdk-layer-reads', 'sdk-layer-blocks', 'sdk-layer-assembly')
export type SdkLayerId = (typeof SDK_LAYER_BLOCKS)[number]

export const SDK_LAYER_READINGS: Record<SdkLayerId, string[]> = {
  'sdk-conclusion': [...GRID_READINGS, ALIGNMENT_READING],
  ...(Object.fromEntries(GRID.map(l => [l.id, gridReadings(l)])) as Record<GridLayerId, string[]>),
}

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
/** The line the blocks serve: the registry's, not written here (ui_hardcoded_ids). */
const LINE = UI_BLOCKS.find(b => b.id === 'sdk-conclusion')?.line ?? ''
const href = (id: string) => `#brief?b=${id}${LINE ? `&line=${LINE}` : ''}`
const RULES_HREF = href('sdk-rules')

/** The business domains besides Ops (spine D13: Trade, Research, Ops; the Console is Ops's own): each builds its own
 *  summary (preset group domain), the SDK only shows which have none. */
export const BUSINESS_DOMAINS = ['Trade', 'Research']
/** The summaries of the business-domain group, by the domain each names (its name or its owner), from the registry. */
export function businessGap(presets: readonly { id: string; name: string; owner: string; group?: string }[] = UI_PRESETS) {
  const mine = presets.filter(p => p.group === 'domain')
  const has = (d: string) => mine.some(p => [p.name, p.owner, p.id].some(x => x.toLowerCase().includes(d.toLowerCase())))
  return { summaries: mine.length, without: BUSINESS_DOMAINS.filter(d => !has(d)) }
}
const businessText = (g: ReturnType<typeof businessGap>) => `Business domains: ${g.summaries} ${g.summaries === 1 ? 'summary' : 'summaries'}${g.without.length ? `; ${g.without.join(', ')} ${g.without.length === 1 ? 'has' : 'have'} none (each domain builds its own)` : ''}`

const SOURCE = 'law_scan_ui_* readings, brief_block_reads, mcp_tool_calls, skill_calls (GET /api/v1/readings/evaluation) · the MCP tool list, the skills main declares, the block registry · places: GET /api/v1/readings/law-scan/places'
const CONCEPT = 'A fact reaches a person or an agent through four layers: it happens (Sources), the platform opens it (Reads), a block draws it (Blocks), a summary, a tool or a skill leads to the block (Assembly). Each layer is asked the same three questions.'
const QUESTION_NOTES = QUESTIONS.map(q => `${q.name}: ${q.asks}.`)
const DENOMINATOR = 'Denominator: every thing is connected, a gap (listed by the line it belongs to), or exempt with a registered reason. No exemption is registered yet, so every one counts.'

const VERDICT_TONE = { done: undefined, idle: 'down', todo: 'muted', none: 'muted' } as const
const gridCellOf = (c: GridCell, link?: string): Cell => ({ text: c.text, title: c.title, ...(VERDICT_TONE[c.verdict] ? { tone: VERDICT_TONE[c.verdict] } : {}), ...(link ? { href: link } : {}) })

// The conclusion

// How far the system is from the design (Owner 12-08 evening: the page must say how much drifts, how much is to align,
// how big the gap is, at a glance). Three areas, each a count of the places the daily scan lists, so they add up:
//   Drift        code that breaks a rule of the SDK (sdk-rules' scans)
//   To align     clauses of the widget standard a line's blocks miss (law_scan_ui_block_standard, 5k)
//   Not covered  what the SDK does not reach yet: events, routes, readings, widgets outside a block (the four layers)
// A reading with no value counts as not measured, never as 0 (LAW-8). The probes behind them stay on the layer cards.
type Area = { id: 'drift' | 'align' | 'cover'; name: string; asks: string; now: number | null; before: number | null; unmeasured: number; biggest: { text: string; n: number; href: string }[]; href: string }

const prevOf = (src: BriefSources, reading: string): number | null => {
  if (!src.evaluation.ok) return null
  const r = rowsOf(src.evaluation.data, reading)[0]
  return r?.prev ?? null
}
const sumOrNull = (xs: (number | null)[]) => (xs.some(x => x != null) ? xs.reduce<number>((n, x) => n + (x ?? 0), 0) : null)

export function gapAreas(ls: LayerRead[], src: BriefSources): Area[] {
  const rules = ls.flatMap(l => l.rules).filter(d => d.rule.held === 'scan' && d.rule.reading)
  const gauges = ls.flatMap(l => l.wired)
  const align = src.evaluation.ok ? rowsOf(src.evaluation.data, ALIGNMENT_READING)[0] : undefined
  const alignNow = align?.value ?? null
  return [
    { id: 'drift', name: 'Drift', asks: 'code that breaks a rule of the SDK', href: RULES_HREF,
      now: sumOrNull(rules.map(d => d.value)), before: sumOrNull(rules.map(d => (d.value == null ? null : prevOf(src, d.rule.reading!)))),
      unmeasured: rules.filter(d => d.value == null).length,
      biggest: rules.filter(d => (d.value ?? 0) > 0).sort((a, b) => b.value! - a.value!).map(d => ({ text: `${d.value} ${d.rule.unit ?? ''} · ${d.rule.rule}`, n: d.value!, href: placesHref(d.rule.reading!) })) },
    { id: 'align', name: 'To align', asks: "clauses of the widget standard the lines' blocks miss", href: '#brief?b=sdk-alignment',
      now: alignNow, before: alignNow == null ? null : align?.prev ?? null, unmeasured: alignNow == null ? 1 : 0,
      biggest: alignNow ? [{ text: `${alignNow} misses${align?.labels?.of ? ` of ${align.labels.of} checks` : ''} · by line on Standard alignment`, n: alignNow, href: '#brief?b=sdk-alignment' }] : [] },
    { id: 'cover', name: 'Not covered', asks: 'what the SDK does not reach yet: events, routes, readings, widgets', href: href('sdk-conclusion'),
      now: sumOrNull(gauges.map(g => g.gaps)), before: sumOrNull(gauges.map(g => (g.gaps == null ? null : prevOf(src, g.check.reading)))),
      unmeasured: gauges.filter(g => g.gaps == null).length,
      biggest: gauges.filter(g => (g.gaps ?? 0) > 0).sort((a, b) => b.gaps! - a.gaps!).map(g => ({ text: `${g.gaps}${g.of != null ? ` of ${g.of}` : ''} ${g.check.what} · ${g.check.gap}`, n: g.gaps!, href: placesHref(g.check.reading) })) },
  ]
}

const moveText = (a: Area) => (a.now == null || a.before == null ? '–' : a.now === a.before ? 'same' : a.now < a.before ? `${a.before - a.now} fewer` : `${a.now - a.before} more`)
const nowText = (a: Area, due: string) => (a.now == null ? `not measured · ${due}` : `${a.now}${a.unmeasured ? ` · ${a.unmeasured} not measured` : ''}`)

function gapTable(areas: Area[], due: string): CardTable {
  return {
    columns: ['Off the design', 'Now', 'Before', 'Biggest'], layout: 'matrix',
    rows: areas.map(a => ({ id: a.id, href: a.href, cells: [
      { text: a.name, href: a.href, title: a.asks },
      { text: nowText(a, due), mark: a.now == null ? 'none' : a.now ? 'idle' : 'done', href: a.href },
      { text: moveText(a), ...(a.now != null && a.before != null && a.now > a.before ? { mark: 'idle' as const } : {}) },
      { text: a.biggest[0]?.text ?? (a.now == null ? '–' : 'none'), ...(a.biggest[0] ? { href: a.biggest[0].href } : {}), wrap: true },
    ] })),
    legend: { note: 'Each number is the places the daily scan lists, file and line or registry entry each; the three add up.', fold: true, groups: [
      { head: 'Areas', words: areas.map(a => ({ word: a.name, means: a.asks })) },
      { head: 'Columns', words: [{ word: 'Before', means: 'the change since the window before' }, { word: 'Biggest', means: 'the rule, check or line with the most, linked to its places' }] },
    ] },
  }
}

function conclusionBlock(src: BriefSources, now: number): Block {
  const id = 'sdk-conclusion'
  const title = NAME.get(id) ?? id
  const gap = businessGap()
  const base = { id, name: title, scope: 'how far from the design: drift, to align, not covered', every: '60 s', href: href(id), source: 'system' as const, size: 'hero' as const, fit: true, at: new Date(now).toISOString() }
  const columns = ['Layer', 'Has', ...QUESTIONS.map(q => q.name)]
  const cols: Block['cols'] = [{ width: '14%' }, { width: '22%', role: 'wrap', wrap: 'word', hideNarrow: true }, { role: 'text', wrap: 'word' }, { role: 'text', wrap: 'word' }, { role: 'text', wrap: 'word' }]
  const read = gridRead(src, GRID, now)
  if (!read.ok) {
    return { id, title, columns, cols, rows: [], empty: `readings not read: ${read.why}`, source: SOURCE, lead: CONCEPT,
      card: { ...base, main: { value: 'unknown', unit: 'layers connected' }, say: `${READ_MISS_TEXT[read.kind]}: ${read.why}`, state: 'unmeasured', exceptions: [], chart: null, side: [businessText(gap)] } }
  }
  const ls = read.layers
  const known = ls.filter(measured)
  const whole = ls.filter(connected)
  const every = whole.length === ls.length
  // The headline is the gap itself (Owner 12-08 evening); the four layers and their probes are its detail.
  const areas = gapAreas(ls, src)
  const due = dueText(ls[0]!.wired[0]!.probe)
  const total = sumOrNull(areas.map(a => a.now))
  const totalBefore = areas.every(a => a.now == null || a.before != null) ? sumOrNull(areas.map(a => (a.now == null ? null : a.before))) : null
  const notYet = areas.filter(a => a.now == null)
  const all = areas.flatMap(a => a.biggest.map(b => ({ ...b, area: a.name }))).sort((x, y) => y.n - x.n)
  const card: CardSummary = {
    ...base,
    main: total == null ? { value: '–', unit: 'off the design', aside: `not measured yet · ${due}` }
      : { value: String(total), unit: 'off the design', tone: total ? 'idle' : 'done',
        aside: [totalBefore != null && totalBefore !== total ? `${Math.abs(total - totalBefore)} ${total < totalBefore ? 'fewer' : 'more'} than before` : '', notYet.length ? `${areas.filter(a => a.now != null).map(a => a.name.toLowerCase()).join(' and ')} only; ${notYet.map(a => a.name.toLowerCase()).join(', ')} ${due}` : ''].filter(Boolean).join(' · ') || undefined },
    say: areas.map(a => `${a.name} ${a.now == null ? '–' : a.now}`).join(' · ') + (notYet.length ? ` (${due})` : '') + `. ${known.length ? (every ? 'Every layer is connected.' : `${whole.length} of ${ls.length} layers connected.`) : ''}`.trimEnd(),
    state: total === 0 && !notYet.length && !gap.without.length ? 'clear' : 'watch',
    exceptions: all.slice(0, 3).map(x => ({ key: 'idle' as const, text: x.text.split(' · ')[0]!, aside: `${x.area} · ${x.text.split(' · ').slice(1).join(' · ')}`, href: x.href })),
    chart: null,
    side: [businessText(gap)],
    table: gapTable(areas, due),
  }
  const rows: Cell[][] = ls.map(l => [
    { text: l.layer.layer, href: href(l.layer.id), sub: l.layer.asks },
    { text: l.layer.has },
    gridCellOf(wiredCell(l), href(l.layer.id)),
    gridCellOf(rulesCell(l), href(l.layer.id)),
    gridCellOf(usedCell(l), href(l.layer.id)),
  ])
  return { id, title, columns, cols, rows, source: SOURCE, card, lead: CONCEPT,
    notes: [...QUESTION_NOTES, DENOMINATOR, `${businessText(gap)}.`] }
}

// One layer

const drifting = (l: LayerRead) => l.rules.some(d => d.rule.held === 'scan' && (d.value ?? 0) > 0)

const head = (text: string): Cell[] => [{ text, head: true, span: 7 }]
const NO_PROBE = muted('no probe', 'nothing measures this yet: a gap of the SDK, said so it shows')
const STEP_TONE = (s: Ladder['has']) => (s.ok === false ? { tone: 'down' as const } : s.ok == null ? { tone: 'muted' as const } : {})
/** A probe's first two steps on the layer's page: it exists, it is right. */
const stepCells = (l: Ladder): Cell[] => [{ text: l.has.text, title: l.has.title, ...STEP_TONE(l.has) }, { text: l.right.text, title: l.right.title, ...STEP_TONE(l.right) }]
const NO_STEPS: Cell[] = [muted('–'), muted('–')]
/** A number from a probe that drifted (another rule version, another checkout) says so in place of the number. */
const drifted = (l: Ladder | undefined): Cell | null => (l && l.measured.value != null && l.measured.ok === false ? { text: l.measured.text, tone: 'down' } : null)
// A probe by its reading's name; a scan's also says where it runs (the day it landed is its Has).
const probeCell = (reading: string): Cell => {
  const since = PROBE_SINCE[reading]
  return { text: reading, ...(since ? { sub: 'scan.py, daily 00:30 CT' } : {}) }
}

function wiredRow(g: Gauge, src: BriefSources, l: Ladder): Cell[] {
  const one = src.scanPlaces?.ok ? src.scanPlaces.data[g.check.reading] : undefined
  const lines = g.gaps ? gapsByLine(g.check, one) : null
  const pending = g.probe.state === 'waiting' ? muted(probeText(g.probe).replace('probe ready · ', ''), g.why) : { text: probeText(g.probe), tone: 'down' as const, title: g.why }
  return [
    { text: `${g.check.what} ${g.check.wired}` },
    probeCell(g.check.reading),
    ...stepCells(l),
    drifted(l) ?? (g.gaps == null ? pending : g.of == null ? { text: 'total not read', title: g.why } : { text: `${g.of - g.gaps} of ${g.of} (${pct(g.of - g.gaps, g.of)}%)` }),
    g.gaps == null ? muted('–') : g.gaps ? { text: `${g.gaps} ${g.check.gap}`, tone: 'down', href: placesHref(g.check.reading) } : { text: 'none' },
    !lines ? muted('–') : lines.by.length ? { text: byLineText(lines.by), ...(lines.why ? { title: lines.why } : {}) } : muted('not known', lines.why),
  ]
}

function useRow(u: UseRead, l: Ladder): Cell[] {
  const read = u.have != null && u.of != null
  return [
    { text: `${u.use.what} ${u.use.used}`, href: u.use.href },
    probeCell(u.use.reading),
    ...stepCells(l),
    read ? { text: `${u.have} of ${u.of} (${pct(u.have!, u.of!)}%)` } : notMeasured(u.why),
    !read ? muted('–') : u.idle.length ? { text: `${u.idle.length} ${u.use.idle}`, tone: 'down', href: u.use.href } : { text: 'none' },
    u.idle.length ? { text: u.idle.slice(0, 6).join(', ') + (u.idle.length > 6 ? ` · +${u.idle.length - 6} more` : ''), title: u.idle.join(', ') } : muted('–'),
  ]
}

function layerRows(l: LayerRead, src: BriefSources, days: number, now: number): Cell[][] {
  const ladder = new Map(layerLadders(l.layer, src, now).map(x => [x.l.reading, x.l]))
  const q = (i: number) => `${QUESTIONS[i]!.name}: ${QUESTIONS[i]!.asks}`
  const rules = l.rules.length
    ? l.rules.map((d): Cell[] => {
      const x = driftOf(d)
      return [{ text: d.rule.rule, href: RULES_HREF }, d.rule.held === 'frame' ? { text: 'the frame', sub: d.rule.guard } : d.rule.held === 'scan' ? probeCell(d.rule.reading!) : NO_PROBE,
        ...(d.rule.reading && ladder.get(d.rule.reading) ? stepCells(ladder.get(d.rule.reading)!) : NO_STEPS),
        (d.rule.reading ? drifted(ladder.get(d.rule.reading)) : null) ?? (x.why != null ? (x.key ? { text: x.text, tone: 'down' as const, title: x.why } : muted(x.text.replace(/^probe ready · /, ''), x.why)) : { text: x.text, ...(x.key === 'idle' ? { tone: 'down' as const } : x.key === 'todo' ? { tone: 'muted' as const } : {}), ...(x.href ? { href: x.href } : {}) }), muted('–'), muted('–')]
    })
    : [[muted(`no SDK rule is written for ${l.layer.layer.toLowerCase()} yet`, 'a gap of the standard: sdk-rules lists every rule'), NO_PROBE, ...NO_STEPS, muted('–'), muted('–'), muted('–')]]
  const used = l.used.length ? l.used.map(u => useRow(u, ladder.get(u.use.reading)!)) : [[muted(`whether ${l.layer.has} are used`), NO_PROBE, ...NO_STEPS, muted('–'), muted('–'), muted('–')]]
  return [
    head(`${q(0)} · none exempt yet, every one counts`), ...l.wired.map(g => wiredRow(g, src, ladder.get(g.check.reading)!)),
    head(q(1)), ...rules,
    head(`${q(2)} (last ${days} days)`), ...used,
  ]
}

/** Every probe of a layer, by question: its checks, its rules' scans, its uses. */
function layerLadders(layer: GridLayer, src: BriefSources, now: number): { q: number; l: Ladder }[] {
  const ev = src.evaluation.ok ? src.evaluation.data : undefined
  const rows = (r: string) => (ev ? rowsOf(ev, r) : [])
  const rules = SDK_RULE_LIST.filter(r => r.layer === layer.key && r.reading).map(r => r.reading!)
  return [
    ...layer.wired.map(c => ({ q: 0, l: ladderOf(c.reading, rows(c.reading), src, now) })),
    ...rules.map(r => ({ q: 1, l: ladderOf(r, rows(r), src, now) })),
    ...layer.used.map(u => ({ q: 2, l: ladderOf(u.reading, rows(u.reading), src, now) })),
  ]
}

const stepMark = (s: Ladder['has']): 'done' | 'idle' | 'none' => (s.ok === true ? 'done' : s.ok === false ? 'idle' : 'none')
const shortName = (r: string) => r.replace(/^law_scan_ui_/, '')

/** The card's table: each Connected probe a row (the layer's own question), then Standard and Used a row each with
 *  their probes counted step by step; every probe a row on the layer's page. A question with no probe is a row too. */
function ladderTable(ls: { q: number; l: Ladder }[]): CardTable {
  const rows: CardTable['rows'] = []
  const of = (n: number, all: number) => ({ text: `${n} of ${all}`, mark: (n === all ? 'done' : 'idle') as 'done' | 'idle' })
  QUESTIONS.forEach((q, i) => {
    const mine = ls.filter(x => x.q === i)
    if (!mine.length) { rows.push({ id: `q-${q.name}`, cells: [{ text: q.name, title: q.asks }, { text: 'no probe', mark: 'idle', title: 'nothing measures this yet' }, { text: '–', muted: true }, { text: '–', muted: true }, { text: '–', muted: true }] }); return }
    if (i > 0) {
      const n = ladderCount(mine.map(x => x.l))
      const waiting = mine.filter(x => x.l.measured.value == null)
      rows.push({ id: `q-${q.name}`, cells: [
        { text: q.name, title: q.asks },
        { text: `${n.of} probe${n.of === 1 ? '' : 's'}`, title: mine.map(x => x.l.reading).join(', ') },
        { ...of(n.has, n.of), title: mine.filter(x => !x.l.has.ok).map(x => `${x.l.reading}: ${x.l.has.text}`).join('; ') || 'every one on main and known to the platform' },
        { ...of(n.right, n.of), title: mine.filter(x => !x.l.right.ok).map(x => `${x.l.reading}: ${x.l.right.text}`).join('; ') || 'every one tested and seeing the whole' },
        { ...of(n.measured, n.of), ...(n.measured < n.of ? { mark: waiting.every(x => x.l.measured.ok == null) ? 'none' as const : 'idle' as const } : {}), title: waiting.map(x => `${x.l.reading}: ${x.l.measured.text}`).join('; ') || 'every one has a number' },
      ] })
      return
    }
    mine.forEach(({ l }, k) => rows.push({ id: l.reading, cells: [
      { text: k === 0 ? q.name : '', title: q.asks },
      { text: shortName(l.reading), title: `${l.reading}: ${PROBE_META[l.reading]?.looks ?? ''}` },
      { text: l.has.text, mark: stepMark(l.has), title: l.has.title },
      { text: l.right.text, mark: stepMark(l.right), title: l.right.title },
      { text: l.measured.text, mark: stepMark(l.measured) },
    ] }))
  })
  return { columns: ['Question', 'Probe', 'Has', 'Right', 'Measured'], layout: 'matrix', rows }
}

function layerBlock(layer: GridLayer, spec: BriefSpec, src: BriefSources, now: number): Block {
  const { id } = layer
  const title = NAME.get(id) ?? id
  // A layer card is a row of the SDK card opened up: it says which of the four it is and links back up, so a summary
  // that lays every card side by side still reads as one SDK and its four layers.
  const nth = GRID.findIndex(l => l.id === id) + 1
  const base = { id, name: title, scope: `SDK layer ${nth} of ${GRID.length} · ${layer.has}`, every: '60 s', href: href(id), source: 'system' as const, size: 'hero' as const, at: new Date(now).toISOString(),
    link: { text: 'SDK ›', href: href('sdk-conclusion'), title: 'the SDK card: this layer is one of its four rows' } }
  // Probe first, then what it measured: whether there is a probe and whether it has measured are two questions.
  // Each probe in order (Owner 12-08): it exists (Has), it is right (Right), then what it measured (Now, Gap, Whose).
  const columns = ['Check', 'Probe', 'Has', 'Right', 'Now', 'Gap', 'Whose']
  const cols: Block['cols'] = [{ width: '18%', wrap: 'word' }, { width: '16%', role: 'wrap', wrap: 'any', hideNarrow: true }, { role: 'text', wrap: 'word' }, { width: '16%', role: 'wrap', wrap: 'word' }, { role: 'text', wrap: 'word' }, { role: 'text', wrap: 'word' }, { width: '14%', role: 'wrap', wrap: 'word' }]
  const lead = `${layer.asks} It has ${layer.has}.`
  const read = gridRead(src, [layer], now)
  if (!read.ok) {
    return { id, title, columns, cols, rows: [], empty: `readings not read: ${read.why}`, source: SOURCE, lead,
      card: { ...base, main: { value: '–', unit: layer.wired[0]!.what }, say: `${READ_MISS_TEXT[read.kind]}: ${read.why}`, state: 'unmeasured', exceptions: [], chart: null } }
  }
  const l = read.layers[0]!
  const first = l.wired[0]!
  const known = l.wired.filter(g => g.gaps != null)
  const gapped = known.filter(g => g.gaps! > 0)
  const chart = first.gaps != null && first.of != null && first.of > 0
    ? { kind: 'segments' as const, parts: [
        { key: 'done' as const, label: first.check.wired, value: first.of - first.gaps, title: `${first.of - first.gaps} ${first.check.what} ${first.check.wired}` },
        { key: 'idle' as const, label: first.check.gap, value: first.gaps, title: `${first.gaps} ${first.check.what} ${first.check.gap}` },
      ] satisfies ChartPart[] }
    : null
  // The probes come first (Owner 12-08): how many there are, how many are shown right, how many measured; only a
  // probe that is right speaks for the layer.
  const ladders = layerLadders(layer, src, now)
  const n = ladderCount(ladders.map(x => x.l))
  const unright = ladders.filter(x => !x.l.right.ok)
  const card: CardSummary = {
    ...base,
    // The gap first (Owner 12-08 evening: the page must show how far from the design); the probes go beside it while
    // nothing has measured, and stay in the table. The unit stays one word: the tab above the cards shows it (5e).
    main: known.length
      ? { value: String(known.reduce((k, g) => k + g.gaps!, 0)), unit: 'gaps', tone: gapped.length ? 'idle' : 'done',
          aside: [known.length < l.wired.length ? `${l.wired.length - known.length} of ${l.wired.length} checks not measured` : '', `${n.of} probes · ${n.right} right`].filter(Boolean).join(' · ') }
      : { value: '–', unit: 'gaps', aside: `not measured yet · ${dueText(first.probe)} · ${n.of} probe${n.of === 1 ? '' : 's'}, ${n.right} right` },
    say: `${layer.asks} ${unright.length ? `${unright.length} of ${n.of} probes are not shown right yet, so what they measure is not proof.` : 'Every probe is shown right.'} ${!known.length ? `Connected: ${probeText(first.probe)}.` : gapped.length ? `${gapped.reduce((k, g) => k + g.gaps!, 0)} gaps.` : 'Connected: every check reads 0 gaps.'}`,
    state: unright.length || gapped.length || drifting(l) ? 'watch' : known.length ? 'clear' : 'watch',
    exceptions: [],
    chart,
    table: ladderTable(ladders),
  }
  return { id, title, columns, cols, rows: layerRows(l, src, spec.days, now), source: SOURCE, card, lead,
    notes: [DENOMINATOR, 'Whose: the line a gap belongs to, from its places; the Gap links to them, file and line each.'] }
}

export function sdkLayerBlock(id: SdkLayerId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  const layer = GRID.find(l => l.id === id)
  return layer ? layerBlock(layer, spec, src, now) : conclusionBlock(src, now)
}

/** The SDK's conclusion and its layers (Brief spec 3b, 5b). */
export const SDK_LAYER = blockModule({ ids: SDK_LAYER_BLOCKS, readings: SDK_LAYER_READINGS, build: sdkLayerBlock, card: true })
