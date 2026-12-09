/**
 * The brief as data (get_brief format=json, ledger sdk-widget-shell/I2): the same blocks and cards the text face
 * draws, built by the same code, handed over as fields so an agent reads a number instead of parsing a line. Only
 * what a reader needs is kept: no column widths, sizes or colours (those are the page's).
 */
import type { Block, Cell } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { blocksBesideCards, briefCards } from './briefCards'
import { type CardSummary, notJudged } from './cards/cardTypes'

export type BriefJsonCard = Pick<CardSummary, 'id' | 'name' | 'scope' | 'at' | 'main' | 'say' | 'state' | 'source' | 'href'> & {
  exceptions: { key: string; text: string; aside: string; href: string }[]
  side?: string[]
}
export type BriefJsonBlock = {
  id: string
  title: string
  lead?: string
  figures?: { label: string; value: string; group?: string; aside?: string }[]
  columns: string[]
  /** Each row's cell texts, in column order; a heading row is one cell. */
  rows: string[][]
  /** Indexes into rows of the heading rows (a line's API routes, its MCP tools). */
  heads?: number[]
  empty?: string
  notes?: string[]
  card?: BriefJsonCard
  source: string
}
export type BriefJson = { head: string; preset?: string; line?: string; days: number; cards: BriefJsonCard[]; blocks: BriefJsonBlock[] }


export function jsonCard(c: CardSummary): BriefJsonCard {
  return {
    id: c.id, name: c.name, scope: c.scope, at: c.at, main: c.main, say: c.say, state: notJudged(c) && c.state === 'clear' ? 'unmeasured' : c.state, source: c.source, href: c.href,
    exceptions: c.exceptions.map(e => ({ key: e.key, text: e.text, aside: e.aside, href: e.href })),
    ...(c.side?.length ? { side: c.side.map(s => (typeof s === 'string' ? s : s.text)) } : {}),
  }
}

export function jsonBlock(b: Block): BriefJsonBlock {
  const rows = b.sections ? b.sections.flatMap(s => s.rows) : b.rows
  const heads = rows.flatMap((r, i) => (r[0]?.head ? [i] : []))
  const notes = [...(b.notes ?? []), ...(b.sections ?? []).flatMap(s => s.notes)]
  return {
    id: b.id, title: b.title,
    ...(b.lead ? { lead: b.lead } : {}),
    ...(b.figures?.length ? { figures: b.figures.map(f => ({ label: f.label, value: f.value, ...(f.group ? { group: f.group } : {}), ...(f.aside ? { aside: f.aside } : {}) })) } : {}),
    columns: b.columns,
    rows: rows.map(r => r.map((c: Cell) => c.text)),
    ...(heads.length ? { heads } : {}),
    ...(b.empty ? { empty: b.empty } : {}),
    ...(notes.length ? { notes } : {}),
    ...(b.card ? { card: jsonCard(b.card) } : {}),
    source: b.source,
  }
}

/** The address's cards (as the text face's summary form) and the blocks beside them, as data. */
export function briefJson(spec: BriefSpec, all: Block[], head: string): BriefJson {
  const cards = briefCards(spec, all)
  return {
    head,
    ...(spec.preset ? { preset: spec.preset } : {}),
    ...(spec.line ? { line: spec.line } : {}),
    days: spec.days,
    cards: (cards?.cards ?? []).map(jsonCard),
    blocks: blocksBesideCards(spec, all).map(jsonBlock),
  }
}
