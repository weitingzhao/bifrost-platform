/*
 * The SDK's conclusion and its four layer blocks (#brief?preset=sdk; Brief spec 5b), drawn from the frame of
 * sdkGrid.ts: four layers × three questions (Connected, Standard, Used).
 *   sdk-conclusion   the matrix: a row a layer, a cell a question, each cell its share and its verdict
 *   sdk-layer-*      one layer: what it asks and has, then the three questions as three sections; under Connected
 *                    each check's gaps by the line they belong to, linked to the places (file and line each)
 * A cell nothing measures says so; a reading with no record says not measured, never 0 (LAW-8). This file lays out
 * what sdkGrid read (ZONE-2).
 */

import { defineBlocks, UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, muted, notMeasured } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary, CardTable, ChartPart } from './cards/cardTypes'
import { blockModule } from './blockModule'
import { driftOf, SDK_RULE_LIST } from './sdkRulesBlock'
import { type Ladder, ladderCount, ladderOf, PROBE_META, PROBE_SINCE } from './sdkProbes'
import { rowsOf } from './briefCells'
import {
  type Gauge, type GridCell, type GridLayer, type GridLayerId, type LayerRead, type UseRead, GRID, GRID_READINGS, QUESTIONS,
  byLineText, connected, gapsByLine, gridRead, gridReadings, measured, pct, placesHref, probeText, rulesCell, usedCell, wiredCell,
} from './sdkGrid'

export const SDK_LAYER_BLOCKS = defineBlocks('sdk-conclusion', 'sdk-layer-sources', 'sdk-layer-reads', 'sdk-layer-blocks', 'sdk-layer-assembly')
export type SdkLayerId = (typeof SDK_LAYER_BLOCKS)[number]

export const SDK_LAYER_READINGS: Record<SdkLayerId, string[]> = {
  'sdk-conclusion': GRID_READINGS,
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
const cardCellOf = (c: GridCell, link: string): CardTable['rows'][number]['cells'][number] =>
  // A probe that is due says so in its words, with a grey dot: the frame's "not measured" tag would hide that there is a probe.
  ({ text: c.text, mark: c.verdict, title: c.title, href: link })

/** The biggest gaps, most first, as card exceptions linked to their places. */
const gapExceptions = (ls: LayerRead[]): CardException[] => ls.flatMap(l => l.wired)
  .filter(g => (g.gaps ?? 0) > 0).sort((a, b) => b.gaps! - a.gaps!)
  .map(g => ({ key: 'idle' as const, text: `${g.gaps} ${g.check.what}`, aside: g.check.gap, href: placesHref(g.check.reading), title: `${g.check.reading}: the places, file and line each` }))

// The conclusion

// The probes before the questions (Owner 12-08): how many a layer has and how many are shown right, then what they read.
function probesCell(ls: { l: Ladder }[], link: string): CardTable['rows'][number]['cells'][number] {
  const n = ladderCount(ls.map(x => x.l))
  const wrong = ls.filter(x => !x.l.right.ok).map(x => `${x.l.reading}: ${x.l.right.text}`)
  return { text: `${n.of} · ${n.right} right · ${n.measured} measured`, mark: n.right === n.of && !ls.some(x => x.l.measured.ok === false) ? 'done' : 'idle', href: link, title: wrong.length ? `not shown right: ${wrong.join('; ')}` : 'every probe is shown right' }
}

function matrix(ls: LayerRead[], src: BriefSources, now: number): CardTable {
  return {
    columns: ['Layer', 'Probes', ...QUESTIONS.map(q => q.name)], layout: 'matrix',
    rows: ls.map(l => ({ id: l.layer.id, href: href(l.layer.id), cells: [
      { text: l.layer.layer, href: href(l.layer.id), title: l.layer.asks },
      probesCell(layerLadders(l.layer, src, now), href(l.layer.id)),
      cardCellOf(wiredCell(l), href(l.layer.id)),
      cardCellOf(rulesCell(l), href(l.layer.id)),
      cardCellOf(usedCell(l), href(l.layer.id)),
    ] })),
    legend: { note: 'A row a layer, a column a question; a cell is the share that passes, its dot the verdict.', fold: true, groups: [
      { head: 'Probes', words: [{ word: 'right', means: 'a test shows it counts the right thing and it sees the whole of what it counts' }, { word: 'measured', means: 'it has a number in the window' }] },
      { head: 'Questions', words: QUESTIONS.map(q => ({ word: q.name, means: q.asks })) },
      { head: 'Layers', words: GRID.map(l => ({ word: l.layer, means: `${l.asks} (${l.has})` })) },
    ] },
  }
}

function conclusionBlock(src: BriefSources, now: number): Block {
  const id = 'sdk-conclusion'
  const title = NAME.get(id) ?? id
  const gap = businessGap()
  const base = { id, name: title, scope: 'four layers × three questions', every: '60 s', href: href(id), source: 'system' as const, size: 'hero' as const, fit: true, at: new Date(now).toISOString() }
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
  const gaps = ls.flatMap(l => l.wired).reduce((n, g) => n + (g.gaps ?? 0), 0)
  const card: CardSummary = {
    ...base,
    main: known.length
      ? { value: `${whole.length} of ${ls.length}`, unit: 'connected', tone: every ? 'done' : 'idle' }
      : { value: `– of ${ls.length}`, unit: 'connected', aside: (() => { const n = ladderCount(ls.flatMap(l => layerLadders(l.layer, src, now).map(x => x.l))); return `${n.of} probes · ${n.right} right · ${n.measured} measured` })() },
    say: !known.length ? `Every Connected check has a probe, none has measured yet (${probeText(ls[0]!.wired[0]!.probe)}); Standard and Used read now.`
      : every ? 'Every layer is connected to the one above: the whole system shows on the blocks.'
      : `${gaps} gaps across ${ls.length - whole.length} layers: each cell links to its layer, each gap to its places.`,
    state: known.length && every && !gap.without.length ? 'clear' : 'watch',
    // The business domains are the side line; the exceptions are the gaps alone, so nothing folds under +1 more.
    exceptions: gapExceptions(ls).slice(0, 3),
    chart: null,
    side: [businessText(gap)],
    table: matrix(ls, src, now),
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
    // The unit stays one word: the tab above the cards shows it (BRIEF-SPEC 5e); the three steps go beside it.
    main: { value: String(n.of), unit: `probe${n.of === 1 ? '' : 's'}`, aside: `${n.has} has · ${n.right} right · ${n.measured} measured` },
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
