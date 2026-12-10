/*
 * A block that reads one source of its own (blockSource.ts, Brief spec 3b): its file says what the source answers and
 * how that is laid out, a table and a card face, and nothing else. What every such block does the same way is here
 * once: its name and address from the registry, a failed read that says why and never reads 0 (LAW-8), the card's
 * frame, the module. new_block.py --source writes a file that uses it.
 */

import { addressOf } from './engineReads'
import { BLOCK_NAME } from './blockRegistry'
import { blockModule, noReadings, type BlockModule } from './blockModule'
import type { BlockSource } from './blockSource'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, failKind, muted, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { isObj } from './briefKit'
import type { CardSummary } from './cards/cardTypes'

/** What a block lays out of a good answer: its rows, and whatever of the block is not the same for every answer. */
export type Face = Partial<Omit<Block, 'id' | 'card' | 'rows'>> & { rows: Block['rows'] }
/** What its card says of a good answer; the rest of the card (id, name, scope, address, size S, no exceptions, no
 *  chart, as of now) is the frame's unless it says otherwise. */
export type CardFace = Pick<CardSummary, 'main' | 'say' | 'state'> & Partial<Omit<CardSummary, 'id' | 'name' | 'scope' | 'href' | 'source'>>

export type SourceBlock<I extends string, T> = {
  ids: readonly I[]
  source: BlockSource<T>
  /** The card's scope: what it counts. */
  scope: string
  /** The unit beside the card's dash when the source was not read. */
  unit?: string
  /** The table's columns and the like, the same whether the source was read or not. */
  frame?: Partial<Omit<Block, 'id' | 'card' | 'rows'>>
  table: (answer: T, now: number) => Face
  card: (answer: T, now: number) => CardFace
}

/** A source block's module, its build callable by a test with the time it wants. */
export type SourceBlockModule<I extends string> = BlockModule<I, true> & { build: (id: I, spec: BriefSpec, src: BriefSources, now?: number) => Block }

export function sourceBlock<I extends string, T>(d: SourceBlock<I, T>): SourceBlockModule<I> {
  const { engine, label, of } = d.source
  const from = `${addressOf(engine).split('?')[0]} (engine ${engine.group} · ${engine.name})`
  const build = (id: I, _spec: BriefSpec, src: BriefSources, now = Date.now()): Block => {
    const r = of(src)
    const at = new Date(now).toISOString()
    const block = { id: id as unknown as Block['id'], title: BLOCK_NAME.get(id) ?? id, source: from, columns: [], ...d.frame }
    const card = { id, name: BLOCK_NAME.get(id) ?? id, scope: d.scope, every: '60 s', href: `#brief?b=${id}`, source: 'system' as const, size: 's' as const, at, exceptions: [], chart: null }
    if (!r.ok) {
      const { text, raw } = plainReason(r.reason)
      return {
        ...block, rows: [], empty: `${label} not read: ${text}`, ...(raw ? { details: [raw] } : {}),
        card: { ...card, main: { value: '–', unit: d.unit ?? '' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${text}`, state: 'unmeasured' },
      }
    }
    const face = d.card(r.data, now)
    return { ...block, ...d.table(r.data, now), card: { ...card, ...face, at: face.at || at } }
  }
  return { ...blockModule({ ids: d.ids, readings: noReadings(d.ids), build, card: true, sources: [d.source] }), build }
}

/** One object, or a throw: an answer of another shape, or one that says it could not look (error), is a reason on the
 *  block, not a measurement (LAW-8). what is the source's name in the reason. */
export function answerObject(body: unknown, what: string): asserts body is Record<string, unknown> {
  if (!isObj(body)) throw new Error(`${what}: unexpected answer: not one object`)
  if (typeof body.error === 'string' && body.error) throw new Error(body.error)
}

/** The answer's rows: a list, or the first list among its fields (most routes answer { <things>: [...], ... }). It
 *  never drops what it does not know: a list of strings would read as no rows, and a card of 0 rows as all clear. */
export function answerRows(body: unknown, what: string): Record<string, unknown>[] {
  if (isObj(body) && typeof body.error === 'string' && body.error) throw new Error(body.error)
  const list = Array.isArray(body) ? body : isObj(body) ? Object.values(body).find(Array.isArray) : null
  if (!list) throw new Error(`${what}: unexpected answer: no list in it (a route that answers one object wants --shape object)`)
  if (!list.every(isObj)) throw new Error(`${what}: unexpected answer: the list holds values that are not rows`)
  return list
}

/** A value as a cell until the line picks what to show of it: a list says how many, an object stands as {…}. */
export const valueCell = (v: unknown): Cell => (v == null || v === '' ? muted('–') : Array.isArray(v) ? { text: `${v.length} item${v.length === 1 ? '' : 's'}` } : typeof v === 'object' ? muted('{…}') : { text: String(v) })
