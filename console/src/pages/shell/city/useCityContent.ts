import { useQueries, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import { authedFetch } from '@/api/client'
import { fetchCiDomains } from '@/api/ciDomains'
import { fetchDomainStatus } from '@/domains/foundation/catalog/api/domainStatus'
import { domainHoldingsQuery, readDomainHoldings } from '@/domains/foundation/catalog/api/domainHoldings'
import type { DomainHoldings, ReadDomain } from '@/domains/owner/city/gen2/content/domainOwns'
import { COMPUTE, type InsideRead } from '@/domains/owner/city/gen2/content/domainPlaces'
import { consoleContent } from '@/domains/owner/city/gen2/content/console'
import { hardwareDistrict, readHardware, sheetsTheTownGives } from '@/domains/owner/city/gen2/content/hardware'
import { UNIT_DETAILS, readUnits } from '@/domains/owner/city/gen2/content/unitRooms'
import { GRAPH_REPO } from '@/domains/owner/city/gen2/content/techTree'
import { tripsOf } from '@/domains/owner/city/gen2/content/traffic'
import { deviceKeys, type PromAlert } from '@/domains/owner/city/gen2/content/alerts'
import { fetchTelemetryAlerts } from '@/api/telemetry'
import { fetchLineage } from '@/api/lineage'
import { counterQueriesFor, offContractOf, readingsNotRead, readingsOf, routesByPackage } from '@/domains/owner/city/gen2/content/counters'
import type { PromPoint } from '@/domains/owner/city/gen2/content/hardware'
import { LINES_DAYS, type RosterRead, type RosterSeat } from '@/domains/owner/city/gen2/content/lines'
import { engineSeatsOn, fetchSeatRoster, seatsQueryKey, type SeatRoster } from '@/domains/coordination/communication/seatRoster'
import { fetchBusContract } from '@/domains/foundation/bus/busNextgen'
import { useBusStream } from '@/domains/foundation/bus/useBusStream'
import type { CityContent } from '@bifrost/ui/city/content'
import { useRulersTick } from '@bifrost/ui/city/rulers'
import { useShellStatusLine } from '@/domains/foundation/shell/useShellStatusLine'
import { noteDevices, noteLaneLines } from './cityContext'
import { useEngineLive } from '@/api/engineLive'
import { engineHardwareOn } from '@/domains/foundation/observation-access/engineHardware'
import { ENGINE_DISTRICT_PATH, ENGINE_TECHTREE_PATH, ENGINE_TRAFFIC_PATH, ENGINE_UNITS_PATH, useEngineTraffic, hardwareEngineKey, readUnitsViaEngine, readHardwareViaEngine, readTechtreeViaEngine } from './cityEngine'
import { engineQueryKey } from '@/api/engine'
import { engineServes } from '@/api/engineLive'
import { engineDomainStatusOptions, engineDomainsOn } from '@/domains/foundation/observation-access/domainStatus'

const EVERY = 30_000
/**
 * The seat roster as the Lines cards take it: one row per seat, its line the session the lineage names (the roster's
 * thread without its "thread:" prefix). The roster is the map line's live read (GET /api/v1/catalog/seats; through the
 * engine where Agents reads it so, engineSeatsOn), the one Agents reads: no copy of seats.yaml here.
 */
export function rosterOfSeats(r: SeatRoster): RosterSeat[] {
  return r.seats.map(s => ({
    id: s.seat, kind: s.kind ?? 'temporary', domain_id: s.domain ?? null,
    ...(s.name ? { name: s.name } : {}), ...(s.harness ? { harness: s.harness } : {}),
    ...(s.thread ? { session: s.thread.replace(/^thread:/, '') } : {}),
    ...(s.also_domains ? { also_domain_ids: s.also_domains } : {}), ...(s.ended !== undefined ? { ended: s.ended } : {}),
  }))
}
const getJson = async (path: string): Promise<unknown> => (await authedFetch('city', path)).json()

/**
 * The places, for both looks (the city and the Console's ledger): the domains, and the hardware
 * read live through the platform every 30 s, with each computer's CPU, memory and disk rooms. One query,
 * so switching looks shows the same reading. The districts are the domains the map line reads, on the same beat.
 */
export function useCityContent(focus?: string | null, at?: string | null): CityContent {
  const engineLive = useEngineLive()
  // The hardware (topology, every query of hardwareQueries.json, the firing alerts) through the engine where it serves
  // /engine/v1/hardware, else straight from the platform. The rooms' details (unitRooms) the same way, through
  // /engine/v1/units where the engine serves it. One query, so a room and its building show the same moment.
  const hardwareViaEngine = engineHardwareOn(engineLive.data)
  const unitsViaEngine = engineServes(engineLive.data, ENGINE_UNITS_PATH)
  const reads = useQuery({
    queryKey: [...(hardwareViaEngine ? [...hardwareEngineKey(), 'city'] : ['city', 'gen2', 'hardware']), unitsViaEngine ? 'units-engine' : 'units-direct'],
    queryFn: async ({ signal }) => {
      const [hw, units] = await Promise.all([
        hardwareViaEngine ? readHardwareViaEngine(signal) : readHardware(getJson).then(hardware => ({ hardware, alerts: undefined })),
        unitsViaEngine ? readUnitsViaEngine(UNIT_DETAILS, signal) : readUnits(getJson),
      ])
      return { hardware: hw.hardware, alerts: hw.alerts, units, at: Date.now() }
    },
    enabled: !engineLive.isLoading,
    refetchInterval: EVERY,
  })
  // The map line's lights per domain, read from what its scan stored (never a live scan per request).
  // Through the engine where it serves /engine/v1/domains: the one reader Console Status and Signals share (same key,
  // one read); elsewhere straight from the platform.
  const domainsViaEngine = engineDomainsOn(engineLive.data)
  const domainsEngine = useQuery({ ...engineDomainStatusOptions(), enabled: !engineLive.isLoading && domainsViaEngine })
  const domainsDirect = useQuery({ queryKey: ['city', 'gen2', 'domains'], queryFn: fetchDomainStatus, enabled: !engineLive.isLoading && !domainsViaEngine, refetchInterval: EVERY })
  const domains = domainsViaEngine ? { data: domainsEngine.data?.data, error: domainsEngine.error } : domainsDirect
  // Who stands on whom (the tech tree): the domains' imports at main, as the CI page reads them; it moves only with main.
  // Through the engine where it serves /engine/v1/techtree; elsewhere straight from the platform.
  const techtreeViaEngine = engineServes(engineLive.data, ENGINE_TECHTREE_PATH)
  const graph = useQuery({
    queryKey: techtreeViaEngine ? engineQueryKey(ENGINE_TECHTREE_PATH, { repo: GRAPH_REPO }) : ['city', 'gen2', 'domain-graph', GRAPH_REPO],
    queryFn: ({ signal }) => (techtreeViaEngine ? readTechtreeViaEngine(GRAPH_REPO, signal) : fetchCiDomains(GRAPH_REPO, signal)),
    enabled: !engineLive.isLoading, refetchInterval: 5 * 60_000,
  })
  // The traffic (the comm line's contract and stream): who said it, who took it, the moment a receipt comes.
  // Through the engine's stream where it serves /engine/v1/traffic (the engine places both ends); else the Console's own
  // bus stream and the contract to place them. One stream or the other, never both.
  const trafficViaEngine = engineServes(engineLive.data, ENGINE_TRAFFIC_PATH)
  const directTraffic = !engineLive.isLoading && !trafficViaEngine
  const contract = useQuery({ queryKey: ['city', 'gen2', 'bus-contract'], queryFn: fetchBusContract, enabled: directTraffic, refetchInterval: 5 * 60_000 })
  const bus = useBusStream(directTraffic)
  const places = useMemo(() => new Set((domains.data?.domains ?? []).map(x => x.id)), [domains.data])
  const engineTraffic = useEngineTraffic(places, !engineLive.isLoading && trafficViaEngine)
  const directRead = useMemo(() => ({ ...tripsOf(contract.data, bus.events, bus.receipts, places), connection: bus.connection, detail: bus.detail }), [contract.data, bus.events, bus.receipts, bus.connection, bus.detail, places])
  const traffic = trafficViaEngine ? engineTraffic : directRead
  // The monitoring's own judgment (the metrics line's alert rules), on the hardware's beat.
  // Through the engine they come with the hardware read (one read, one moment); directly, from the alerts read.
  const firingDirect = useQuery({ queryKey: ['city', 'gen2', 'alerts'], queryFn: fetchTelemetryAlerts, enabled: !engineLive.isLoading && !hardwareViaEngine, refetchInterval: EVERY })
  const firing = hardwareViaEngine
    ? { data: reads.data ? { alerts: reads.data.alerts ?? undefined } : undefined, error: reads.error ?? (reads.data && reads.data.alerts == null ? new Error('engine hardware: the alerts read failed') : null) }
    : firingDirect
  // Each domain's buildings (the map's read of what it owns), every 5 minutes: the districts' insides. One query per
  // domain, so a district draws as soon as its own read comes back (2026-11-24, PROD: the platform answers these reads
  // one after another, about a second each; read all at once behind one Promise.all, a district waited for the slowest,
  // 20–45 s). The district being looked at is read first, the others after it.
  const ids = (domains.data?.domains ?? []).map(x => x.id)
  const first = at && ids.includes(at) ? at : null
  // Through the engine where it serves /engine/v1/district; elsewhere the map's domain read.
  const districtViaEngine = engineServes(engineLive.data, ENGINE_DISTRICT_PATH)
  // The shared holdings query (its key and read), so the namespace groups the shell and the cluster pages read share
  // these reads instead of reading every domain a second time.
  const readHolding = useMemo<ReadDomain>(() => id => readDomainHoldings(id, districtViaEngine) as Promise<DomainHoldings>, [districtViaEngine])
  const holdingQuery = (id: string, enabled: boolean) => ({
    ...domainHoldingsQuery(id, districtViaEngine), enabled: enabled && !engineLive.isLoading, refetchInterval: 5 * 60_000, retry: false,
  })
  const firstRead = useQuery(holdingQuery(first ?? '', first != null))
  const restReads = useQueries({ queries: ids.filter(id => id !== first).map(id => holdingQuery(id, first == null || firstRead.isFetched)) })
  const holdingsKey = [firstRead.dataUpdatedAt, ...restReads.map(r => r.dataUpdatedAt), firstRead.status, ...restReads.map(r => r.status)].join(',')
  // A district whose read has not come back says it is reading; one that failed says why (Place.inside, 0.60.0).
  const insideRead = useMemo(() => {
    const out: InsideRead = {}
    const order = first ? [first, ...ids.filter(id => id !== first)] : ids
    const reads = first ? [firstRead, ...restReads] : restReads
    order.forEach((id, i) => {
      const r = reads[i]
      if (!r || r.data) return
      out[id] = r.isError ? { why: r.error instanceof Error ? r.error.message : String(r.error) } : 'reading'
    })
    return out
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdingsKey, ids.join(',')])
  const holdings = useMemo(() => {
    const out: Record<string, DomainHoldings> = {}
    for (const r of [firstRead, ...restReads]) if (r.data) out[(r.data as DomainHoldings).id] = r.data as DomainHoldings
    return { data: out }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdingsKey])
  // What each line did (the lineage read), over the window the Console's Commit lineage opens with, so both count the same.
  const lineage = useQuery({ queryKey: ['city', 'gen2', 'lineage', LINES_DAYS], queryFn: () => fetchLineage(LINES_DAYS), refetchInterval: 5 * 60_000, retry: false })
  // What the shared context's City adapter needs to place a lane or a device (cityContext.ts): only what City has read.
  useEffect(() => { if (lineage.data) noteLaneLines(lineage.data.threads) }, [lineage.data])
  useEffect(() => { const t = reads.data?.hardware.topology; if (t) noteDevices(t.map(n => n.id)) }, [reads.data])
  // The counters' readings for this environment's platform (counterQueriesFor): requests and 5xx a minute per route over
  // the last hour, every minute; an environment with no platform namespace reads none and says so.
  const viewer = useShellStatusLine()
  const env = viewer.viewerEnvLoading ? null : viewer.viewerEnv
    // Who sits which seat, so each district's Lines card has its lines: read as Agents reads it (same key, one read).
  const viaEngine = engineSeatsOn(engineLive.data)
  const seats = useQuery({ queryKey: seatsQueryKey(viaEngine), queryFn: ({ signal }) => fetchSeatRoster(viaEngine, signal), enabled: !engineLive.isLoading, refetchInterval: 5 * 60_000, retry: false })
  const roster: RosterRead = useMemo(() => seats.data ? { data: rosterOfSeats(seats.data) } : { error: seats.error ?? 'reading' }, [seats.data, seats.error])
  const counterQ = counterQueriesFor(env)
  const counterReads = useQuery({
    queryKey: ['city', 'gen2', 'counters', counterQ?.namespace ?? 'none'],
    queryFn: async () => {
      if (!counterQ) return readingsNotRead(`no platform namespace for the ${env ?? 'unknown'} environment`)
      const q = (query: string) => getJson(`/api/v1/telemetry/promql?q=${encodeURIComponent(query)}`).then(v => (v as { points?: PromPoint[] }).points ?? null, () => null)
      const [perMin, failPerMin, failRedFrom] = await Promise.all([q(counterQ.perMin), q(counterQ.failPerMin), q(counterQ.failRedFrom)])
      return readingsOf(perMin, failPerMin, counterQ.perMin, failRedFrom)
    },
    enabled: env != null,
    refetchInterval: 60_000,
  })
  const routes = useMemo(() => routesByPackage(holdings.data ?? {}, counterReads.data ?? { perMin: null, failPerMin: null }), [holdings.data, counterReads.data])
  // Requests no contract names, from the same reading (listed on the city's level by the engine).
  const offContract = useMemo(() => offContractOf(holdings.data ?? {}, counterReads.data ?? { perMin: null, failPerMin: null }), [holdings.data, counterReads.data])
  // A viewer's new ruler redraws the rooms that count that part (frame/rulers.tsx).
  const rulers = useRulersTick()
  return useMemo(() => {
    void rulers
    const d = reads.data
    const hw = d?.hardware.topology
      // As many sheets as the devices need, up to the land the other domains leave on the town (one 4×4 each).
      ? hardwareDistrict(d.hardware, 'system', `Read every 30 s, the last at ${new Date(d.at).toLocaleTimeString()}.`, d.units,
        sheetsTheTownGives(places.size - (places.has(COMPUTE) ? 1 : 0)))
      : null
    return consoleContent({ data: domains.data, error: domains.error }, hw, { data: graph.data, error: graph.error }, readHolding, traffic,
      { raw: firing.data?.alerts as PromAlert[] | undefined, error: firing.error, devices: d ? deviceKeys(d.hardware) : [] }, holdings.data ?? {},
      { read: { data: lineage.data, error: lineage.error }, roster, now: new Date(lineage.dataUpdatedAt || Date.now()), focus: focus ?? undefined }, routes, offContract, counterQ?.perMin ?? '', insideRead, counterReads.data?.failRedFrom ?? null)
  }, [roster, insideRead, counterQ?.perMin, counterReads.data?.failRedFrom, offContract, routes, focus, lineage.data, lineage.error, lineage.dataUpdatedAt, reads.data, rulers, domains.data, domains.error, graph.data, graph.error, traffic, firing.data, firing.error, holdings.data, readHolding])
}
