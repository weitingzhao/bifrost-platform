/*
 * widget-inventory (the widget shell line's block, kept by sdk-widget-shell): how many widgets the Console draws, which
 * report to the block registry and keep the widget standard, and how many are drawn outside it, where no standard reaches.
 * Read: console/ui-blocks.json and widgetsOutsideRegistry.json as this Console was built from them (no request): the
 * registry's entries, and the older pages' OpsSection sections per file, the baseline widgetInventory.test holds.
 * Every number is a count of those two lists, and the Trade frontend's panels the daily scan counts (law_scan_ui_trade_widgets,
 * GET /api/v1/readings/evaluation; none of them is in a block registry yet): with no value for it, written not measured.
 * line=<seat>: that line's blocks, one row each, with what each lacks and, once it lacks nothing, where it falls short.
 */

import { UI_BLOCKS, UI_PRESETS, defineBlocks, type RegisteredBlock } from './blockRegistry'
import type { Block, BlockFigure, BriefSources, Cell } from './briefCells'
import { muted, rowsOf } from './briefCells'
import type { CardException, CardSummary, ChartPart } from './cards/cardTypes'
import OUTSIDE from './widgetsOutsideRegistry.json'
import ACTION_AREAS from './actionAreas.json'
import { blockModule } from './blockModule'
import { enc } from './briefKit'

export const WIDGET_BLOCKS = defineBlocks('widget-inventory')
export type WidgetBlockId = (typeof WIDGET_BLOCKS)[number]
export const WIDGET_READINGS: Record<WidgetBlockId, string[]> = { 'widget-inventory': ['law_scan_ui_trade_widgets'] }

/** Where the standard is written and which checks hold it, one line each: the block's notes and its text face. */
export const WIDGET_STANDARD = [
  'standard: bifrost-ui docs/VISUAL-LANGUAGE.md, Widgets (families S/M/L/XL, S always; the frame draws every card)',
  'how to add a block: console/src/pages/brief/ADDING-A-BLOCK.md (register, block file, wire, test, open four ways)',
  'checks: blockRegistry.test (every drawn block registered), widgetContract.test (families, faces open, no per-card CSS, conclusion format), registryReads.test (reads from code), briefSourcesPlan.test (text face reads what the page reads), widgetInventory.test (a probe: records sections outside the registry that grow; a ratchet needs the Owner, LAW-1.8)',
]
const NOT_SERVED = ['the Trade frontend\'s widgets: law_scan_ui_trade_widgets has no value (the daily scan counts its <SectionPanel> panels)']
const TRADE_PLACES = '/api/v1/readings/law-scan/places?scan=ui_trade_widgets'

/** The Trade frontend's panels the daily scan counted, or null when the readout has no value for them. */
export function tradeWidgetsOf(src: BriefSources | undefined): number | null {
  if (!src?.evaluation?.ok) return null
  const r = rowsOf(src.evaluation.data, 'law_scan_ui_trade_widgets')[0]
  return r?.value ?? null
}

const HREF = '#brief?b=widget-inventory'

/**
 * Which of its parts a registered block lacks (Brief spec 1a, have or lack: the delivery standard), in short words;
 * empty when it has them all. Registered (A) is given here; system numbers (B) and the text face (D) are held by
 * registryReads.test and briefSourcesPlan.test for every block, so they are not counted again. A scene shows the whole
 * and has no one conclusion to say, so it needs no card (W3).
 */
const needsCard = (b: RegisteredBlock) => b.kind !== 'scene'

export function lacks(b: RegisteredBlock): string[] {
  const out: string[] = []
  if (!b.families?.includes('S')) out.push('no S')
  if (!b.summary && needsCard(b)) out.push('no card')
  if (!b.ask?.length) out.push('no ask')
  if (!b.line) out.push('no line')
  return out
}

/** How a block with every part falls short (spec 1a, how good), apart from what it lacks: asks not in his words. */
export function weak(b: RegisteredBlock): string[] {
  return b.ask?.length && b.ask_source !== 'said' ? ['asks guessed'] : []
}

type LineRow = { line: string; blocks: number; products: string[]; noCard: number; whole: number; guessed: number }

function byLine(blocks: readonly RegisteredBlock[]): LineRow[] {
  const m = new Map<string, LineRow>()
  for (const b of blocks) {
    const r = m.get(b.line) ?? { line: b.line, blocks: 0, products: [], noCard: 0, whole: 0, guessed: 0 }
    r.blocks++
    if (!r.products.includes(b.product)) r.products.push(b.product)
    if (!b.summary && needsCard(b)) r.noCard++
    if (!lacks(b).length) {
      r.whole++
      if (weak(b).length) r.guessed++
    }
    m.set(b.line, r)
  }
  return [...m.values()].sort((a, b) => b.blocks - a.blocks || a.line.localeCompare(b.line))
}

/** The sections outside the registry by folder (the first two parts of the path under console/src), most first. */
export function outsideByFolder(files: Record<string, number>): { folder: string; sections: number; files: number }[] {
  const m = new Map<string, { folder: string; sections: number; files: number }>()
  for (const [f, n] of Object.entries(files)) {
    const folder = f.split('/').slice(0, 2).join('/')
    const r = m.get(folder) ?? { folder, sections: 0, files: 0 }
    r.sections += n
    r.files++
    m.set(folder, r)
  }
  return [...m.values()].sort((a, b) => b.sections - a.sections || a.folder.localeCompare(b.folder))
}

export function widgetBlock(_id: WidgetBlockId, line: string | null | undefined, now = Date.now(), blocks: readonly RegisteredBlock[] = UI_BLOCKS, outside: Record<string, number> = OUTSIDE as Record<string, number>, trade: number | null = null): Block {
  const lines = byLine(blocks)
  const folders = outsideByFolder(outside)
  const consoleOutside = folders.reduce((s, f) => s + f.sections, 0)
  // Every widget drawn outside a registry: the Console's sections, and the Trade panels once the scan has counted them.
  const outsideN = consoleOutside + (trade ?? 0)
  const outsideFiles = Object.keys(outside).length
  const actionSections = Object.values(ACTION_AREAS as Record<string, { sections: number }>).reduce((n, a) => n + a.sections, 0)
  const cards = blocks.filter(needsCard).length
  const withCard = blocks.filter(b => b.summary && needsCard(b)).length
  const whole = blocks.filter(b => !lacks(b).length)
  const keeps = whole.length
  const said = whole.filter(b => !weak(b).length).length
  const products = [...new Set(blocks.map(b => b.product))]
  const figures: BlockFigure[] = [
    { value: String(blocks.length), label: 'blocks registered', aside: `${products.length} products · ${UI_PRESETS.length} presets`, title: products.map(p => `${p} ${blocks.filter(b => b.product === p).length}`).join(' · '), group: 'Registry' },
    { value: String(lines.length), label: 'lines keep blocks', group: 'Registry' },
    { value: `${keeps}/${blocks.length + outsideN}`, label: 'of every widget drawn', aside: 'registered with every part', title: 'Brief spec 1a: have or lack counts every widget drawn; a section outside the registry lacks every part. The daily scan reports the outside ones as law_scan_ui_widgets_outside', ...(keeps < blocks.length + outsideN ? { tone: 'down' as const } : {}), group: 'Have' },
    { value: `${keeps}/${blocks.length}`, label: 'have every part', aside: 'S, a card, an ask, a line', ...(keeps < blocks.length ? { tone: 'down' as const } : {}), group: 'Have' },
    { value: `${withCard}/${cards}`, label: 'have a card (summary)', aside: 'scenes need none', ...(withCard < cards ? { tone: 'down' as const } : {}), group: 'Have' },
    { value: `${said}/${keeps}`, label: 'asks from the Owner\'s words', aside: 'of those with every part; the rest guessed', ...(said < keeps ? { tone: 'down' as const } : {}), group: 'Good' },
    { value: String(consoleOutside), label: 'sections outside the registry', aside: `in ${outsideFiles} files`, title: 'OpsSection on the older Console pages; widgetInventory.test records any that grow (a probe)', ...(outsideN ? { tone: 'down' as const } : {}), group: 'Outside' },
    { value: String(actionSections), label: 'action areas, not widgets', aside: `in ${Object.keys(ACTION_AREAS).length} files`, title: 'actionAreas.json: where the Owner approves or answers; each names the registered block that shows the same read-only (spec 1a)', group: 'Outside' },
    trade == null
      ? { value: 'not measured', label: 'Trade frontend widgets', tone: 'muted', group: 'Outside' }
      : { value: String(trade), label: 'Trade frontend widgets', aside: 'in no block registry', title: 'law_scan_ui_trade_widgets: <SectionPanel> panels bifrost-trade-frontend draws, counted by the daily scan', ...(trade ? { tone: 'down' as const } : {}), group: 'Outside' },
  ]
  const lineFilters = lines.map(r => ({ label: r.line, href: `${HREF}&line=${enc(r.line)}`, on: r.line === line, group: 'Line' }))
  const notes = [
    ...WIDGET_STANDARD,
    `outside the registry by folder: ${folders.map(f => `${f.folder} ${f.sections}`).join(', ')}`,
    ...(trade == null ? NOT_SERVED.map(x => `not measured: ${x}`) : []),
  ]
  const parts: ChartPart[] = ([
    { key: 'done', label: 'every part', value: keeps, title: 'registered, with S, a card, an ask and a line' },
    { key: 'waiting', label: 'lack some', value: blocks.length - keeps, title: 'registered, lacking S, a card, an ask or a line' },
    { key: 'you', label: 'outside', value: consoleOutside, title: 'Console sections outside the registry' },
    { key: 'idle', label: 'Trade', value: trade ?? 0, title: 'Trade frontend panels, in no block registry' },
  ] as ChartPart[]).filter(p => p.value > 0)
  const exceptions: CardException[] = [
    ...folders.map(f => ({ key: 'you' as const, text: f.folder, aside: `${f.sections} outside`, href: HREF, n: f.sections })),
    ...(trade ? [{ key: 'idle' as const, text: 'bifrost-trade-frontend', aside: `${trade} outside`, href: TRADE_PLACES, n: trade }] : []),
  ].sort((a, b) => b.n - a.n).slice(0, 3).map(({ n: _n, ...e }) => e)
  const card: CardSummary = {
    id: 'widget-inventory', name: 'Widgets', scope: 'whole Console · as built', at: new Date(now).toISOString(), every: 'when built',
    main: trade == null ? { value: '–', unit: '' } : { value: String(blocks.length + outsideN), unit: 'widgets', aside: `${blocks.length} registered · ${outsideN} outside` },
    say: trade == null ? `the Trade frontend's widgets are not counted yet; ${keeps} of ${blocks.length} registered and ${consoleOutside} Console sections are` : `${keeps} of ${blocks.length + outsideN} widgets drawn keep the standard (${keeps} of ${blocks.length} registered have every part); ${consoleOutside} Console sections in ${outsideFiles} files${trade == null ? '' : ` and ${trade} Trade panels`} no standard reaches`,
    // Every widget drawn is the whole; without the Trade panels it is not, so no share of it is said.
    ...(trade == null ? {} : { gauge: { good: keeps, of: blocks.length + outsideN, what: 'widgets are registered with every part', was: null } }),
    state: trade == null ? 'unmeasured' : outsideN || keeps < blocks.length ? 'watch' : 'clear',
    exceptions, chart: parts.length ? { kind: 'segments', parts, tall: true } : null,
    href: HREF, source: 'system', size: 'hero', family: 'L', ...(trade == null ? { notMeasured: NOT_SERVED } : {}),
  }
  const base = { id: 'widget-inventory' as const, wholeInText: true as const, source: 'console/ui-blocks.json and widgetsOutsideRegistry.json, as this Console was built; the Trade panels from law_scan_ui_trade_widgets (GET /api/v1/readings/evaluation)', figures, filters: lineFilters, notes, wide: true, card }
  if (line) {
    const mine = blocks.filter(b => b.line === line)
    return {
      ...base, title: `Widgets ${line} keeps`, columns: ['Block', 'Product', 'Families', 'Lacks', 'Falls short'],
      rows: mine.map((b): Cell[] => {
        const l = lacks(b)
        const w = weak(b)
        return [
          { text: b.name, sub: b.id, href: b.url, title: b.answers }, { text: b.product }, { text: b.families.join(' ') },
          l.length ? { text: l.join(', '), tone: 'down' } : muted('every part', 'S, a card, an ask, a line'),
          l.length ? muted('–', 'judged once it has every part') : w.length ? { text: w.join(', '), tone: 'down' } : muted('good', 'asks from his words'),
        ]
      }),
      ...(mine.length ? {} : { empty: `${line} keeps no registered block` }),
    }
  }
  const rows: Cell[][] = [
    [{ text: 'Registered, by line', head: true, span: 6 }],
    ...lines.map((r): Cell[] => [
      { text: r.line, href: `${HREF}&line=${enc(r.line)}` }, { text: String(r.blocks) }, { text: r.products.join(', ') },
      { text: `${r.whole}/${r.blocks}`, ...(r.whole < r.blocks ? { tone: 'down' as const } : {}) },
      r.noCard ? { text: String(r.noCard), tone: 'down' } : muted('0', 'every block has a card'),
      r.guessed ? { text: `${r.guessed}/${r.whole}`, tone: 'down' } : muted(r.whole ? '0' : '–', 'of those with every part, asks guessed'),
    ]),
    [{ text: 'Outside the registry, by folder (OpsSection)', head: true, span: 6 }],
    ...folders.map((f): Cell[] => [{ text: f.folder }, { text: String(f.sections), tone: 'down' }, { text: `${f.files} files` }, muted('–', 'no standard reaches it'), muted('–'), muted('–')]),
    [{ text: 'Outside any registry: the Trade frontend (SectionPanel)', head: true, span: 6 }],
    [{ text: 'bifrost-trade-frontend', href: TRADE_PLACES }, trade == null ? muted('not measured', NOT_SERVED[0]) : { text: String(trade), ...(trade ? { tone: 'down' as const } : {}) }, { text: 'trade' }, muted('–', 'no standard reaches it'), muted('–'), muted('–')],
  ]
  return { ...base, title: 'Widgets: how many, which have every part, and how good', columns: ['Line or folder', 'Widgets', 'Products', 'Every part', 'No card', 'Asks guessed'], rows }
}

/** The widget inventory (Brief spec 3b). */
export const WIDGET = blockModule({ ids: WIDGET_BLOCKS, readings: WIDGET_READINGS, build: (id, spec, src) => widgetBlock(id, spec.line, Date.now(), UI_BLOCKS, OUTSIDE as Record<string, number>, tradeWidgetsOf(src)), card: true })
