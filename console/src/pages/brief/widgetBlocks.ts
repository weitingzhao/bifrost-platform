/*
 * widget-inventory (the widget shell line's block, kept by sdk-widget-shell): how many widgets the Console draws, which
 * report to the block registry and keep the widget standard, and how many are drawn outside it, where no standard reaches.
 * Read: console/ui-blocks.json and widgetsOutsideRegistry.json as this Console was built from them (no request): the
 * registry's entries, and the older pages' OpsSection sections per file, the baseline widgetInventory.test holds.
 * Every number is a count of those two lists. What neither serves is written not measured: the Trade frontend's widgets.
 * line=<seat>: that line's blocks, one row each, with what each misses of the standard.
 */

import { UI_BLOCKS, UI_PRESETS, defineBlocks, type RegisteredBlock } from './blockRegistry'
import type { Block, BlockFigure, Cell } from './briefCells'
import { muted } from './briefCells'
import type { CardException, CardSummary, ChartPart } from './cards/cardTypes'
import OUTSIDE from './widgetsOutsideRegistry.json'

export const WIDGET_BLOCKS = defineBlocks('widget-inventory')
export type WidgetBlockId = (typeof WIDGET_BLOCKS)[number]
export const isWidgetBlock = (id: string): id is WidgetBlockId => (WIDGET_BLOCKS as readonly string[]).includes(id)
export const WIDGET_READINGS: Record<WidgetBlockId, string[]> = { 'widget-inventory': [] }

/** Where the standard is written and which checks hold it, one line each: the block's notes and its text face. */
export const WIDGET_STANDARD = [
  'standard: bifrost-ui docs/VISUAL-LANGUAGE.md, Widgets (families S/M/L/XL, S always; the frame draws every card)',
  'how to add a block: console/src/pages/brief/ADDING-A-BLOCK.md (register, block file, wire, test, open four ways)',
  'checks: blockRegistry.test (every drawn block registered), widgetContract.test (families, faces open, no per-card CSS, conclusion format), registryReads.test (reads from code), briefSourcesPlan.test (text face reads what the page reads), widgetInventory.test (a probe: records sections outside the registry that grow; a ratchet needs the Owner, LAW-1.8)',
]
const NOT_SERVED = ['the Trade frontend\'s widgets (bifrost-trade-frontend is not counted yet)']

const enc = encodeURIComponent
const HREF = '#brief?b=widget-inventory'

/** What a registered block misses of the standard, in short words; empty when it keeps all of it. */
export function misses(b: RegisteredBlock): string[] {
  const out: string[] = []
  if (!b.families?.includes('S')) out.push('no S')
  if (!b.summary) out.push('no card')
  if (b.ask_source !== 'said') out.push('asks guessed')
  if (!b.line) out.push('no line')
  return out
}

type LineRow = { line: string; blocks: number; products: string[]; noCard: number; guessed: number; keeps: number }

function byLine(blocks: readonly RegisteredBlock[]): LineRow[] {
  const m = new Map<string, LineRow>()
  for (const b of blocks) {
    const r = m.get(b.line) ?? { line: b.line, blocks: 0, products: [], noCard: 0, guessed: 0, keeps: 0 }
    r.blocks++
    if (!r.products.includes(b.product)) r.products.push(b.product)
    if (!b.summary) r.noCard++
    if (b.ask_source !== 'said') r.guessed++
    if (!misses(b).length) r.keeps++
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

export function widgetBlock(_id: WidgetBlockId, line: string | null | undefined, now = Date.now(), blocks: readonly RegisteredBlock[] = UI_BLOCKS, outside: Record<string, number> = OUTSIDE as Record<string, number>): Block {
  const lines = byLine(blocks)
  const folders = outsideByFolder(outside)
  const outsideN = folders.reduce((s, f) => s + f.sections, 0)
  const outsideFiles = Object.keys(outside).length
  const withCard = blocks.filter(b => b.summary).length
  const said = blocks.filter(b => b.ask_source === 'said').length
  const keeps = blocks.filter(b => !misses(b).length).length
  const products = [...new Set(blocks.map(b => b.product))]
  const figures: BlockFigure[] = [
    { value: String(blocks.length), label: 'blocks registered', aside: `${products.length} products · ${UI_PRESETS.length} presets`, title: products.map(p => `${p} ${blocks.filter(b => b.product === p).length}`).join(' · '), group: 'Registry' },
    { value: String(lines.length), label: 'lines keep blocks', group: 'Registry' },
    { value: `${keeps}/${blocks.length}`, label: 'keep the whole standard', aside: 'S, a card, asks from his words, a line', ...(keeps < blocks.length ? { tone: 'down' as const } : {}), group: 'Standard' },
    { value: `${withCard}/${blocks.length}`, label: 'have a card (summary)', ...(withCard < blocks.length ? { tone: 'down' as const } : {}), group: 'Standard' },
    { value: `${said}/${blocks.length}`, label: 'asks from the Owner\'s words', aside: 'the rest guessed', ...(said < blocks.length ? { tone: 'down' as const } : {}), group: 'Standard' },
    { value: String(outsideN), label: 'sections outside the registry', aside: `in ${outsideFiles} files`, title: 'OpsSection on the older Console pages; widgetInventory.test records any that grow (a probe)', ...(outsideN ? { tone: 'down' as const } : {}), group: 'Outside' },
    { value: 'not measured', label: 'Trade frontend widgets', tone: 'muted', group: 'Outside' },
  ]
  const lineFilters = lines.map(r => ({ label: r.line, href: `${HREF}&line=${enc(r.line)}`, on: r.line === line, group: 'Line' }))
  const notes = [
    ...WIDGET_STANDARD,
    `outside the registry by folder: ${folders.map(f => `${f.folder} ${f.sections}`).join(', ')}`,
    ...NOT_SERVED.map(x => `not measured: ${x}`),
  ]
  const parts: ChartPart[] = ([
    { key: 'done', label: 'keep it', value: keeps, title: 'registered, keeping the whole standard' },
    { key: 'waiting', label: 'miss some', value: blocks.length - keeps, title: 'registered, missing a card, his words or a line' },
    { key: 'you', label: 'outside', value: outsideN, title: 'sections outside the registry' },
  ] as ChartPart[]).filter(p => p.value > 0)
  const exceptions: CardException[] = folders.slice(0, 3).map(f => ({ key: 'you', text: f.folder, aside: `${f.sections} outside`, href: HREF }))
  const card: CardSummary = {
    id: 'widget-inventory', name: 'Widgets', scope: 'whole Console · as built', at: new Date(now).toISOString(), every: 'when built',
    main: { value: String(blocks.length + outsideN), unit: 'widgets', aside: `${blocks.length} registered · ${outsideN} outside` },
    say: `${keeps} of ${blocks.length} registered keep the whole standard; ${outsideN} sections in ${outsideFiles} files no standard reaches`,
    state: outsideN || keeps < blocks.length ? 'watch' : 'clear',
    exceptions, chart: parts.length ? { kind: 'segments', parts, tall: true } : null,
    href: HREF, source: 'system', size: 'hero', notMeasured: NOT_SERVED,
  }
  const base = { id: 'widget-inventory' as const, source: 'console/ui-blocks.json and widgetsOutsideRegistry.json, as this Console was built', figures, filters: lineFilters, notes, wide: true, card }
  if (line) {
    const mine = blocks.filter(b => b.line === line)
    return {
      ...base, title: `Widgets ${line} keeps`, columns: ['Block', 'Product', 'Families', 'Misses'],
      rows: mine.map((b): Cell[] => {
        const m = misses(b)
        return [{ text: b.name, sub: b.id, href: b.url, title: b.answers }, { text: b.product }, { text: b.families.join(' ') }, m.length ? { text: m.join(', '), tone: 'down' } : muted('keeps it', 'S, a card, asks from his words, a line')]
      }),
      ...(mine.length ? {} : { empty: `${line} keeps no registered block` }),
    }
  }
  const rows: Cell[][] = [
    [{ text: 'Registered, by line', head: true, span: 6 }],
    ...lines.map((r): Cell[] => [
      { text: r.line, href: `${HREF}&line=${enc(r.line)}` }, { text: String(r.blocks) }, { text: r.products.join(', ') },
      { text: `${r.keeps}/${r.blocks}`, ...(r.keeps < r.blocks ? { tone: 'down' as const } : {}) },
      r.noCard ? { text: String(r.noCard), tone: 'down' } : muted('0', 'every block has a card'),
      r.guessed ? { text: String(r.guessed), tone: 'down' } : muted('0', 'every ask is from his words'),
    ]),
    [{ text: 'Outside the registry, by folder (OpsSection)', head: true, span: 6 }],
    ...folders.map((f): Cell[] => [{ text: f.folder }, { text: String(f.sections), tone: 'down' }, { text: `${f.files} files` }, muted('–', 'no standard reaches it'), muted('–'), muted('–')]),
  ]
  return { ...base, title: 'Widgets: how many, and which keep the standard', columns: ['Line or folder', 'Widgets', 'Products', 'Keep the standard', 'No card', 'Asks guessed'], rows }
}
