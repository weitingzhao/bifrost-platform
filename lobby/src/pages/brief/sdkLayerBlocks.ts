/*
 * The SDK's conclusion and its five layer blocks (#brief?preset=plugin; Brief spec 5b), drawn from the frame of
 * sdkGrid.ts: five layers × three questions (Connected, Standard, Used).
 *   plugin-conclusion   the matrix: a row a layer, a cell a question, each cell its share and its verdict
 *   sdk-layer-*      one layer: what it asks and has, then the three questions as three sections; under Connected
 *                    each check's gaps by the line they belong to, linked to the places (file and line each)
 * A cell nothing measures says so; a reading with no record says not measured, never 0 (LAW-8). This file lays out
 * what sdkGrid read (ZONE-2).
 */

import { ALIGNMENT_READING, missOf } from './alignmentBlocks'
import { BOOK_CHECKS, BOOK_LAYERS, BOOK_OUTSIDE, BOOK_UNIT, type BookQuestion, checkRows, type CheckRead, type Effort, readCheck, shareText, type Total, totalOf } from './sdkBook'
import { defineBlocks, ROUTES_NO_BLOCK, UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Reading, READ_MISS_TEXT, muted, notMeasured } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { ScanPlacesOne } from './scanPlaces'
import { type CardSummary, type CardTable, type ChartPart, gradeOf } from './cards/cardTypes'
import { blockModule } from './blockModule'
import { driftOf, SDK_RULE_LIST } from './sdkRulesBlock'
import { SDK_DAYS_SOURCE, wasOf } from './sdkDays'
import { type Ladder, dueText, ladderCount, ladderOf, PROBE_META, PROBE_SINCE } from './sdkProbes'
import { rowsOf } from './briefCells'
import {
  type Gauge, type GridCell, type GridLayer, type GridLayerId, type LayerRead, type UseRead, GRID, GRID_READINGS, QUESTIONS,
  byLineText, gapsByLine, gridRead, gridReadings, mapRoutes, pct, placesHref, probeText, rulesCell, usedCell, wiredCell,
} from './sdkGrid'

export const SDK_LAYER_BLOCKS = defineBlocks('plugin-conclusion', 'plugin-layer-sources', 'plugin-layer-reads', 'plugin-layer-blocks', 'plugin-layer-assembly', 'plugin-layer-code')
export type SdkLayerId = (typeof SDK_LAYER_BLOCKS)[number]

export const SDK_LAYER_READINGS: Record<SdkLayerId, string[]> = {
  'plugin-conclusion': [...GRID_READINGS, ALIGNMENT_READING],
  ...(Object.fromEntries(GRID.map(l => [l.id, gridReadings(l)])) as Record<GridLayerId, string[]>),
}

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
/** The line the blocks serve: the registry's, not written here (ui_hardcoded_ids). */
const LINE = UI_BLOCKS.find(b => b.id === 'plugin-conclusion')?.line ?? ''
const href = (id: string) => `#brief?b=${id}${LINE ? `&line=${LINE}` : ''}`
const RULES_HREF = href('plugin-rules')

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
const CONCEPT = 'A fact reaches a person or an agent through four layers: it happens (Sources), the platform opens it (Reads), a block draws it (Blocks), a summary, a tool or a skill leads to the block (Assembly). A fifth, Code, is what the four are made of. Each layer is asked the same three questions.'
const QUESTION_NOTES = QUESTIONS.map(q => `${q.name}: ${q.asks}.`)
const DENOMINATOR = 'Denominator: every thing is connected, a gap (listed by the line it belongs to), or exempt with a registered reason (ui-blocks.json routes_no_block for a route, no_summary for a block), which is in no count.'

const VERDICT_TONE = { done: undefined, idle: 'down', todo: 'muted', none: 'muted' } as const
const gridCellOf = (c: GridCell, link?: string): Cell => ({ text: c.text, title: c.title, ...(VERDICT_TONE[c.verdict] ? { tone: VERDICT_TONE[c.verdict] } : {}), ...(link ? { href: link } : {}) })

// The conclusion

// How far the system is from the design, as one book (Owner 12-08 evening: the totals must add up, or the numbers mean
// nothing). Every check of the SDK's book (sdk-checks.json) sits in one cell, a layer and a question (Connected,
// Standard); its reading is its places off of its places checked. The SDK card is the sum of every check, a layer card
// the sum of its row, Rules and guards the Standard column; all three sum with totalOf, so they cannot disagree. A
// check not measured, or sent with no total, is in no sum and is said. Nothing is classed or left out here by hand.

/** How hard one place is to fix: an edit to a registry or a line, code moved, something new built, or words only people give. */
export type { Effort } from './sdkBook'
export const EFFORT: Record<Effort, { word: string; means: string; key: ChartPart['key'] }> = {
  quick: { word: 'Quick', means: 'an edit to a registry entry or a line: minutes a place', key: 'grey-1' },
  rework: { word: 'Rework', means: 'code moves, what it does stays: an hour or so a file', key: 'grey-2' },
  build: { word: 'Build', means: 'a new block, tool or face: a day or so each', key: 'grey-3' },
}

/** One line of the breakdown: a check, or a clause of the widget standard's check when its places are read. */
export type Kind = { layer: string; label: string; what: string; n: number; of: number | null; unit: string; before: number | null; whose: string; effort: Effort; fix: string; href: string; old?: string }

/** Every check of the book as read, in the book's order. */
export const bookReads = (src: BriefSources): CheckRead[] => BOOK_CHECKS.map(c => readCheck(c, checkRows(src, c.reading)))
const LAYER_NAME = new Map(BOOK_LAYERS.map(l => [l.id, l.name]))

/** Whose the places are, most first: a line or owner and its count. */
const tally = (keys: string[], most = 3) => {
  const counts = new Map<string, number>()
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1)
  return byLineText([...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), most)
}
const placesOf = (src: BriefSources, reading: string): ScanPlacesOne | undefined => (src.scanPlaces?.ok ? src.scanPlaces.data[reading] : undefined)
/** A rule's places are lines; whose counts each file once, as the rule does (scan.py RULE 2). */
const whoseOfFiles = (one: ScanPlacesOne | undefined) => {
  if (!one) return 'places not read'
  if (!one.ok) return 'places not recorded yet'
  const files = new Map(one.places.map(p => [`${p.repo}/${p.file}`, (p.owner || 'unknown').split(',')[0]!]))
  return tally([...files.values()])
}

/** The breakdown's lines: a check a line; the widget standard's check a line a clause once its places are read (the
 *  clauses' counts are its places, so they add up to its reading). */
export function kindsOf(reads: CheckRead[], src: BriefSources): Kind[] {
  return reads.filter(r => r.n != null).flatMap((r): Kind[] => {
    const c = r.check
    const layer = LAYER_NAME.get(c.layer) ?? c.layer
    const base = { layer, n: r.n!, of: r.of, unit: c.unit, before: r.before, effort: c.effort, fix: c.fix, href: placesHref(c.reading), ...(r.old ? { old: r.old } : {}) }
    if (c.clauses) {
      const ap = src.alignmentPlaces?.ok ? src.alignmentPlaces.data : undefined
      const misses = ap?.ok ? ap.places.flatMap(p => { const m = missOf(p.target); return m ? [m] : [] }) : []
      const blocks = r.of != null ? Math.round(r.of / Object.keys(c.clauses).length) : null
      const by = Object.entries(c.clauses).map(([k, x]) => ({ k, x, ms: misses.filter(m => m.clause === k) })).filter(y => y.ms.length)
      if (ap?.ok && by.reduce((k, y) => k + y.ms.length, 0) === r.n) {
        return by.map(({ k, x, ms }) => ({ ...base, label: k, what: x.what, n: ms.length, of: blocks, unit: 'blocks', before: null, whose: tally(ms.map(m => m.line)), effort: x.effort, fix: x.fix, href: '#brief?b=plugin-alignment' }))
      }
      return [{ ...base, label: c.short, what: c.rule!, whose: 'by line on Standard alignment', href: '#brief?b=plugin-alignment' }]
    }
    if (c.from === 'map') return [{ ...base, label: c.short, what: c.rule!, whose: r.n ? 'the map names them' : '' }]
    if (c.question === 'connected') {
      const g = gapsByLine({ reading: c.reading, short: c.short, what: c.unit, wired: c.wired!, gap: c.gap!, by: c.by ?? null, fix: c.fix }, placesOf(src, c.reading))
      return [{ ...base, label: `${c.short} ${c.gap}`, what: `${c.unit} ${c.gap}`, whose: !r.n ? '' : g.by.length ? byLineText(g.by, 3) : g.why.startsWith('places not read') ? 'places not recorded yet' : g.why }]
    }
    return [{ ...base, label: c.short, what: c.rule!, whose: r.n ? whoseOfFiles(placesOf(src, c.reading)) : '' }]
  })
}

const pctText = (n: number, of: number | null) => (of ? `${Math.round((n / of) * 1000) / 10}%` : '')
const move = (now: number, before: number | null) => (before == null || now === before ? '' : now < before ? `${before - now} fewer` : `${now - before} more`)
/** A line's count as a part of its whole: "92 of 1003 files · 9.2%". */
const offText = (k: Kind) => [k.of != null ? `${k.n} of ${k.of}${k.unit ? ` ${k.unit}` : ''}` : k.old ? `${k.n} places · old scan, no total` : `${k.n} · no total sent`, pctText(k.n, k.of), move(k.n, k.before)].filter(Boolean).join(' · ')
/** A total by its parts: "Connected 518 of 1097 (47.2%)". */
const partText = (name: string, t: Total, share = true) => (t.in ? `${name} ${t.keep} of ${t.of}${share ? ` (${shareText(t)})` : ''}` : '')

/** The whole at a glance: what keeps the design, then what does not by how hard it is to fix, over the checks in the sum. */
function effortBar(reads: CheckRead[], kinds: Kind[]): CardSummary['chart'] {
  const t = totalOf(reads)
  if (!t.in) return null
  // The lines of the checks in the sum (a clause's line carries its check's total, so it is in when its check is).
  const counted = kinds.filter(k => k.of != null && !k.old)
  const parts: ChartPart[] = [
    { key: 'done', label: 'Keep it', value: t.keep, title: `${t.keep} of ${t.of} places keep the design` },
    ...(Object.keys(EFFORT) as Effort[]).map(e => {
      const n = counted.filter(k => k.effort === e).reduce((m, k) => m + k.n, 0)
      return { key: EFFORT[e].key, label: EFFORT[e].word, value: n, title: `${n} places off the design, ${EFFORT[e].word.toLowerCase()} to fix: ${EFFORT[e].means}` }
    }),
  ]
  return { kind: 'segments', parts, tall: true }
}

const BREAKDOWN_COLUMNS = ['What', 'Off the design', 'Effort', 'Whose', 'How to fix']

/** The card keeps its family's cells (it never grows): a line a check, most first, its layer a tag; what a cell cuts
 *  its title keeps whole. The checks not measured share one line saying when they read first. */
function gapTable(kinds: Kind[], notRead: CheckRead[], due: string): CardTable {
  const shown = kinds.filter(k => k.n > 0).sort((a, b) => b.n - a.n)
  return {
    columns: BREAKDOWN_COLUMNS, layout: 'breakdown',
    rows: [
      ...shown.map(k => ({ id: `${k.layer}-${k.label}`, href: k.href, cells: [
        { text: `${k.layer} ${k.label}`, chip: { role: 'neutral' as const, word: k.layer }, title: k.what, href: k.href },
        { text: offText(k), ...(k.before != null && k.n > k.before ? { mark: 'idle' as const } : {}) },
        { text: EFFORT[k.effort].word, title: EFFORT[k.effort].means },
        { text: k.whose, title: k.whose },
        { text: k.fix, title: k.fix },
      ] })),
      ...(notRead.length ? [{ id: 'not-measured', cells: [
        { text: `${notRead.length} check${notRead.length === 1 ? '' : 's'} not measured`, title: notRead.map(r => `${r.check.reading}: ${r.why}`).join('; '), muted: true },
        { text: due, muted: true }, { text: '–', muted: true }, { text: '–', muted: true }, { text: 'the daily scan reads them first', muted: true },
      ] }] : []),
    ],
    legend: { note: `A line a check, its places off of its places checked; its layer the tag. ${BOOK_UNIT} Whose: the line or owner of the places, most first.`, fold: true, groups: [
      { head: 'Effort', words: (Object.keys(EFFORT) as Effort[]).map(e => ({ word: EFFORT[e].word, means: EFFORT[e].means })) },
    ] },
  }
}

/** The page under the card: every line, most first, then the five layers. */
function breakdownRows(kinds: Kind[]): Cell[][] {
  return [...kinds].sort((a, b) => b.n - a.n).map(k => [
    { text: `${k.layer} · ${k.label}`, href: k.href, sub: k.what },
    { text: offText(k), ...(k.n > 0 ? {} : { tone: 'muted' as const }) },
    { text: EFFORT[k.effort].word, title: EFFORT[k.effort].means },
    { text: k.whose || '–' },
    { text: k.n ? k.fix : '–' },
  ])
}

function conclusionBlock(src: BriefSources, now: number): Block {
  const id = 'plugin-conclusion'
  const title = NAME.get(id) ?? id
  const gap = businessGap()
  const base = { id, name: title, scope: 'how far from the design: every check, by layer and question', every: '60 s', href: href(id), source: 'system' as const, size: 'hero' as const, fit: true, at: new Date(now).toISOString() }
  const columns = BREAKDOWN_COLUMNS
  const cols: Block['cols'] = [{ width: '24%', wrap: 'word' }, { width: '18%', role: 'text', wrap: 'word' }, { width: '8%' }, { width: '20%', role: 'wrap', wrap: 'word' }, { role: 'wrap', wrap: 'word' }]
  const read = gridRead(src, GRID, now)
  if (!read.ok) {
    return { id, title, columns, cols, rows: [], empty: `readings not read: ${read.why}`, source: SOURCE, lead: CONCEPT,
      card: { ...base, main: { value: 'unknown', unit: 'places off the design' }, say: `${READ_MISS_TEXT[read.kind]}: ${read.why}`, state: 'unmeasured', exceptions: [], chart: null, side: [businessText(gap)] } }
  }
  const ls = read.layers
  const reads = bookReads(src)
  const kinds = kindsOf(reads, src)
  const all = totalOf(reads)
  const byQ = (q: BookQuestion) => totalOf(reads.filter(r => r.check.question === q))
  const notRead = reads.filter(r => r.n == null)
  const noTotal = reads.filter(r => r.n != null && r.of == null)
  const due = dueText(ls[0]!.wired[0]!.probe)
  const bar = effortBar(reads, kinds)
  const outText = [noTotal.length ? `${noTotal.length} sent no total` : '', notRead.length ? `${notRead.length} not measured (${due})` : ''].filter(Boolean)
  const card: CardSummary = {
    ...base,
    // How many places are off the design, and beside it the share that keeps it and the two columns it is the sum of
    // (Owner 12-08 evening: the totals add up). How the whole stands is the page's opening, not a second verdict here.
    main: all.in ? { value: String(all.off), unit: 'places off the design', tone: gradeOf({ good: all.keep, of: all.of }).key, grade: gradeOf({ good: all.keep, of: all.of }).word,
        aside: [`${all.keep} of ${all.of} keep it (${shareText(all)})`, partText('Connected', byQ('connected')), partText('Standard', byQ('standard')), ...outText].filter(Boolean).join(' · ') }
      : { value: '–', unit: 'places off the design', aside: [`no check with its total yet: the next daily scan sends each total`, ...outText].join(' · ') },
    say: `${BOOK_LAYERS.map(l => { const t = totalOf(reads.filter(r => r.check.layer === l.id)); return `${l.name} ${t.in ? `${t.keep} of ${t.of}` : '–'}` }).join(' · ')}${all.in ? ` · Plugin ${all.keep} of ${all.of}` : ''}.${outText.length ? ` Not in the sum: ${outText.join(', ')}.` : ''}`,
    state: all.in && all.off === 0 && !all.out.length && !gap.without.length ? 'clear' : 'watch',
    exceptions: [],
    chart: bar,
    // A hero's bar is named by its legend row: a grey bar without words reads nothing (design review 12-06 A6).
    ...(bar?.kind === 'segments' ? { legend: bar.parts } : {}),
    keyFirst: true,
    family: 'XL',
    side: [businessText(gap)],
    table: gapTable(kinds, notRead, due),
  }
  const layerHead: Cell[] = [{ text: 'The five layers · Connected · Standard · Used (each opens its layer)', head: true, span: 5 }]
  const layerRowsOf: Cell[][] = ls.map(l => [
    { text: l.layer.layer, href: href(l.layer.id), sub: l.layer.asks },
    gridCellOf(wiredCell(l), href(l.layer.id)),
    { ...gridCellOf(rulesCell(l), href(l.layer.id)), span: 2 },
    gridCellOf(usedCell(l), href(l.layer.id)),
  ])
  const rows: Cell[][] = [[{ text: 'Off the design, check by check, most first', head: true, span: 5 }], ...breakdownRows(kinds), layerHead, ...layerRowsOf]
  return { id, title, columns, cols, rows, source: SOURCE, card, lead: CONCEPT,
    notes: [...QUESTION_NOTES, BOOK_UNIT, DENOMINATOR, ...BOOK_OUTSIDE.map(o => `Not in the book: ${o.reading}, ${o.why}.`), ...(Object.keys(EFFORT) as Effort[]).map(e => `${EFFORT[e].word}: ${EFFORT[e].means}.`), `${businessText(gap)}.`] }
}

// One layer

const drifting = (l: LayerRead) => l.rules.some(d => d.rule.held === 'scan' && (d.value ?? 0) > 0)

const head = (text: string): Cell[] => [{ text, head: true, span: 7 }]
const NO_PROBE = muted('no probe', 'nothing measures this yet: a gap of the plugin, said so it shows')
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
    : [[muted(`no plugin rule is written for ${l.layer.layer.toLowerCase()} yet`, 'a gap of the standard: plugin-rules lists every rule'), NO_PROBE, ...NO_STEPS, muted('–'), muted('–'), muted('–')]]
  const used = l.used.length ? l.used.map(u => useRow(u, ladder.get(u.use.reading)!)) : [[muted(`whether ${l.layer.has} are used`), NO_PROBE, ...NO_STEPS, muted('–'), muted('–'), muted('–')]]
  return [
    head(`${q(0)}${l.layer.key === 'reads' && ROUTES_NO_BLOCK.length ? ` · ${ROUTES_NO_BLOCK.length} GET routes exempt, each with why` : ''}`), ...l.wired.map(g => wiredRow(g, src, ladder.get(g.check.reading)!)),
    head(q(1)), ...rules,
    ...(l.layer.noUse ? [] : [head(`${q(2)} (last ${days} days)`), ...used]),
  ]
}

/** The map's count as a reading's row, so its probe climbs the same ladder: its value the things used. */
function mapRows(reading: string, src: BriefSources): Reading[] {
  const routes = mapRoutes(src)
  const definition = { version: 'the map' }
  return typeof routes === 'string' ? [{ name: reading, value: null, note: routes, definition }] : [{ name: reading, value: routes.filter(r => r.calls > 0).length, definition }]
}

/** Every probe of a layer, by question: its checks, its rules' scans, its uses. */
function layerLadders(layer: GridLayer, src: BriefSources, now: number): { q: number; l: Ladder }[] {
  const ev = src.evaluation.ok ? src.evaluation.data : undefined
  const rows = (r: string) => (ev ? rowsOf(ev, r) : [])
  const rules = SDK_RULE_LIST.filter(r => r.layer === layer.key && r.reading).map(r => r.reading!)
  return [
    ...layer.wired.map(c => ({ q: 0, l: ladderOf(c.reading, checkRows(src, c.reading), src, now) })),
    ...rules.map(r => ({ q: 1, l: ladderOf(r, checkRows(src, r), src, now) })),
    ...layer.used.map(u => ({ q: 2, l: ladderOf(u.reading, u.from === 'map' ? mapRows(u.reading, src) : rows(u.reading), src, now) })),
  ]
}

const stepMark = (s: Ladder['has']): 'done' | 'idle' | 'none' => (s.ok === true ? 'done' : s.ok === false ? 'idle' : 'none')
const shortName = (r: string) => r.replace(/^law_scan_ui_/, '')

/** The card's table: each Connected probe a row (the layer's own question), then Standard and Used a row each with
 *  their probes counted step by step; every probe a row on the layer's page. A question with no probe is a row too. */
/** A layer scored by what it asks (its checks' parts) in place of its probes: how many keep it, the share, what is off
 *  check by check, how to fix the worst; the worst part first. */
function scoreTable(reads: CheckRead[]): CardTable {
  const share = (t: Total) => (t.of ? t.keep / t.of : 2)
  const parts = [...new Set(reads.flatMap(r => r.check.part ?? []))].map(part => {
    const mine = reads.filter(r => r.check.part === part)
    return { part, mine, t: totalOf(mine) }
  }).sort((a, b) => share(a.t) - share(b.t))
  return { columns: ['What', 'Keep it', 'Share', 'What is off', 'How to fix'], layout: 'breakdown', rows: parts.map(({ part, mine, t }) => {
    const off = mine.filter(r => r.n).sort((a, b) => b.n! - a.n!)
    const missing = mine.filter(r => r.n == null)
    const said = [...off.map(r => `${r.check.gap ?? r.check.short} ${r.n}`), ...(missing.length ? [`${missing.length} not measured`] : [])].join(' · ')
    const worst = off[0] ?? missing[0]
    return { id: part, cells: [
      { text: part, title: mine.map(r => r.check.rule ?? `${r.check.unit} ${r.check.wired}`).join('; ') },
      { text: t.in ? `${t.keep} of ${t.of}` : 'not measured', muted: !t.in, title: mine.map(r => `${r.check.short}: ${r.n == null ? r.why : `${r.n} off${r.of == null ? '' : ` of ${r.of} ${r.check.unit}`}`}`).join('; ') },
      t.in ? { text: shareText(t), mark: t.off ? 'idle' as const : 'done' as const } : { text: '–', muted: true },
      { text: said || 'none', title: said, ...(worst ? { href: placesHref(worst.check.reading) } : {}) },
      { text: worst?.check.fix ?? '', muted: true, title: off.map(r => r.check.fix).join('; ') },
    ] }
  }) }
}

function ladderTable(ls: { q: number; l: Ladder }[]): CardTable {
  const rows: CardTable['rows'] = []
  const of = (n: number, all: number) => ({ text: `${n} of ${all}`, mark: (n === all ? 'done' : 'idle') as 'done' | 'idle' })
  QUESTIONS.forEach((q, i) => {
    const mine = ls.filter(x => x.q === i)
    if (!mine.length) { rows.push({ id: `q-${q.name}`, cells: [{ text: q.name, title: q.asks }, { text: 'no probe', mark: 'idle', title: 'nothing measures this yet' }, { text: '–', muted: true }, { text: '–', muted: true }, { text: '–', muted: true }] }); return }
    if (i > 0) {
      const n = ladderCount(mine.map(x => x.l))
      const waiting = mine.filter(x => x.l.measured.ok !== true)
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
  // A layer card is a row of the SDK card opened up: it says which of the five it is and links back up, so a summary
  // that lays every card side by side still reads as one SDK and its five layers.
  const nth = GRID.findIndex(l => l.id === id) + 1
  const base = { id, name: title, scope: `Plugin layer ${nth} of ${GRID.length} · ${layer.has}`, every: '60 s', href: href(id), source: 'system' as const, size: 'hero' as const, at: new Date(now).toISOString(),
    link: { text: 'Plugin ›', href: href('plugin-conclusion'), title: 'the Plugin card: this layer is one of its five rows' } }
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
  // The layer's row of the book: its Connected and its Standard checks, summed as the SDK card sums them (totalOf), so
  // the five layer cards add up to the SDK card (Owner 12-08 evening).
  const reads = bookReads(src).filter(r => r.check.layer === layer.key)
  const row = totalOf(reads)
  const conn = totalOf(reads.filter(r => r.check.question === 'connected'))
  const std = totalOf(reads.filter(r => r.check.question === 'standard'))
  const chart = row.in
    ? { kind: 'segments' as const, parts: [
        { key: 'done' as const, label: 'keep it', value: row.keep, title: `${row.keep} of ${row.of} places keep the design` },
        { key: 'idle' as const, label: 'Connected gaps', value: conn.off, title: `${conn.off} of ${conn.of} places not connected` },
        { key: 'grey-2' as const, label: 'Standard drift', value: std.off, title: `${std.off} of ${std.of} places off the rules` },
      ] satisfies ChartPart[] }
    : null
  // The probes come first (Owner 12-08): how many there are, how many are shown right, how many measured; only a
  // probe that is right speaks for the layer.
  const ladders = layerLadders(layer, src, now)
  const n = ladderCount(ladders.map(x => x.l))
  const unright = ladders.filter(x => !x.l.right.ok)
  const probes = `${n.of} probe${n.of === 1 ? '' : 's'} · ${n.right} right`
  const out = row.out.length ? `${row.out.length} not in the sum` : ''
  const card: CardSummary = {
    ...base,
    // The share that keeps the design over the layer's places, 100% when none is off; its two parts beside it.
    main: row.in
      ? { value: shareText(row), unit: 'keep the design', tone: gradeOf({ good: row.keep, of: row.of }).key, grade: gradeOf({ good: row.keep, of: row.of }).word,
          // Short enough for half a row: the probes are the table's rows.
          // The gauge says how many of how many.
          aside: [partText('Connected', conn, false), partText('Standard', std, false), out].filter(Boolean).join(' · ') }
      : { value: '–', unit: 'keep the design', aside: `not measured yet · ${dueText(first.probe)} · ${probes}` },
    say: `${layer.asks} ${unright.length ? `${unright.length} of ${n.of} probes are not shown right yet, so what they measure is not proof.` : 'Every probe is shown right.'} ${!known.length ? `Connected: ${probeText(first.probe)}.` : gapped.length ? `${gapped.reduce((k, g) => k + g.gaps!, 0)} gaps.` : 'Connected: every check reads 0 gaps.'}`,
    // A layer whose checks are not all measured is not at its goal, whatever the measured ones read.
    ...(row.in && (row.off || !row.out.length) ? { gauge: { good: row.keep, of: row.of, what: 'places keep the design', was: wasOf(src, reads) } } : {}),
    unread: row.out.map(r => (r.check.question === 'connected' ? r.check.unit : r.check.short)),
    state: unright.length || gapped.length || drifting(l) ? 'watch' : known.length ? 'clear' : 'watch',
    exceptions: [],
    chart,
    table: reads.some(r => r.check.part) ? scoreTable(reads) : ladderTable(ladders),
    // Half a row each (Owner 12-08 evening): the layers read two by two under the SDK card, not one a row.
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
export const SDK_LAYER = blockModule({ ids: SDK_LAYER_BLOCKS, readings: SDK_LAYER_READINGS, build: sdkLayerBlock, card: true, sources: [SDK_DAYS_SOURCE] })
