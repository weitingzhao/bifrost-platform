/*
 * The SDK's conclusion and its four layer blocks (#brief?preset=sdk; Brief spec 5b), drawn from the frame of
 * sdkGrid.ts: four layers × three questions (Connected, Standard, Used).
 *   sdk-conclusion   the matrix: a row a layer, a cell a question, each cell its share and its verdict
 *   sdk-layer-*      one layer: what it asks and has, then the three questions as three sections; under Connected
 *                    each check's gaps by the line they belong to, linked to the places (file and line each)
 * A cell nothing measures says so; a reading with no record says not measured, never 0 (LAW-8). This file lays out
 * what sdkGrid read (ZONE-2).
 */

import { ALIGNMENT_READING, CLAUSE_FIX, CLAUSES, missOf } from './alignmentBlocks'
import { defineBlocks, UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, muted, notMeasured } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { ScanPlacesOne } from './scanPlaces'
import type { CardSummary, CardTable, ChartPart } from './cards/cardTypes'
import { blockModule } from './blockModule'
import { driftOf, SDK_RULE_LIST } from './sdkRulesBlock'
import { type Ladder, dueText, ladderCount, ladderOf, PROBE_META, PROBE_SINCE, SCAN_RULE } from './sdkProbes'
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

// How far the system is from the design (Owner 12-08 evening: how many are checked, how many keep it, how many do not,
// the share, and of what kind and how hard each is). Three areas, each a sum of kinds; a kind is a rule, a clause of
// the widget standard or a check, read as its places of its whole (the scan's of: files read, blocks registered,
// routes, events), so every kind is a part of a whole and the wholes add up:
//   Drift        code that breaks a rule of the SDK (sdk-rules' scans)
//   To align     clauses of the widget standard the lines' blocks miss (law_scan_ui_block_standard, 5k)
//   Not covered  what the SDK does not reach yet: events, routes, readings, widgets outside a block (the four layers)
// A kind the standard also counts is left out of its area, so nothing counts twice. A reading with no value is not
// measured, never 0 (LAW-8); one with no whole still counts its places, and says so.

/** How hard one place is to fix: an edit to a registry or a line, code moved, something new built, or words only people give. */
export type Effort = 'quick' | 'rework' | 'build' | 'words'
export const EFFORT: Record<Effort, { word: string; means: string; key: ChartPart['key'] }> = {
  quick: { word: 'Quick', means: 'an edit to a registry entry or a line: minutes a place', key: 'grey-1' },
  rework: { word: 'Rework', means: 'code moves, what it does stays: an hour or so a file', key: 'grey-2' },
  build: { word: 'Build', means: 'a new block, tool or face: a day or so each', key: 'grey-3' },
  words: { word: 'Words', means: "needs someone's own words: waits on people", key: 'waiting' },
}
const RULE_EFFORT: Record<string, Effort> = { parts: 'quick', asks: 'words', engine: 'rework', imports: 'rework', 'layer-inverted': 'rework', 'layer-unset': 'quick', 'layer-order': 'quick', catalog: 'quick', ids: 'quick' }
const CLAUSE_EFFORT: Record<string, Effort> = { S: 'build', 'own-card': 'build', big: 'build', card: 'quick', line: 'quick', ask: 'quick', tab: 'quick', 'in-summary': 'quick', 'ask-said': 'words' }
const CHECK_EFFORT: Record<string, Effort> = {
  law_scan_ui_events_unseen: 'build', law_scan_ui_routes_no_block: 'build', law_scan_ui_readings_no_block: 'build', law_scan_ui_routes_no_tool: 'build',
  law_scan_ui_widgets_outside: 'rework', law_scan_ui_trade_widgets: 'rework', law_scan_ui_skills_dangling: 'quick', law_scan_ui_blocks_no_summary: 'quick',
}
/** One book (Owner 12-08 evening: the SDK card and the groups under it must add up). Every place is counted once, by
 *  the reading the page shows it under: Coverage is the four layer cards' checks, Standard the Rules and guards
 *  readings, and of the widget standard's clauses only those no reading counts (the others: S, card, line, ask are
 *  law_scan_ui_block_lacks; ask-said law_scan_ui_block_asks_guessed; in-summary law_scan_ui_blocks_no_summary). */
const CLAUSES_OWN = ['tab', 'own-card', 'big']

/** One kind: how many places, of how many looked at (null: the scan sent no whole), whose, how hard, how to fix one. */
/** old: the scan's rule version when it is not main's (SCAN_RULE): its count is in another unit (RULE 1 counted lines),
 *  so it has no whole and is not added to anything. */
export type Kind = { area: string; label: string; what: string; n: number; of: number | null; unit: string; before: number | null; whose: string; effort: Effort; fix: string; href: string; old?: string }
type Area = { id: 'drift' | 'align' | 'cover'; name: string; asks: string; now: number | null; of: number | null; unmeasured: number; kinds: Kind[]; href: string }

const rowOf = (src: BriefSources, reading: string) => (src.evaluation.ok ? rowsOf(src.evaluation.data, reading)[0] : undefined)
const ofOf = (src: BriefSources, reading: string): number | null => {
  const raw = rowOf(src, reading)?.labels?.of
  return raw != null && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null
}
const sumOrNull = (xs: (number | null)[]) => (xs.some(x => x != null) ? xs.reduce<number>((n, x) => n + (x ?? 0), 0) : null)
/** A whole known only when every part sends one. */
const wholeOf = (xs: (number | null)[]) => (xs.length && xs.every(x => x != null) ? xs.reduce<number>((n, x) => n + x!, 0) : null)

/** Whose the places are, most first: a line or owner and its count. */
const tally = (keys: string[], most = 3) => {
  const counts = new Map<string, number>()
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1)
  return byLineText([...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), most)
}
const placesOf = (src: BriefSources, reading: string): ScanPlacesOne | undefined => (src.scanPlaces?.ok ? src.scanPlaces.data[reading] : undefined)
/** A code rule's places are lines; whose counts each file once, as the rule does (scan.py RULE 2). */
const whoseOfFiles = (one: ScanPlacesOne | undefined) => {
  if (!one) return 'places not read'
  if (!one.ok) return 'places not recorded yet'
  const files = new Map(one.places.map(p => [`${p.repo}/${p.file}`, (p.owner || 'unknown').split(',')[0]!]))
  return tally([...files.values()])
}

export function gapAreas(ls: LayerRead[], src: BriefSources): Area[] {
  const rules = ls.flatMap(l => l.rules).filter(d => d.rule.held === 'scan' && d.rule.reading)
  const gauges = ls.flatMap(l => l.wired)
  const align = rowOf(src, ALIGNMENT_READING)
  const alignNow = align?.value ?? null
  const alignOf = ofOf(src, ALIGNMENT_READING)
  // The standard's misses by clause, each with the lines that miss it; the places are the scan's newest record. A
  // clause's whole is every block (the standard checks each clause of each block).
  const ap = src.alignmentPlaces?.ok ? src.alignmentPlaces.data : undefined
  const misses = ap?.ok ? ap.places.flatMap(p => { const m = missOf(p.target); return m ? [m] : [] }) : []
  const blocks = alignOf != null ? Math.round(alignOf / Object.keys(CLAUSES).length) : null
  const clauses = CLAUSES_OWN.map(c => ({ c, ms: misses.filter(m => m.clause === c) })).filter(x => x.ms.length).sort((a, b) => b.ms.length - a.ms.length)
  const alignKinds: Kind[] = clauses.length
    ? clauses.map(({ c, ms }) => ({ area: 'To align', label: c, what: CLAUSES[c]!, n: ms.length, of: blocks, unit: 'blocks', before: null, whose: tally(ms.map(m => m.line)), effort: CLAUSE_EFFORT[c] ?? 'quick', fix: CLAUSE_FIX[c] ?? '', href: '#brief?b=sdk-alignment' }))
    // Without the places the total cannot be split by clause: shown, not added (most clauses are counted by a reading).
    : alignNow && !ap?.ok ? [{ area: 'To align', label: 'misses', what: 'clauses missed, places not read: not added', n: alignNow, of: null, unit: 'checks', before: align?.prev ?? null, whose: !ap?.ok ? 'places not read' : 'by line on Standard alignment', effort: 'quick', fix: 'Open Standard alignment by line', href: '#brief?b=sdk-alignment' }] : []
  const oldOf = (reading: string) => { const r = rowOf(src, reading)?.labels?.rule; return r && r !== SCAN_RULE ? r : undefined }
  const driftKinds: Kind[] = rules.filter(d => d.value != null).map(d => ({
    area: 'Drift', label: d.rule.short ?? d.rule.id, what: d.rule.rule, n: d.value!, of: oldOf(d.rule.reading!) ? null : ofOf(src, d.rule.reading!),
    ...(oldOf(d.rule.reading!) ? { old: oldOf(d.rule.reading!) } : {}), unit: d.rule.unit ?? '', before: rowOf(src, d.rule.reading!)?.prev ?? null,
    whose: d.value ? whoseOfFiles(placesOf(src, d.rule.reading!)) : '', effort: RULE_EFFORT[d.rule.id] ?? 'quick', fix: d.rule.fix ?? '', href: placesHref(d.rule.reading!) }))
  const coverKinds: Kind[] = gauges.filter(g => g.gaps != null).map(g => {
    const by = gapsByLine(g.check, placesOf(src, g.check.reading))
    return { area: 'Not covered', label: `${g.check.short} ${g.check.gap}`, what: `${g.check.what} ${g.check.gap}`, n: g.gaps!, of: g.of, unit: g.check.what, before: rowOf(src, g.check.reading)?.prev ?? null,
      whose: !g.gaps ? '' : by.by.length ? byLineText(by.by, 3) : by.why.startsWith('places not read') ? 'places not recorded yet' : by.why, effort: CHECK_EFFORT[g.check.reading] ?? 'build', fix: g.check.fix, href: placesHref(g.check.reading) }
  })
  const area = (id: Area['id'], name: string, asks: string, href: string, kinds: Kind[], unmeasured: number, now: number | null, of: number | null): Area =>
    ({ id, name, asks, href, kinds: kinds.sort((a, b) => b.n - a.n), unmeasured, now, of })
  return [
    area('drift', 'Drift', 'code that breaks a rule of the SDK', RULES_HREF, driftKinds, rules.filter(d => d.value == null).length,
      sumOrNull(rules.map(d => d.value)), wholeOf(driftKinds.map(k => k.of))),
    area('align', 'To align', "clauses of the widget standard no reading counts, the lines' blocks miss", '#brief?b=sdk-alignment', alignKinds, alignNow == null ? 1 : 0,
      ap?.ok ? alignKinds.reduce((n, k) => n + k.n, 0) : alignNow, ap?.ok && blocks != null ? blocks * CLAUSES_OWN.length : null),
    area('cover', 'Not covered', 'what the SDK does not reach yet: events, routes, readings, widgets', href('sdk-conclusion'), coverKinds,
      gauges.filter(g => g.gaps == null).length, sumOrNull(gauges.map(g => g.gaps)), wholeOf(coverKinds.map(k => k.of))),
  ]
}

/** The SDK card by the page's groups, so it adds up with them: Coverage (the four layer cards), Standard (Rules and
 *  guards, and the clauses only the standard counts). */
function groupTexts(areas: Area[]): string[] {
  const g = (name: string, ids: Area['id'][]) => {
    const as = areas.filter(a => ids.includes(a.id) && a.of != null && a.now != null)
    if (!as.length) return ''
    const of = as.reduce((n, a) => n + a.of!, 0), keep = of - as.reduce((n, a) => n + a.now!, 0)
    return `${name} ${keep} of ${of} (${pctText(keep, of)})`
  }
  return [g('Coverage', ['cover']), g('Standard', ['drift', 'align'])].filter(Boolean)
}

const pctText = (n: number, of: number | null) => (of ? `${Math.round((n / of) * 1000) / 10}%` : '')
const move = (now: number, before: number | null) => (before == null || now === before ? '' : now < before ? `${before - now} fewer` : `${now - before} more`)
/** A kind's count as a part of its whole: "92 of 1003 files · 9.2%". */
const offText = (k: Kind) => [k.of != null ? `${k.n} of ${k.of}${k.unit ? ` ${k.unit}` : ''}` : k.old ? `${k.n} places · old scan, no total` : `${k.n} · no total sent`, pctText(k.n, k.of), move(k.n, k.before)].filter(Boolean).join(' · ')

/** The whole at a glance: what keeps the design, then what does not by how hard it is to fix (the bar), over every
 *  kind that sent its whole. */
function effortBar(areas: Area[]): CardSummary['chart'] {
  const whole = areas.filter(a => a.of != null && a.now != null)
  if (!whole.length) return null
  const checked = whole.reduce((n, a) => n + a.of!, 0)
  const off = whole.reduce((n, a) => n + a.now!, 0)
  const parts: ChartPart[] = [
    { key: 'done', label: 'Keep it', value: checked - off, title: `${checked - off} of ${checked} checked keep the design` },
    ...(Object.keys(EFFORT) as Effort[]).map(e => {
      const n = whole.flatMap(a => a.kinds).filter(k => k.effort === e).reduce((m, k) => m + k.n, 0)
      return { key: EFFORT[e].key, label: EFFORT[e].word, value: n, title: `${n} off the design, ${EFFORT[e].word.toLowerCase()} to fix: ${EFFORT[e].means}` }
    }),
  ]
  return { kind: 'segments', parts, tall: true }
}

const BREAKDOWN_COLUMNS = ['What', 'Off the design', 'Effort', 'Whose', 'How to fix']

/** The card keeps its family's cells (it never grows): a line a kind, most first, its area a tag; what a cell cuts its
 *  title keeps whole. The areas not measured share one line saying when they read first. */
function gapTable(areas: Area[], due: string): CardTable {
  const kinds = areas.flatMap(a => a.kinds).filter(k => k.n > 0).sort((a, b) => b.n - a.n)
  const not = areas.filter(a => a.now == null)
  return {
    columns: BREAKDOWN_COLUMNS, layout: 'breakdown',
    rows: [
      ...kinds.map(k => ({ id: `${k.area}-${k.label}`, href: k.href, cells: [
        { text: `${k.area} ${k.label}`, chip: { role: 'neutral' as const, word: k.area }, title: k.what, href: k.href },
        { text: offText(k), ...(k.before != null && k.n > k.before ? { mark: 'idle' as const } : {}) },
        { text: EFFORT[k.effort].word, title: EFFORT[k.effort].means },
        { text: k.whose, title: k.whose },
        { text: k.fix, title: k.fix },
      ] })),
      ...(not.length ? [{ id: 'not-measured', cells: [
        { text: `${not.map(a => a.name).join(', ')}: not measured`, title: not.map(a => `${a.name}: ${a.asks}`).join('; '), muted: true },
        { text: due, muted: true }, { text: '–', muted: true }, { text: '–', muted: true }, { text: 'the daily scan reads them first', muted: true },
      ] }] : []),
    ],
    legend: { note: 'Each kind is its places of its whole: files read, blocks registered, routes, events. Whose: the line or owner of the places, most first.', fold: true, groups: [
      { head: 'Areas', words: areas.map(a => ({ word: a.name, means: a.asks })) },
      { head: 'Effort', words: (Object.keys(EFFORT) as Effort[]).map(e => ({ word: EFFORT[e].word, means: EFFORT[e].means })) },
    ] },
  }
}

/** The page under the card: every kind, then the four layers. */
function breakdownRows(areas: Area[]): Cell[][] {
  return areas.flatMap(a => a.kinds).sort((a, b) => b.n - a.n).map(k => [
    { text: `${k.area} · ${k.label}`, href: k.href, sub: k.what },
    { text: offText(k), ...(k.n > 0 ? {} : { tone: 'muted' as const }) },
    { text: EFFORT[k.effort].word, title: EFFORT[k.effort].means },
    { text: k.whose || '–' },
    { text: k.n ? k.fix : '–' },
  ])
}

function conclusionBlock(src: BriefSources, now: number): Block {
  const id = 'sdk-conclusion'
  const title = NAME.get(id) ?? id
  const gap = businessGap()
  const base = { id, name: title, scope: 'how far from the design: what keeps it, what does not, how hard to fix', every: '60 s', href: href(id), source: 'system' as const, size: 'hero' as const, fit: true, at: new Date(now).toISOString() }
  const columns = BREAKDOWN_COLUMNS
  const cols: Block['cols'] = [{ width: '24%', wrap: 'word' }, { width: '18%', role: 'text', wrap: 'word' }, { width: '8%' }, { width: '20%', role: 'wrap', wrap: 'word' }, { role: 'wrap', wrap: 'word' }]
  const read = gridRead(src, GRID, now)
  if (!read.ok) {
    return { id, title, columns, cols, rows: [], empty: `readings not read: ${read.why}`, source: SOURCE, lead: CONCEPT,
      card: { ...base, main: { value: 'unknown', unit: 'keep the design' }, say: `${READ_MISS_TEXT[read.kind]}: ${read.why}`, state: 'unmeasured', exceptions: [], chart: null, side: [businessText(gap)] } }
  }
  const ls = read.layers
  const known = ls.filter(measured)
  const whole = ls.filter(connected)
  const every = whole.length === ls.length
  const areas = gapAreas(ls, src)
  const due = dueText(ls[0]!.wired[0]!.probe)
  const kinds = areas.flatMap(a => a.kinds)
  // Over the areas that sent their whole: an area is checked as a whole (every clause of every block, every file read).
  const withWhole = areas.filter(a => a.of != null && a.now != null)
  const checked = withWhole.reduce((n, a) => n + a.of!, 0)
  const off = withWhole.reduce((n, a) => n + a.now!, 0)
  const noWhole = areas.filter(a => a.now != null && a.of == null).flatMap(a => a.kinds.filter(k => k.of == null))
  const notYet = areas.filter(a => a.now == null)
  const bar = effortBar(areas)
  const card: CardSummary = {
    ...base,
    // The share off the design over everything checked (Owner 12-08 evening: a count alone says nothing without its whole).
    main: !kinds.length ? { value: '–', unit: 'keep the design', aside: `not measured yet · ${due}` }
      // Said the way it reads best (Owner 12-08 evening): the share that keeps the design, 100% when nothing is off.
      : checked ? { value: pctText(checked - off, checked), unit: 'keep the design', tone: off ? 'idle' : 'done',
          aside: [`${checked - off} of ${checked}`, ...groupTexts(areas), noWhole.length ? `${noWhole.length} kinds sent no whole` : '', notYet.length ? `${notYet.map(a => a.name.toLowerCase()).join(', ')} ${due}` : ''].filter(Boolean).join(' · ') }
      // Counts with no whole are in units that do not add (lines, imports, blocks): no sum, no share, until the scan
      // sends each kind's whole (scan.py RULE 2).
      : { value: '–', unit: 'keep the design', aside: `${kinds.filter(k => k.n > 0).length} kinds found, none with its total yet: the next daily scan sends each total${notYet.length ? ` · ${notYet.map(a => a.name.toLowerCase()).join(', ')} ${due}` : ''}` },
    say: areas.map(a => `${a.name} ${a.now == null ? '–' : `${a.now}${a.of ? ` of ${a.of}` : ''}`}`).join(' · ') + (notYet.length ? ` (${due})` : '') + `. ${known.length ? (every ? 'Every layer is connected.' : `${whole.length} of ${ls.length} layers connected.`) : ''}`.trimEnd(),
    state: off === 0 && kinds.length && !notYet.length && !gap.without.length ? 'clear' : 'watch',
    exceptions: [],
    chart: bar,
    // A hero's bar is named by its legend row: a grey bar without words reads nothing (design review 12-06 A6).
    ...(bar?.kind === 'segments' ? { legend: bar.parts } : {}),
    // The bar sits by the number it breaks down, above the table; keyFirst would make the frame take L, the table needs the row.
    keyFirst: true,
    family: 'XL',
    side: [businessText(gap)],
    table: gapTable(areas, due),
  }
  const layerHead: Cell[] = [{ text: 'The four layers · Connected · Standard · Used (each opens its layer)', head: true, span: 5 }]
  const layerRowsOf: Cell[][] = ls.map(l => [
    { text: l.layer.layer, href: href(l.layer.id), sub: l.layer.asks },
    gridCellOf(wiredCell(l), href(l.layer.id)),
    { ...gridCellOf(rulesCell(l), href(l.layer.id)), span: 2 },
    gridCellOf(usedCell(l), href(l.layer.id)),
  ])
  const rows: Cell[][] = [[{ text: 'Off the design, kind by kind, most first', head: true, span: 5 }], ...breakdownRows(areas), layerHead, ...layerRowsOf]
  return { id, title, columns, cols, rows, source: SOURCE, card, lead: CONCEPT,
    notes: [...QUESTION_NOTES, DENOMINATOR, ...(Object.keys(EFFORT) as Effort[]).map(e => `${EFFORT[e].word}: ${EFFORT[e].means}.`), `${businessText(gap)}.`] }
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
      { text: l.measured.text, mark: stepMark(l.measured), title: l.measured.text },
    ] }))
  })
  // A line a probe: the card is half a row (family L), so a cell is cut to its width and keeps its words in its title.
  return { columns: ['Question', 'Probe', 'Has', 'Right', 'Measured'], layout: 'ladder', rows }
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
    // The share connected, 100% when the layer has no gap (Owner 12-08 evening); the counts beside it. A check that sent
    // no whole still says its gaps, and is left out of the share.
    main: known.length
      ? (() => {
          const whole = known.filter(g => g.of != null)
          const all = whole.reduce((k, g) => k + g.of!, 0)
          const gaps = known.reduce((k, g) => k + g.gaps!, 0)
          const tail = [known.length < l.wired.length ? `${l.wired.length - known.length} of ${l.wired.length} checks not measured` : '', `${n.of} probe${n.of === 1 ? '' : 's'} · ${n.right} right`]
          return all
            ? { value: pctText(all - whole.reduce((k, g) => k + g.gaps!, 0), all), unit: 'connected', tone: gapped.length ? 'idle' as const : 'done' as const,
                aside: [`${all - whole.reduce((k, g) => k + g.gaps!, 0)} of ${all} · ${gaps} gaps`, ...tail].filter(Boolean).join(' · ') }
            : { value: String(gaps), unit: 'gaps', tone: gapped.length ? 'idle' as const : 'done' as const, aside: tail.filter(Boolean).join(' · ') }
        })()
      : { value: '–', unit: 'connected', aside: `not measured yet · ${dueText(first.probe)} · ${n.of} probe${n.of === 1 ? '' : 's'}, ${n.right} right` },
    say: `${layer.asks} ${unright.length ? `${unright.length} of ${n.of} probes are not shown right yet, so what they measure is not proof.` : 'Every probe is shown right.'} ${!known.length ? `Connected: ${probeText(first.probe)}.` : gapped.length ? `${gapped.reduce((k, g) => k + g.gaps!, 0)} gaps.` : 'Connected: every check reads 0 gaps.'}`,
    state: unright.length || gapped.length || drifting(l) ? 'watch' : known.length ? 'clear' : 'watch',
    exceptions: [],
    chart,
    table: ladderTable(ladders),
    // Half a row each (Owner 12-08 evening): the four layers read two by two under the SDK card, not one a row.
    family: 'L',
    // The bar sits by the number, so the table below keeps every row.
    keyFirst: true,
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
