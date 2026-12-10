import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { pageRead } from '@/api/briefReads'
import { UI_PRESETS } from './blockRegistry'
import { WORKFORCE_PATH, aliveMapOf } from './aliveBlocks'
import { briefCards } from './briefCards'
import type { Evaluation, Read } from './briefCells'
import { type BriefSources, buildBlocks } from './briefModel'
import { parseBriefHash } from './briefSpec'
import { briefPlan } from './briefText'
import { type ReadDef, LEDGER_LINES_ENGINE_ASKS, LEDGER_LINE_ENGINE_ASKS, evaluationRead } from './briefReadList'
import { computeReadingsOf, computeReadingsPath } from './computeBlocks'
import { KIND_OF, pageLine } from './blockRegistry'
import type { CardSummary } from './cards/cardTypes'
import { ledgerOf, ledgerPath, type LedgerLine } from './lineBlocks'
import { type LineDebt, DEBT_ALL_PATH, lineDebtOf } from './lineDebt'
import { type LedgerLines, LINES_PATH, ledgerLinesOf } from './linesBlocks'
import { HEALTH_DOMAINS, type LobbyData, type NodeRow } from './lobbyClasses'
import { peopleOf } from './lobbyDomains'
import { readOf, useBriefSources } from './useBriefSources'

/*
 * What the lobby reads: the cards of each domain the way its own page reads them, and the few platform reads the
 * classes count over every domain (the ledger's lines and their rounds, the debts, the audit's verdicts, the map).
 */

type Cards = { cards: CardSummary[]; why: string | null }

/** Each set of cards and the address that reads it. */
const CARD_READS: readonly { id: string; address: string }[] = [
  { id: 'ci', address: '#brief?b=ci-now@s,ci-stuck@s&line=3-4-verify-release-ci' },
  { id: 'lines', address: '#brief?b=lines-now@s' },
  { id: 'you', address: '#brief?b=needs-owner@s' },
  ...HEALTH_DOMAINS.flatMap(d => {
    const p = UI_PRESETS.find(x => x.id === d.preset)
    if (!p) return []
    const line = pageLine(p) ?? p.line
    return [{ id: `health:${d.id}`, address: `#brief?b=${p.blocks.filter(b => KIND_OF.get(b) === 'health').map(b => `${b}@s`).join(',')}${line ? `&line=${line}` : ''}` }]
  }),
]

/** One set of cards. Draws nothing. */
function CardsReader({ id, address, onRead }: { id: string; address: string; onRead: (id: string, d: Cards) => void }) {
  const spec = useMemo(() => parseBriefHash(address), [address])
  const plan = useMemo(() => briefPlan(spec), [spec])
  const reads = useBriefSources(spec, plan)
  const ev = reads.sources.evaluation
  let d: Cards | null = null
  if (!reads.waiting && !reads.pending.size && ev !== undefined) {
    try { d = { cards: briefCards(spec, buildBlocks(spec, { ...reads.sources, evaluation: ev, prodRecords: null } as BriefSources))?.cards ?? [], why: null } }
    catch (e) { d = { cards: [], why: e instanceof Error ? e.message : String(e) } }
  }
  const key = d ? JSON.stringify(d) : ''
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key says the cards; the array is new every render
  useEffect(() => { if (d) onRead(id, d) }, [id, key, onRead])
  return null
}

const LINES_READ: ReadDef<LedgerLines> = { label: 'ledger', path: LINES_PATH, engine: { group: 'agents', name: 'ledger-lines', params: LEDGER_LINES_ENGINE_ASKS[0]!, older: LEDGER_LINES_ENGINE_ASKS.slice(1) }, parse: ledgerLinesOf }
/** Every entry, not the counts alone: the engine's ledger-debt takes no entries= yet, so the platform is asked by its path. */
const DEBT_READ: ReadDef<LineDebt> = { label: 'debt', path: `${DEBT_ALL_PATH}?entries=true`, parse: lineDebtOf }
const MAP_READ = { label: 'workforce', path: WORKFORCE_PATH, engine: { group: 'catalog', name: 'workforce', params: {} }, parse: aliveMapOf }
const VERDICTS_READ: ReadDef<Evaluation> = evaluationRead(7, ['audit_conclusions'], false)
const NODES_READ = { label: 'compute readings', path: computeReadingsPath(), engine: { group: 'infra', name: 'telemetry.overview', params: { group: 'compute' } }, parse: computeReadingsOf }
const lineRead = (line: string): ReadDef<LedgerLine> => { const [params, ...older] = LEDGER_LINE_ENGINE_ASKS(line); return { label: 'ledger', path: ledgerPath(line), engine: { group: 'agents', name: 'ledger-line', params: params!, older }, parse: ledgerOf } }

const query = <T,>(key: unknown[], r: ReadDef<T>, staleTime: number) => ({ queryKey: key, queryFn: ({ signal }: { signal: AbortSignal }) => pageRead(r, signal), staleTime, retry: false })
const ms = (s: string | undefined) => { const t = Date.parse(s ?? ''); return Number.isNaN(t) ? null : t }

export function useLobbyData(): { data: LobbyData; readers: React.ReactNode; at: number | null; refresh: () => void } {
  const [cards, setCards] = useState<ReadonlyMap<string, Cards>>(new Map())
  const onRead = useCallback((id: string, d: Cards) => setCards(m => new Map(m).set(id, d)), [])
  const [lines, debt, map, verdicts, nodes] = useQueries({ queries: [
    query(['brief', 'ledger-lines'], LINES_READ, 60_000),
    query(['lobby', 'debt'], DEBT_READ, 300_000),
    query(['brief', 'workforce'], MAP_READ as ReadDef<ReturnType<typeof aliveMapOf>>, 30_000),
    query(['lobby', 'verdicts'], VERDICTS_READ, 300_000),
    query(['telemetry', 'compute'], NODES_READ as ReadDef<ReturnType<typeof computeReadingsOf>>, 60_000),
  ] })
  const going = (lines.data?.lines ?? []).filter(l => l.current_round?.items_total).map(l => l.id)
  const ledgers = useQueries({ queries: going.map(id => query(['brief', 'ledger', id], lineRead(id), 300_000)) })
  const nodeRows: Read<NodeRow[]> | undefined = nodes.data ? { ok: true, data: nodes.data.metrics.flatMap(m => (m.points ?? []).flatMap(p => { const node = p.labels?.nodename; return node && p.value != null ? [{ metric: m.id, node, value: p.value }] : [] })) } : nodes.isError ? { ok: false, reason: String(nodes.error) } : undefined
  const rounds = new Map<string, { started: number | null; due: number | null }>(), titles = new Map<string, string>()
  ledgers.forEach((q, i) => {
    if (!q.data) return
    const r = (q.data.rounds ?? []).find(x => x.state === 'current')
    rounds.set(going[i]!, { started: ms(r?.started), due: ms(r?.expected_close) })
    for (const e of [...(q.data.items ?? []), ...(q.data.done?.recent ?? [])]) if (e.title) titles.set(e.id, e.title)
  })
  const all = [lines, debt, map, verdicts, nodes, ...ledgers]
  const at = all.reduce<number | null>((t, q) => (q.dataUpdatedAt ? Math.max(t ?? 0, q.dataUpdatedAt) : t), null)
  const data: LobbyData = { now: Date.now(), cards, people: map.data ? peopleOf(map.data) : new Map(), rounds, titles, lines: readOf(lines), debt: readOf(debt), verdicts: readOf(verdicts), nodes: nodeRows }
  return { data, at, refresh: () => all.forEach(q => { void q.refetch() }), readers: CARD_READS.map(r => <CardsReader key={r.id} {...r} onRead={onRead} />) }
}
