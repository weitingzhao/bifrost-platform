import type { Away } from 'bifrost-sdk/agents'
import { addressOfRead } from './engineReads'
import { aliveMapOf } from './aliveBlocks'
import { UI_BLOCKS } from './blockRegistry'
import type { Evaluation } from './briefCells'
import type { CardSummary } from './cards/cardTypes'
import { type ReadDef, LEDGER_LINES_ENGINE_ASKS, LEDGER_LINE_ENGINE_ASKS, briefReadList, evaluationRead } from './briefReadList'
import { isPlanCard, parseBriefHash } from './briefSpec'
import { briefPlan } from './briefText'
import { computeReadingsOf } from './computeBlocks'
import { ledgerOf, type LedgerLine } from './lineBlocks'
import { type LineDebt, lineDebtOf } from './lineDebt'
import { type LedgerLines, ledgerLinesOf } from './linesBlocks'
import { cardIdsOf } from './plugged'
import { DOMAINS } from './scopeDomains'
import type { NodeRow, RoundDates } from './widgets/widget'

/*
 * What a page reads, for the page and for the words an agent reads alike: the cards of each domain's widgets, the way
 * their own blocks are read, and the few platform reads the classes count over every domain.
 */

export type CardRead = { dom: string | null; ids: string[]; address: string }
export const cardRead = (dom: string | null, ids: readonly string[], line: string | null): CardRead => ({ dom, ids: [...ids], address: `#brief?b=${ids.map(b => `${b}@s`).join(',')}${line ? `&line=${line}` : ''}` })
/** Every row of a block, at the address the number over them was read at. One that is of a line's plan has its page's. */
export const rowsAddress = (id: string, line: string | null): string => `#brief?b=${id}${line && isPlanCard(id) ? `&line=${line}` : ''}`
let reads: CardRead[] | undefined
/** Every widget's block, read with the others of its home domain. No line is named: a widget says what there is of
 *  everybody's, and one that says whose has it in its name. */
export const cardReads = (): CardRead[] => (reads ??= [null, ...DOMAINS.map(d => d.id)].flatMap(dom => {
  const ids = cardIdsOf(dom)
  return ids.length ? [cardRead(dom, ids, null)] : []
}))

const SPEC = (address: string) => { const spec = parseBriefHash(address); return briefReadList(spec, briefPlan(spec)).filter(r => r.page.on ?? r.on) }
const lists = new Map<string, ReturnType<typeof SPEC>>()
/** What the blocks of an address are read from. */
export const readsOf = (address: string) => { const had = lists.get(address); if (had) return had; const l = SPEC(address); lists.set(address, l); return l }
/** When the oldest reading behind each block's card is of, the cards of an address read together; a block none of whose
 *  reads has come in is not in it. */
export function readTimes({ address, ids }: Pick<CardRead, 'address' | 'ids'>, timeOf: (path: string) => number | null): [string, number][] {
  const all = new Map(readsOf(address).map(r => [r.key as string, addressOfRead(r)]))
  return ids.flatMap(id => {
    const ts = readsOf(`#brief?b=${id}@s`).flatMap(r => { const p = all.get(r.key as string), t = p == null ? null : timeOf(p); return t == null ? [] : [t] })
    return ts.length ? [[id, Math.min(...ts)] as [string, number]] : []
  })
}

/** The cards of an address, each saying which of its block's own reads did not answer. */
export const withUnread = (cards: CardSummary[], sources: object): CardSummary[] => cards.map(c => {
  const bad = readsOf(`#brief?b=${c.id}@s`).filter(r => !r.unavailable && (sources as Record<string, { ok?: boolean } | undefined>)[r.key]?.ok === false).map(r => r.label)
  return bad.length ? { ...c, unread: [...(c.unread ?? []), ...bad] } : c
})

/** What this Lobby is read from, and why one of it does not answer: its own server looks (bifrost-sdk/serve). */
export const SOURCES_PATH = '/own/sources'
export const SOURCES_READ: ReadDef<Away[]> = { label: 'sources', path: SOURCES_PATH, parse: b => ((b as { sources?: Partial<Away>[] } | null)?.sources ?? []).flatMap(x => (x.name && x.why ? [{ name: x.name, why: x.why }] : [])) }
export const LINES_READ: ReadDef<LedgerLines> = { label: 'ledger', engine: { group: 'agents', name: 'ledger-lines', params: LEDGER_LINES_ENGINE_ASKS[0]!, older: LEDGER_LINES_ENGINE_ASKS.slice(1) }, parse: ledgerLinesOf }
/** Every entry, not the counts alone: the engine's ledger-debt takes no entries= yet, so the platform is asked by its path. */
export const DEBT_READ: ReadDef<LineDebt> = { label: 'debt', engine: { group: 'agents', name: 'ledger-debt', params: { entries: 'true' } }, parse: lineDebtOf }
/** Reads that are of whole days that have ended, and of nothing since. */
const OF_DAYS = /^\/api\/v1\/(?:readings\/evaluation(?:\?|$)|lineage$)/
export const ofDays = (read: string): boolean => OF_DAYS.test(read)
/** A block's card, saying up to when its number is where what it comes from is of such days; to: the end of the last of them. */
export function datedCard(c: CardSummary, to: string | undefined): CardSummary {
  const b = UI_BLOCKS.find(x => x.id === c.id), from = b?.number_read ? [b.number_read] : b?.reads ?? []
  return to && from.length && from.every(ofDays) ? { ...c, upTo: Date.parse(to) } : c
}
export const MAP_READ: ReadDef<ReturnType<typeof aliveMapOf>> = { label: 'workforce', engine: { group: 'catalog', name: 'workforce', params: {} }, parse: aliveMapOf }
export const VERDICTS_READ: ReadDef<Evaluation> = evaluationRead(7, ['audit_conclusions'], true)
export const NODES_READ: ReadDef<ReturnType<typeof computeReadingsOf>> = { label: 'compute readings', engine: { group: 'infra', name: 'telemetry.overview', params: { group: 'compute' } }, parse: computeReadingsOf }
export const lineRead = (line: string): ReadDef<LedgerLine> => { const [params, ...older] = LEDGER_LINE_ENGINE_ASKS(line); return { label: 'ledger', engine: { group: 'agents', name: 'ledger-line', params: params!, older }, parse: ledgerOf } }

/** The nodes' readings, a row a node and reading. */
export const nodeRowsOf = (d: ReturnType<typeof computeReadingsOf>): NodeRow[] => d.metrics.flatMap(m => (m.points ?? []).flatMap(p => { const node = p.labels?.nodename; return node && p.value != null ? [{ metric: m.id, node, value: p.value }] : [] }))
/** The lines with items in a round going on: their rounds' dates and items' names are in their own ledgers. */
export const linesGoing = (d: LedgerLines | undefined): string[] => (d?.lines ?? []).filter(l => l.current_round?.items_total).map(l => l.id)

const ms = (s: string | undefined) => { const t = Date.parse(s ?? ''); return Number.isNaN(t) ? null : t }
/** When a line's current round began and is to end. */
export const roundDates = (d: LedgerLine): RoundDates => { const r = (d.rounds ?? []).find(x => x.state === 'current'); return { started: ms(r?.started), due: ms(r?.expected_close), ...(d.daily ? { daily: d.daily } : {}) } }
/** A line's items by id, named. */
export const itemTitles = (d: LedgerLine): [string, string][] => [...(d.items ?? []), ...(d.done?.recent ?? [])].flatMap(e => (e.title ? [[e.id, e.title] as [string, string]] : []))
