/*
 * The SDK's four layers (Brief spec 5a; #brief?preset=sdk): sources, reads, blocks and assembly, one card each, and
 * the SDK's conclusion over them. Each layer says how much of it is wired to the layer above, of all there is, and the
 * orphans: "the whole system shows on the blocks" is true when every layer reads 0 orphans.
 *
 * Every number is a law_scan_ui_* reading's own (GET /api/v1/readings/evaluation; scripts/ui-blocks/scan.py, run by
 * the daily laws-checkup job): the value is the orphans, the label of what the scan looked at. A reading the readout
 * has no value for says not measured, never 0 (LAW-8); one with no of label shows its orphans and says the total is
 * not read. This file only picks and lays out what the readout computed (ZONE-2).
 */

import { defineBlocks, UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Reading, READ_MISS_TEXT, failKind, muted, notMeasured, plainReason, rowsOf } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary, ChartPart } from './cards/cardTypes'
import { blockModule } from './blockModule'
import { interfaceLine } from './capabilityBlocks'

export const SDK_LAYER_BLOCKS = defineBlocks('sdk-conclusion', 'sdk-layer-sources', 'sdk-layer-reads', 'sdk-layer-blocks', 'sdk-layer-assembly')
export type SdkLayerId = (typeof SDK_LAYER_BLOCKS)[number]
type LayerId = Exclude<SdkLayerId, 'sdk-conclusion'>

/** One count of a layer: the reading, what it counts (the of), and what an orphan is. */
type Part = { reading: string; what: string; wired: string; orphan: string }
type Layer = { id: LayerId; layer: string; parts: Part[] }

/** The layers in order, each with its counts (Brief spec 5a); the first part is the card's number. */
export const SDK_LAYERS: Layer[] = [
  { id: 'sdk-layer-sources', layer: 'Sources', parts: [
    { reading: 'law_scan_ui_events_unseen', what: 'event types', wired: 'a block sees', orphan: 'no block sees' },
  ] },
  { id: 'sdk-layer-reads', layer: 'Reads', parts: [
    { reading: 'law_scan_ui_routes_no_block', what: 'GET routes', wired: 'a block reads', orphan: 'no block reads' },
    { reading: 'law_scan_ui_readings_no_block', what: 'reading names', wired: 'a block names', orphan: 'no block names' },
    { reading: 'law_scan_ui_routes_no_tool', what: 'GET routes', wired: 'an MCP tool calls', orphan: 'no MCP tool calls' },
  ] },
  { id: 'sdk-layer-blocks', layer: 'Blocks', parts: [
    { reading: 'law_scan_ui_blocks_no_summary', what: 'brief blocks', wired: 'a summary shows', orphan: 'in no summary' },
    { reading: 'law_scan_ui_widgets_outside', what: 'Console widgets', wired: 'registered', orphan: 'drawn outside the registry' },
    { reading: 'law_scan_ui_trade_widgets', what: 'Trade panels', wired: 'registered', orphan: 'in no registry' },
    { reading: 'law_scan_ui_block_lacks', what: 'registered blocks', wired: 'have every part', orphan: 'lack a part' },
  ] },
  { id: 'sdk-layer-assembly', layer: 'Assembly', parts: [
    { reading: 'law_scan_ui_skills_dangling', what: 'skill addresses', wired: 'name a block', orphan: 'name nothing' },
  ] },
]

const ALL_READINGS = SDK_LAYERS.flatMap(l => l.parts.map(p => p.reading))
export const SDK_LAYER_READINGS: Record<SdkLayerId, string[]> = {
  'sdk-conclusion': ALL_READINGS,
  ...(Object.fromEntries(SDK_LAYERS.map(l => [l.id, l.parts.map(p => p.reading)])) as Record<LayerId, string[]>),
}

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
/** The line the blocks serve: the registry's, not written here (ui_hardcoded_ids). */
const LINE = UI_BLOCKS.find(b => b.id === 'sdk-conclusion')?.line ?? ''
const href = (id: string) => `#brief?b=${id}${LINE ? `&line=${LINE}` : ''}`
/** Where the places behind a count are listed, file and line each. */
const placesHref = (reading: string) => `/api/v1/readings/law-scan/places?scan=${reading.replace(/^law_scan_/, '')}`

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

/** One part as read: orphans (the value), of (the label), or why there is no number. */
type Count = { part: Part; orphans: number | null; of: number | null; why: string }

function countOf(part: Part, rows: Reading[]): Count {
  const r = rows[0]
  if (!r || r.value == null) return { part, orphans: null, of: null, why: r?.note ?? `${part.reading}: the readout served no row` }
  const raw = r.labels?.of
  const of = raw != null && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null
  return { part, orphans: r.value, of, why: of == null ? 'the scan did not send what it looked at (of)' : '' }
}

type Read = { ok: true; counts: Map<string, Count> } | { ok: false; kind: ReturnType<typeof failKind>; why: string }

function readOf(src: BriefSources): Read {
  if (!src.evaluation.ok) return { ok: false, kind: failKind(src.evaluation.reason), why: plainReason(src.evaluation.reason).text }
  const ev = src.evaluation.data
  return { ok: true, counts: new Map(SDK_LAYERS.flatMap(l => l.parts.map(p => [p.reading, countOf(p, rowsOf(ev, p.reading))] as const))) }
}

const wiredText = (c: Count) => (c.orphans == null ? 'not measured' : c.of == null ? 'total not read' : `${c.of - c.orphans} of ${c.of}`)
const orphanCell = (c: Count): Cell => (c.orphans == null ? notMeasured(c.why) : c.orphans ? { text: String(c.orphans), tone: 'down' } : { text: '0' })
const row = (layer: string, c: Count): Cell[] => [
  { text: layer },
  { text: `${c.part.what} ${c.part.wired}` },
  c.orphans == null ? muted('–') : { text: wiredText(c), ...(c.of == null ? { title: c.why } : {}) },
  orphanCell(c),
  c.orphans ? { text: c.part.orphan, href: placesHref(c.part.reading) } : muted(c.part.orphan),
]
const COLUMNS = ['Layer', 'Wired', 'Of all', 'Orphans', 'Orphan is']
const SOURCE = `law-scan readings (GET /api/v1/readings/evaluation: ${ALL_READINGS.join(', ')}; scripts/ui-blocks/scan.py, the daily laws-checkup job)`
const NOTES = [
  'Orphans: a thing of the layer nothing in the layer above uses (Brief spec 5a). 0 in every layer is the whole system on the blocks.',
  'The places behind an orphan count, file and line each: GET /api/v1/readings/law-scan/places?scan=<scan>.',
]

/** A count's exception line: the orphans, what they are, and where they are listed. */
const exceptionOf = (c: Count): CardException => ({
  key: 'idle', text: `${c.orphans} ${c.part.what}`, aside: c.part.orphan, href: placesHref(c.part.reading),
  title: `${c.part.reading}: ${c.orphans}${c.of != null ? ` of ${c.of}` : ''} ${c.part.what} ${c.part.orphan}`,
})
const orphansOf = (cs: Count[]) => cs.reduce((n, c) => n + (c.orphans ?? 0), 0)

function layerBlock(layer: Layer, src: BriefSources, now: number): Block {
  const { id } = layer
  const title = NAME.get(id) ?? id
  const base = { id, name: title, scope: [...new Set(layer.parts.map(p => p.what))].join(', '), every: '60 s', href: href(id), source: 'system' as const, size: 's' as const, at: new Date(now).toISOString() }
  const read = readOf(src)
  if (!read.ok) {
    return { id, title, columns: COLUMNS, rows: [], empty: `readings not read: ${read.why}`, source: SOURCE,
      card: { ...base, main: { value: '–', unit: 'orphans' }, say: `${READ_MISS_TEXT[read.kind]}: ${read.why}`, state: 'unmeasured', exceptions: [], chart: null } }
  }
  const counts = layer.parts.map(p => read.counts.get(p.reading)!)
  const head = counts[0]!
  const measured = counts.filter(c => c.orphans != null)
  const orphaned = measured.filter(c => c.orphans! > 0).sort((a, b) => b.orphans! - a.orphans!)
  const chart = head.orphans != null && head.of != null && head.of > 0
    ? { kind: 'segments' as const, parts: [
        { key: 'done' as const, label: head.part.wired, value: head.of - head.orphans, title: `${head.of - head.orphans} ${head.part.what} ${head.part.wired}` },
        { key: 'idle' as const, label: head.part.orphan, value: head.orphans, title: `${head.orphans} ${head.part.what} ${head.part.orphan}` },
      ] satisfies ChartPart[] }
    : null
  const card: CardSummary = {
    ...base,
    main: head.orphans == null ? { value: '–', unit: head.part.what }
      : head.of == null ? { value: String(head.orphans), unit: `${head.part.what} ${head.part.orphan}`, tone: head.orphans ? 'idle' : 'done' }
      : { value: `${head.of - head.orphans} / ${head.of}`, unit: `${head.part.what} ${head.part.wired}`, tone: head.orphans ? 'idle' : 'done' },
    say: !measured.length ? head.why : orphaned.length ? `${orphansOf(orphaned)} orphans in ${layer.layer.toLowerCase()}.` : `Every count of ${layer.layer.toLowerCase()} is wired.`,
    state: !measured.length ? 'unmeasured' : orphaned.length ? 'watch' : 'clear',
    exceptions: orphaned.slice(0, 3).map(exceptionOf),
    chart,
    side: counts.slice(1).map(c => `${c.part.what} ${c.part.wired}: ${wiredText(c)}`),
    ...(measured.length < counts.length ? { notMeasured: counts.filter(c => c.orphans == null).map(c => c.why) } : {}),
  }
  return { id, title, columns: COLUMNS, rows: counts.map(c => row(layer.layer, c)), source: SOURCE, notes: NOTES, card,
    lead: !measured.length ? `not measured: ${head.why}` : counts.map(c => `${c.part.what} ${c.part.wired} ${wiredText(c)}`).join(' · ') }
}

function conclusionBlock(src: BriefSources, now: number): Block {
  const id = 'sdk-conclusion'
  const title = NAME.get(id) ?? id
  const iface = interfaceLine(src.capabilities, LINE)
  const gap = businessGap()
  const gapRow: Cell[] = [{ text: 'Business' }, { text: 'domains with a summary' }, { text: `${BUSINESS_DOMAINS.length - gap.without.length} of ${BUSINESS_DOMAINS.length}` }, gap.without.length ? { text: String(gap.without.length), tone: 'down' } : { text: '0' }, gap.without.length ? { text: `no summary: ${gap.without.join(', ')}` } : muted('no summary')]
  const base = { id, name: title, scope: 'sources, reads, blocks, assembly', every: '60 s', href: href(id), source: 'system' as const, size: 'hero' as const, fit: true, at: new Date(now).toISOString() }
  const read = readOf(src)
  if (!read.ok) {
    return { id, title, columns: COLUMNS, rows: [], empty: `readings not read: ${read.why}`, source: SOURCE,
      card: { ...base, main: { value: 'unknown', unit: 'layers whole' }, say: `${READ_MISS_TEXT[read.kind]}: ${read.why}`, state: 'unmeasured', exceptions: [], chart: null, side: [iface, businessText(gap)] } }
  }
  const byLayer = SDK_LAYERS.map(l => ({ l, counts: l.parts.map(p => read.counts.get(p.reading)!) }))
  const known = byLayer.filter(x => x.counts.every(c => c.orphans != null))
  const whole = known.filter(x => x.counts.every(c => c.orphans === 0))
  const all = byLayer.flatMap(x => x.counts)
  const orphaned = all.filter(c => (c.orphans ?? 0) > 0).sort((a, b) => b.orphans! - a.orphans!)
  const unread = all.filter(c => c.orphans == null)
  const legend: ChartPart[] = byLayer.map(({ l, counts }) => {
    const n = counts.every(c => c.orphans != null) ? orphansOf(counts) : null
    return { key: n == null ? 'none' : n ? 'idle' : 'done', label: l.layer, value: 0, shown: n == null ? 'not measured' : `${n} orphans`, title: counts.map(c => `${c.part.what} ${c.part.wired}: ${wiredText(c)}`).join('; '), href: href(l.id) }
  })
  const every = whole.length === SDK_LAYERS.length
  const card: CardSummary = {
    ...base,
    main: known.length ? { value: `${whole.length} of ${SDK_LAYERS.length}`, unit: 'layers whole', tone: every ? 'done' : 'idle' } : { value: 'unknown', unit: 'layers whole' },
    say: !known.length ? 'No layer is measured yet: the daily scan has sent no record.'
      : every ? 'Every layer is wired to the one above: the whole system shows on the blocks.'
      : `${orphansOf(orphaned)} orphans in ${SDK_LAYERS.length - whole.length} layers: that much of the system shows on no block.`,
    state: !known.length ? 'unmeasured' : every ? 'clear' : 'watch',
    exceptions: orphaned.slice(0, 3).map(exceptionOf),
    chart: null, legend, legendTone: true,
    side: [iface, ...byLayer.map(({ l, counts }) => ({ text: `${l.layer}: ${counts.map(c => `${c.part.what} ${wiredText(c)}`).join(', ')}`, href: href(l.id) })), businessText(gap)],
    ...(unread.length ? { notMeasured: unread.map(c => `${c.part.reading}: ${c.why}`) } : {}),
  }
  return { id, title, columns: COLUMNS, rows: [...byLayer.flatMap(({ l, counts }) => counts.map(c => row(l.layer, c))), gapRow], source: SOURCE, notes: NOTES, card,
    lead: known.length ? `${whole.length} of ${SDK_LAYERS.length} layers whole` : 'no layer measured yet' }
}

export function sdkLayerBlock(id: SdkLayerId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  void spec
  const layer = SDK_LAYERS.find(l => l.id === id)
  return layer ? layerBlock(layer, src, now) : conclusionBlock(src, now)
}

/** The SDK's layers and its conclusion (Brief spec 3b, 5a). */
export const SDK_LAYER = blockModule({ ids: SDK_LAYER_BLOCKS, readings: SDK_LAYER_READINGS, build: sdkLayerBlock, card: true })
