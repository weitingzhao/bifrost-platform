import { addressOfRead } from './engineReads'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { ASKED, pageRead } from '@/api/briefReads'
import { askedIn } from './asked'
import { ageOf, timeOf } from '@/api/readAges'
import { briefCards } from './briefCards'
import type { Read } from './briefCells'
import { type BriefSources, buildBlocks } from './briefModel'
import { parseBriefHash } from './briefSpec'
import { CHECKS_READ, agreementsOf, earlierOf, goesBadIn } from './check/checks'
import { briefPlan } from './briefText'
import type { ReadDef } from './briefReadList'
import type { CardSummary } from './cards/cardTypes'
import { DEBT_READ, LINES_READ, MAP_READ, NODES_READ, SOURCES_READ, VERDICTS_READ, cardRead, cardReads, datedCard, itemTitles, lineRead, linesGoing, nodeRowsOf, readTimes, roundDates, withUnread } from './scopeReads'
import { isSignedOutError } from '@/components/layout/consoleLayoutV0Model'
import { UI_BLOCKS } from './blockRegistry'
import { blocksOf, domainLine } from './plugged'
import { readoutOf } from './systemReadings'
import { CHANGES_READ, numbersRead, shownBy, sourced, sourcedAt, standWith, takenOut } from './widgetChanges'
import { domainOfSeat, peopleOf } from './scopeDomains'
import type { NodeRow, RoundDates, ScopeData } from './widgets/widget'
import { readOf, useBriefSources } from './useBriefSources'

/*
 * What a page reads: the cards of its domains, the way their own blocks are read, and the few platform reads the
 * classes count over every domain (the ledger's lines and their rounds, the debts, the audit's verdicts, the map).
 */

type Cards = { cards: CardSummary[]; why: string | null; /** When the oldest of its answers is of. */ oldest: number | null }

/** One set of cards. Draws nothing. Works them out again only when one of its own reads answers: some blocks take most
 *  of a second, and a card that says its age differs every time, so working them out as the page draws never ends. */
const CardsReader = memo(function CardsReader({ dom, address, onRead }: { dom: string | null; address: string; onRead: (dom: string | null, d: Cards) => void }) {
  const spec = useMemo(() => parseBriefHash(address), [address])
  const plan = useMemo(() => briefPlan(spec), [spec])
  const reads = useBriefSources(spec, plan)
  const ev = reads.sources.evaluation
  let d: Cards | null = null
  if (!reads.waiting && !reads.pending.size && ev !== undefined) {
    try { d = { cards: withUnread(briefCards(spec, buildBlocks(spec, { ...reads.sources, evaluation: ev, prodRecords: null } as BriefSources))?.cards ?? [], reads.sources).map(c => datedCard(c, ev.ok ? ev.data.window?.to : undefined)), why: null, oldest: reads.oldest } }
    catch (e) { d = { cards: [], why: e instanceof Error ? e.message : String(e), oldest: reads.oldest } }
  }
  const key = d ? JSON.stringify(d) : ''
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key says the cards; the array is new every render
  useEffect(() => { if (d) onRead(dom, d) }, [dom, key, onRead])
  return null
})

const query = <T,>(key: unknown[], r: ReadDef<T>, staleTime: number) => ({ queryKey: key, queryFn: ({ signal }: { signal: AbortSignal }) => pageRead(r, signal), staleTime, retry: false })

/** The chosen domain's cards first, then the others': the first row says where something is in the red.
 *  more: the homes of widgets of other domains that stand on the page; spare: the blocks on it that no page counts;
 *  only: these widgets are all of it, so their cards are the only ones read. */
export function useScopeData(dom: string | null, more: readonly (string | null)[] = [], spare: readonly string[] = [], only?: readonly string[]): { data: ScopeData; readers: React.ReactNode; at: number | null; refresh: () => void } {
  const [read, setRead] = useState<ReadonlyMap<string | null, Cards>>(new Map())
  const onRead = useCallback((of: string | null, d: Cards) => setRead(m => new Map(m).set(of, d)), [])
  const first = (r: { dom: string | null }) => r.dom == null || dom == null || r.dom === dom || more.includes(r.dom)
  const alone = only?.filter(id => !spare.includes(id) && UI_BLOCKS.some(b => b.id === id)).flatMap(blocksOf), listed = !alone ? cardReads() : alone.length ? [cardRead(dom, alone, null)] : []
  const wide = dom == null || listed.filter(first).every(r => read.has(r.dom))
  const [lines, debt, map, verdicts, nodes, checks, changes, sources] = useQueries({ queries: [
    query(['brief', 'ledger-lines'], LINES_READ, 60_000),
    query(['scope', 'debt'], DEBT_READ, 300_000),
    query(['brief', 'workforce'], MAP_READ, 30_000),
    query(['scope', 'verdicts'], VERDICTS_READ, 300_000),
    query(['telemetry', 'compute'], NODES_READ, 60_000),
    query(['scope', 'widget-checks'], CHECKS_READ, 300_000),
    { ...query(['scope', 'widget-changes'], CHANGES_READ, 60_000), refetchInterval: 60_000 },
    { ...query(['scope', 'sources'], SOURCES_READ, 30_000), refetchInterval: 30_000 },
  ] })
  // Plugged in before anything below asks which widgets there are.
  const forms = standWith(changes.data ?? []), readout = readoutOf(forms.map(f => f.reading))
  const asked = useQuery({ ...query(['scope', 'readout', ...forms.map(f => f.reading).sort()], readout, 60_000), enabled: forms.length > 0 }), shown = forms.length ? asked : null
  // What a source put in here brings, the Lobby's server reads (own/gives/read); the platform does not keep it. Read
  // anew as a source changes: Gitea, put back, stayed unread until the page was loaded again (PROD 12-11).
  const mine = sourced(changes.data ?? [], forms), numbers = useQuery({ ...query(['scope', 'numbers', String(sourcedAt(changes.data ?? [])), ...mine], numbersRead(mine), 60_000), refetchInterval: 60_000, enabled: mine.length > 0 })
  const gone = { ...takenOut(changes.data ?? [], forms), ...numbers.data }
  const client = useQueryClient()
  const going = linesGoing(lines.data).filter(id => wide || domainOfSeat(id) === dom)
  const ledgers = useQueries({ queries: going.map(id => query(['brief', 'ledger', id], lineRead(id), 300_000)) })
  const nodeRows: Read<NodeRow[]> | undefined = nodes.data ? { ok: true, data: nodeRowsOf(nodes.data) } : nodes.isError ? { ok: false, reason: String(nodes.error) } : undefined
  const rounds = new Map<string, RoundDates>(), titles = new Map<string, string>()
  ledgers.forEach((q, i) => {
    if (!q.data) return
    rounds.set(going[i]!, roundDates(q.data))
    for (const [id, t] of itemTitles(q.data)) titles.set(id, t)
  })
  const all = [lines, debt, map, verdicts, nodes, ...ledgers, ...(shown ? [shown] : [])]
  // The page is as old as its oldest number: what it counts itself, and the cards of the domains it shows.
  const own = [LINES_READ, DEBT_READ, MAP_READ, VERDICTS_READ, NODES_READ, ...going.map(lineRead), ...(shown ? [readout] : [])].map((r, i) => (all[i]!.dataUpdatedAt ? ageOf(addressOfRead(r), all[i]!.dataUpdatedAt) : null))
  const at = [...own, ...[...read].map(([of, x]) => (dom == null || of === dom || more.includes(of) ? x.oldest : null))].reduce<number | null>((t, x) => (x == null ? t : Math.min(t ?? x, x)), null)
  const cards = new Map([...read.values()].flatMap(x => x.cards.map(c => [c.id, c] as const)))
  const reads = [...listed.filter(r => wide || first(r)), ...(spare.length ? [cardRead(`spare ${dom ?? ''}`, spare, dom ? domainLine(dom) : null)] : [])]
  const dark = new Map(reads.flatMap(r => { const x = read.get(r.dom); return x ? r.ids.filter(id => !cards.has(id)).map(id => [id, x.why ?? 'it draws no card'] as const) : [] }))
  // The map answers whoever is signed in.
  const people = readOf(map), signedOut = people?.ok === false && isSignedOutError(people.reason)
  const formsAt = shown?.dataUpdatedAt ? ageOf(addressOfRead(readout), shown.dataUpdatedAt) : null
  const data: ScopeData = { now: Date.now(), ...(changes.isPending ? { plugging: true } : {}), ...(sources.data?.length ? { away: sources.data } : {}), readings: shownBy(forms, shown ? readOf(shown) : undefined, gone), agrees: agreementsOf(checks.data, Date.now()), earlier: earlierOf(checks.data, Date.now()), ...(goesBadIn(checks.data) ? { goesBad: goesBadIn(checks.data)! } : {}), readAt: new Map([...reads.flatMap(r => (read.has(r.dom) ? readTimes(r, timeOf) : [])), ...(formsAt != null ? forms.map(f => [f.id, formsAt] as [string, number]) : [])]), cards, dark, spare, people: map.data ? peopleOf(map.data) : new Map(), map: people, signedOut, rounds, titles, lines: readOf(lines), debt: readOf(debt), verdicts: readOf(verdicts), nodes: nodeRows, asked: askedIn(ASKED, { cards: reads, going, formed: forms, readout, ...(Object.keys(gone).length ? { sourced: { path: numbersRead(Object.keys(gone)).path!, read: gone } } : {}) }) }
  return { data, at, refresh: () => { void client.refetchQueries({ type: 'active' }) }, readers: reads.map(r => <CardsReader key={r.address} dom={r.dom} address={r.address} onRead={onRead} />) }
}
