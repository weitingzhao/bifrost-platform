/*
 * widget-inventory (kept by sdk-widget-shell): how many widgets there are, how many have every part the standard asks,
 * and what each line's lack. A section of the Console's own pages and a panel of Trade's are neither's: they are counted
 * by nobody here (m_01M9HBH2HN). Read: how many lack a part, of how many, from the daily scan of main
 * (law_scan_ui_block_lacks); each line's, from console/ui-blocks.json as this was built from it (no request).
 * line=<seat>: that line's blocks, one row each, with what each lacks and, once it lacks nothing, where it falls short.
 */

import { UI_BLOCKS, UI_PRESETS, defineBlocks, type RegisteredBlock } from './blockRegistry'
import type { Block, BlockFigure, BriefSources, Cell } from './briefCells'
import { muted, rowsOf } from './briefCells'
import type { CardException, CardSummary, ChartPart } from './cards/cardTypes'
import { blockModule } from './blockModule'
import { enc } from './briefKit'

export const WIDGET_BLOCKS = defineBlocks('widget-inventory')
export type WidgetBlockId = (typeof WIDGET_BLOCKS)[number]
export const WIDGET_READINGS: Record<WidgetBlockId, string[]> = { 'widget-inventory': ['law_scan_ui_block_lacks'] }

/** Where the standard is written and which checks hold it, one line each: the block's notes and its text face. */
export const WIDGET_STANDARD = [
  'standard: bifrost-ui docs/VISUAL-LANGUAGE.md, Widgets (families S/M/L/XL, S always; the frame draws every card)',
  'how to add a block: console/src/pages/brief/ADDING-A-BLOCK.md (register, block file, wire, test, open four ways)',
  'checks: blockRegistry.test (every drawn block registered), widgetContract.test (families, faces open, no per-card CSS, conclusion format), registryReads.test (reads from code), briefSourcesPlan.test (text face reads what the page reads)',
]
const NOT_READ = 'how many lack a part was not read (law_scan_ui_block_lacks)'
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

/** How many widgets the last daily scan of main found short of a part, of how many; null when the readout has neither. */
export function scannedOf(src: BriefSources | undefined): { lack: number; of: number } | null {
  const r = src?.evaluation?.ok ? rowsOf(src.evaluation.data, 'law_scan_ui_block_lacks')[0] : undefined
  return r?.value == null || !r.labels?.of ? null : { lack: r.value, of: Number(r.labels.of) }
}

export function widgetBlock(_id: WidgetBlockId, line: string | null | undefined, now = Date.now(), blocks: readonly RegisteredBlock[] = UI_BLOCKS, scan: { lack: number; of: number } | null = null): Block {
  const lines = byLine(blocks)
  const cards = blocks.filter(needsCard).length
  const withCard = blocks.filter(b => b.summary && needsCard(b)).length
  const whole = blocks.filter(b => !lacks(b).length)
  const keeps = whole.length
  const said = whole.filter(b => !weak(b).length).length
  const products = [...new Set(blocks.map(b => b.product))]
  const figures: BlockFigure[] = [
    { value: String(blocks.length), label: 'blocks registered', aside: `${products.length} products · ${UI_PRESETS.length} presets`, title: products.map(p => `${p} ${blocks.filter(b => b.product === p).length}`).join(' · '), group: 'Registry' },
    { value: String(lines.length), label: 'lines keep blocks', group: 'Registry' },
    { value: `${keeps}/${blocks.length}`, label: 'have every part', aside: 'S, a card, an ask, a line', ...(keeps < blocks.length ? { tone: 'down' as const } : {}), group: 'Have' },
    { value: `${withCard}/${cards}`, label: 'have a card (summary)', aside: 'scenes need none', ...(withCard < cards ? { tone: 'down' as const } : {}), group: 'Have' },
    { value: `${said}/${keeps}`, label: 'asks from the Owner\'s words', aside: 'of those with every part; the rest guessed', ...(said < keeps ? { tone: 'down' as const } : {}), group: 'Good' },
  ]
  const lineFilters = lines.map(r => ({ label: r.line, href: `${HREF}&line=${enc(r.line)}`, on: r.line === line, group: 'Line' }))
  const notes = [...WIDGET_STANDARD]
  const parts: ChartPart[] = ([
    { key: 'done', label: 'every part', value: keeps, title: 'S, a card, an ask and a line' },
    { key: 'waiting', label: 'lack some', value: blocks.length - keeps, title: 'lacking S, a card, an ask or a line' },
  ] as ChartPart[]).filter(p => p.value > 0)
  const exceptions: CardException[] = lines.filter(r => r.whole < r.blocks).sort((a, b) => b.blocks - b.whole - (a.blocks - a.whole)).slice(0, 3)
    .map(r => ({ key: 'waiting' as const, text: r.line, aside: `${r.blocks - r.whole} short of a part`, href: `${HREF}&line=${enc(r.line)}` }))
  const card: CardSummary = {
    id: 'widget-inventory', name: 'Widgets', scope: 'every widget · main', at: new Date(now).toISOString(), every: 'a day',
    ...(scan ? {
      main: { value: String(scan.of - scan.lack), unit: `of ${scan.of} widgets`, aside: 'with every part' },
      say: scan.lack ? `${scan.lack} ${scan.lack === 1 ? 'lacks' : 'lack'} a part${exceptions[0] ? `; ${exceptions[0].text} has the most of them` : ''}.` : 'Every widget has every part.',
      gauge: { good: scan.of - scan.lack, of: scan.of, what: 'widgets have every part', was: null },
      state: scan.lack ? 'watch' as const : 'clear' as const,
    } : { main: { value: '–', unit: '' }, say: NOT_READ, state: 'unmeasured' as const, notMeasured: [NOT_READ] }),
    exceptions, chart: { kind: 'segments', parts, tall: true },
    href: HREF, source: 'system', size: 'hero', family: 'L',
  }
  const base = { id: 'widget-inventory' as const, wholeInText: true as const, source: 'law_scan_ui_block_lacks (GET /api/v1/readings/evaluation); each line from console/ui-blocks.json, as this was built', figures, filters: lineFilters, notes, wide: true, card }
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
  const rows: Cell[][] = lines.map((r): Cell[] => [
    { text: r.line, href: `${HREF}&line=${enc(r.line)}` }, { text: String(r.blocks) }, { text: r.products.join(', ') },
    { text: `${r.whole}/${r.blocks}`, ...(r.whole < r.blocks ? { tone: 'down' as const } : {}) },
    r.noCard ? { text: String(r.noCard), tone: 'down' } : muted('0', 'every block has a card'),
    r.guessed ? { text: `${r.guessed}/${r.whole}`, tone: 'down' } : muted(r.whole ? '0' : '–', 'of those with every part, asks guessed'),
  ])
  return { ...base, title: 'Widgets: how many, which have every part, and how good', columns: ['Line', 'Widgets', 'Products', 'Every part', 'No card', 'Asks guessed'], rows }
}

/** The widget inventory (Brief spec 3b). */
export const WIDGET = blockModule({ ids: WIDGET_BLOCKS, readings: WIDGET_READINGS, build: (id, spec, src) => widgetBlock(id, spec.line, Date.now(), UI_BLOCKS, scannedOf(src)), card: true })
