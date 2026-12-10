import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { pageRead } from '@/api/briefReads'
import { ageOf } from '@/api/readAges'
import { WORKFORCE_PATH, aliveMapOf } from './aliveBlocks'
import { briefCards } from './briefCards'
import type { Evaluation, Read } from './briefCells'
import { type BriefSources, buildBlocks } from './briefModel'
import { parseBriefHash } from './briefSpec'
import { briefPlan } from './briefText'
import { type ReadDef, LEDGER_LINES_ENGINE_ASKS, LEDGER_LINE_ENGINE_ASKS, evaluationRead } from './briefReadList'
import { computeReadingsOf, computeReadingsPath } from './computeBlocks'
import type { CardSummary } from './cards/cardTypes'
import { ledgerOf, ledgerPath, type LedgerLine } from './lineBlocks'
import { type LineDebt, DEBT_ALL_PATH, lineDebtOf } from './lineDebt'
import { type LedgerLines, LINES_PATH, ledgerLinesOf } from './linesBlocks'
import { cardIdsOf, domainLine } from './scopeWidgets'
import { DOMAINS, domainOfSeat, peopleOf } from './scopeDomains'
import type { NodeRow, RoundDates, ScopeData } from './widgets/widget'
import { readOf, useBriefSources } from './useBriefSources'

/*
 * What a page reads: the cards of its domains, the way their own blocks are read, and the few platform reads the
 * classes count over every domain (the ledger's lines and their rounds, the debts, the audit's verdicts, the map).
 */

type Cards = { cards: CardSummary[]; why: string | null; /** When the oldest of its answers is of. */ oldest: number | null }

const cardRead = (dom: string | null, ids: readonly string[], line: string | null) => ({ dom, ids: [...ids], address: `#brief?b=${ids.map(b => `${b}@s`).join(',')}${line ? `&line=${line}` : ''}` })
/** Every widget's block, read with the others of its home domain. No line is named: a widget says what there is of
 *  everybody's, and one that says whose has it in its name. */
export const CARD_READS: readonly { dom: string | null; ids: string[]; address: string }[] = [null, ...DOMAINS.map(d => d.id)].flatMap(dom => {
  const ids = cardIdsOf(dom)
  return ids.length ? [cardRead(dom, ids, null)] : []
})

/** One set of cards. Draws nothing. Works them out again only when one of its own reads answers: some blocks take most
 *  of a second, and a card that says its age differs every time, so working them out as the page draws never ends. */
const CardsReader = memo(function CardsReader({ dom, address, onRead }: { dom: string | null; address: string; onRead: (dom: string | null, d: Cards) => void }) {
  const spec = useMemo(() => parseBriefHash(address), [address])
  const plan = useMemo(() => briefPlan(spec), [spec])
  const reads = useBriefSources(spec, plan)
  const ev = reads.sources.evaluation
  let d: Cards | null = null
  if (!reads.waiting && !reads.pending.size && ev !== undefined) {
    try { d = { cards: briefCards(spec, buildBlocks(spec, { ...reads.sources, evaluation: ev, prodRecords: null } as BriefSources))?.cards ?? [], why: null, oldest: reads.oldest } }
    catch (e) { d = { cards: [], why: e instanceof Error ? e.message : String(e), oldest: reads.oldest } }
  }
  const key = d ? JSON.stringify(d) : ''
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key says the cards; the array is new every render
  useEffect(() => { if (d) onRead(dom, d) }, [dom, key, onRead])
  return null
})

const LINES_READ: ReadDef<LedgerLines> = { label: 'ledger', path: LINES_PATH, engine: { group: 'agents', name: 'ledger-lines', params: LEDGER_LINES_ENGINE_ASKS[0]!, older: LEDGER_LINES_ENGINE_ASKS.slice(1) }, parse: ledgerLinesOf }
/** Every entry, not the counts alone: the engine's ledger-debt takes no entries= yet, so the platform is asked by its path. */
const DEBT_READ: ReadDef<LineDebt> = { label: 'debt', path: `${DEBT_ALL_PATH}?entries=true`, parse: lineDebtOf }
const MAP_READ = { label: 'workforce', path: WORKFORCE_PATH, engine: { group: 'catalog', name: 'workforce', params: {} }, parse: aliveMapOf }
const VERDICTS_READ: ReadDef<Evaluation> = evaluationRead(7, ['audit_conclusions'], false)
const NODES_READ = { label: 'compute readings', path: computeReadingsPath(), engine: { group: 'infra', name: 'telemetry.overview', params: { group: 'compute' } }, parse: computeReadingsOf }
const lineRead = (line: string): ReadDef<LedgerLine> => { const [params, ...older] = LEDGER_LINE_ENGINE_ASKS(line); return { label: 'ledger', path: ledgerPath(line), engine: { group: 'agents', name: 'ledger-line', params: params!, older }, parse: ledgerOf } }

const query = <T,>(key: unknown[], r: ReadDef<T>, staleTime: number) => ({ queryKey: key, queryFn: ({ signal }: { signal: AbortSignal }) => pageRead(r, signal), staleTime, retry: false })
const ms = (s: string | undefined) => { const t = Date.parse(s ?? ''); return Number.isNaN(t) ? null : t }

/** The chosen domain's cards first, then the others': the first row says where something is in the red.
 *  more: the homes of widgets of other domains that stand on the page; spare: the blocks on it that no page counts. */
export function useScopeData(dom: string | null, more: readonly (string | null)[] = [], spare: readonly string[] = []): { data: ScopeData; readers: React.ReactNode; at: number | null; refresh: () => void } {
  const [read, setRead] = useState<ReadonlyMap<string | null, Cards>>(new Map())
  const onRead = useCallback((of: string | null, d: Cards) => setRead(m => new Map(m).set(of, d)), [])
  const first = (r: { dom: string | null }) => r.dom == null || dom == null || r.dom === dom || more.includes(r.dom)
  const wide = dom == null || CARD_READS.filter(first).every(r => read.has(r.dom))
  const [lines, debt, map, verdicts, nodes] = useQueries({ queries: [
    query(['brief', 'ledger-lines'], LINES_READ, 60_000),
    query(['scope', 'debt'], DEBT_READ, 300_000),
    query(['brief', 'workforce'], MAP_READ as ReadDef<ReturnType<typeof aliveMapOf>>, 30_000),
    query(['scope', 'verdicts'], VERDICTS_READ, 300_000),
    query(['telemetry', 'compute'], NODES_READ as ReadDef<ReturnType<typeof computeReadingsOf>>, 60_000),
  ] })
  const going = (lines.data?.lines ?? []).filter(l => l.current_round?.items_total && (wide || domainOfSeat(l.id) === dom)).map(l => l.id)
  const ledgers = useQueries({ queries: going.map(id => query(['brief', 'ledger', id], lineRead(id), 300_000)) })
  const nodeRows: Read<NodeRow[]> | undefined = nodes.data ? { ok: true, data: nodes.data.metrics.flatMap(m => (m.points ?? []).flatMap(p => { const node = p.labels?.nodename; return node && p.value != null ? [{ metric: m.id, node, value: p.value }] : [] })) } : nodes.isError ? { ok: false, reason: String(nodes.error) } : undefined
  const rounds = new Map<string, RoundDates>(), titles = new Map<string, string>()
  ledgers.forEach((q, i) => {
    if (!q.data) return
    const r = (q.data.rounds ?? []).find(x => x.state === 'current')
    rounds.set(going[i]!, { started: ms(r?.started), due: ms(r?.expected_close), ...(q.data.daily ? { daily: q.data.daily } : {}) })
    for (const e of [...(q.data.items ?? []), ...(q.data.done?.recent ?? [])]) if (e.title) titles.set(e.id, e.title)
  })
  const all = [lines, debt, map, verdicts, nodes, ...ledgers]
  // The page is as old as its oldest number: what it counts itself, and the cards of the domains it shows.
  const own = [LINES_READ, DEBT_READ, MAP_READ, VERDICTS_READ, NODES_READ, ...going.map(lineRead)].map((r, i) => (all[i]!.dataUpdatedAt ? ageOf(r.path, all[i]!.dataUpdatedAt) : null))
  const at = [...own, ...[...read].map(([of, x]) => (dom == null || of === dom || more.includes(of) ? x.oldest : null))].reduce<number | null>((t, x) => (x == null ? t : Math.min(t ?? x, x)), null)
  const cards = new Map([...read.values()].flatMap(x => x.cards.map(c => [c.id, c] as const)))
  const reads = [...CARD_READS.filter(r => wide || first(r)), ...(spare.length ? [cardRead(`spare ${dom ?? ''}`, spare, dom ? domainLine(dom) : null)] : [])]
  const dark = new Map(reads.flatMap(r => { const x = read.get(r.dom); return x ? r.ids.filter(id => !cards.has(id)).map(id => [id, x.why ?? 'it draws no card'] as const) : [] }))
  const data: ScopeData = { now: Date.now(), cards, dark, spare, people: map.data ? peopleOf(map.data) : new Map(), rounds, titles, lines: readOf(lines), debt: readOf(debt), verdicts: readOf(verdicts), nodes: nodeRows }
  return { data, at, refresh: () => all.forEach(q => { void q.refetch() }), readers: reads.map(r => <CardsReader key={r.address} dom={r.dom} address={r.address} onRead={onRead} />) }
}
