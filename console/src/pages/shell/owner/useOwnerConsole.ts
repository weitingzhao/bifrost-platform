import { useRef } from 'react'
import { splitApprovals } from '@/pages/shell/needs-you/ticketKind'
import { useQueries, useQuery } from '@tanstack/react-query'
import { COORDINATOR_SIGN_IN, coordinatorThreadOf, fetchCoordinatorNote } from '@/api/agentRuntimeBus'
import { engineSeatsOn, fetchSeatRoster, seatsQueryKey } from '@/domains/coordination/communication/seatRoster'
import { operatorToken } from '@/api/client'
import { fetchActionRecords } from '@/api/actionRecords'
import { fetchDataFreshness } from '@/api/cluster'
import { useLiveInterval } from '@/domains/foundation/bus/liveRefresh'
import { fetchClusterPostgresBackupStatus } from '@/domains/foundation/backup/api'
import { fetchDeliveryPipelines, fetchPipelineRuns, fetchReleaseWindow } from '@/api/delivery'
import { fetchCoverageDimensions } from '@/api/marketDataDimensions'
import { fetchMarketStatus, isProxyError } from '@/api/marketDataPlugin'
import { fetchReleaseRecords } from '@/api/releases'
import { actionCatalogQuery, actionDomainsOf } from '@/api/actions'
import { fetchOrchestrationStatus, isResearchProxyError } from '@/api/researchEngine'
import { useFlexQueryLiveProbe } from '@/hooks/useFlexQueryLiveProbe'
import { useIbGatewayLiveProbe } from '@/hooks/useIbGatewayLiveProbe'
import { useMarketDataLiveProbe } from '@/hooks/useMarketDataLiveProbe'
import {
  RELEASE_RECORD_LIMIT,
  releasePipelines,
  releaseWindowView,
  splitReleaseRuns,
} from '@/pages/shell/releases/releaseView'
import { backupTile, copiesTile, marketTile, pluginsTile, researchTile, type ProbeReach } from './dataTiles'
import {
  ownerVerdict,
} from './ownerModel'
import { current, errorText, useOwnerYours } from './useOwnerYours'
import { DONE_WINDOW_HOURS, doneForYou } from './doneForYou'
import { useEngineLive } from '@/api/engineLive'

/**
 * Every read the Owner Console makes. Query keys are the ones the detail pages use, so a page
 * opened after this one reads from the same cache. Release runs, the coordinator's note and the last result are read
 * only while Work's Activity page is on screen (work; R5:5.5-2: Work's own page reads none of them); everything that
 * feeds the verdict is always read.
 */
export function useOwnerConsole(blocks: { system: boolean; work: boolean; services?: boolean }) {
  const openedAt = useRef(Date.now())
  const now = Date.now()
  const { needsYou, alertsQ, nodesQ, nodes, standby, alerts, alertsError, standbyEvidence, yours } = useOwnerYours(now)
  const hasToken = operatorToken() !== ''
  // Reads the bus refreshes when it says they changed (step 4): slow polling while the stream is up, the old pace when it is down.
  const live15 = useLiveInterval(15_000), live30 = useLiveInterval(30_000), live60 = useLiveInterval(60_000)
  // Done for you (LAW-6): the action record's last day, read with For you. The window's start is rounded to the
  // minute so the query key holds still between reads.
  const doneSince = new Date(Math.floor((now - DONE_WINDOW_HOURS * 3_600_000) / 60_000) * 60_000).toISOString()
  const doneQ = useQuery({ queryKey: ['records', 'done-for-you'], queryFn: () => fetchActionRecords({ since: doneSince, limit: 500 }), refetchInterval: live60, retry: false })
  const windowQ = useQuery({ queryKey: ['delivery', 'release-window'], queryFn: fetchReleaseWindow, enabled: hasToken, refetchInterval: live15 })
  const recordsQ = useQuery({ queryKey: ['releases', 'records', RELEASE_RECORD_LIMIT], queryFn: () => fetchReleaseRecords(RELEASE_RECORD_LIMIT),
    enabled: blocks.work, refetchInterval: live30 })
  const actionsQ = useQuery({ ...actionCatalogQuery, retry: false })
  const pipelinesQ = useQuery({ queryKey: ['delivery', 'pipelines'], queryFn: fetchDeliveryPipelines, enabled: blocks.work, refetchInterval: live15 })
  const releaseNames = releasePipelines(current(recordsQ)?.status.rule_list)
  const pipelineNames = (current(pipelinesQ)?.pipelines ?? []).map(p => p.name).filter(name => releaseNames?.has(name) ?? false).sort()
  const runQs = useQueries({ queries: pipelineNames.map(name => ({ queryKey: ['delivery', 'runs', name], queryFn: () => fetchPipelineRuns(name),
    enabled: blocks.work, refetchInterval: live15 })) })

  // Business probes belong to Services; infrastructure summaries belong to System.
  const tiles = blocks.services ?? false
  const backupQ = useQuery({ queryKey: ['cluster', 'postgres', 'backup-status'], queryFn: fetchClusterPostgresBackupStatus, enabled: blocks.system, refetchInterval: 60_000, retry: false })
  const copiesQ = useQuery({ queryKey: ['cluster', 'data-freshness'], queryFn: fetchDataFreshness, enabled: blocks.system, refetchInterval: 60_000, retry: false })
  const researchQ = useQuery({ queryKey: ['research-engine-orchestration'], queryFn: fetchOrchestrationStatus, enabled: tiles, refetchInterval: 60_000, retry: 1 })
  // The session moves while the page stays open on a phone; read it again every minute (review 221 B6).
  const dimsQ = useQuery({ queryKey: ['market-data', 'coverage', 'dimensions'], queryFn: fetchCoverageDimensions, enabled: tiles, staleTime: 60_000, refetchInterval: 60_000 })
  const marketQ = useQuery({ queryKey: ['market-data', 'vitals', 'analytics'], queryFn: fetchMarketStatus, enabled: tiles, refetchInterval: 60_000, retry: 1 })
  const ib = useIbGatewayLiveProbe(30_000, tiles)
  const massive = useMarketDataLiveProbe(30_000, tiles)
  const flex = useFlexQueryLiveProbe(30_000, tiles)

  // A failed refresh voids the last answer: agents idle, nodes ready and so on are not shown from a cache (review 221 A7).
  const runtime = current(needsYou.runtimeQuery)
  // What the coordinating thread is doing: its latest note in the Owner's mailbox (2.5 G3).
  // Who the coordinator is now: the seat roster (the same read as Crew · Lines), not a session id in the code.
  const engineLive = useEngineLive()
  const seatsViaEngine = engineSeatsOn(engineLive.data)
  const rosterQ = useQuery({ queryKey: seatsQueryKey(seatsViaEngine), queryFn: ({ signal }) => fetchSeatRoster(seatsViaEngine, signal),
    enabled: blocks.work && !engineLive.isLoading, staleTime: 300_000, retry: false })
  const coordinatorThread = coordinatorThreadOf(rosterQ.data?.seats)
  const coordinatorQ = useQuery({ queryKey: ['agent-runtime-thread', coordinatorThread, 'note'], queryFn: ({ signal }) => fetchCoordinatorNote(coordinatorThread ?? '', signal),
    enabled: blocks.work && hasToken && coordinatorThread != null, retry: false, refetchInterval: 60_000 })

  const core = nodes.filter(n => n.elastic_mode !== 'standby')
  // An empty node list is a read that found nothing (no cluster access), not a cluster with no nodes.
  const nodeCount = nodes.length > 0 ? { ready: core.filter(n => n.status === 'Ready').length, total: core.length, standby: standby.length } : null


  const lane = releaseWindowView({ hasToken, isLoading: windowQ.isLoading, error: errorText(windowQ.error), data: current(windowQ), now })
  const laneText = lane.state === 'free' ? 'release lane free' : lane.state === 'held' ? 'release lane held' : 'release lane unknown'
  const records = current(recordsQ)?.records ?? []
  const runs = splitReleaseRuns(pipelineNames.map((pipeline, i) => ({ pipeline, runs: current(runQs[i])?.runs ?? [] })), records)
  // "Nothing delivering" needs every run list read now: an error, an offline pause or no answer yet is unread (review 221 A6, 222 A-R3).
  const runSources = [pipelinesQ, recordsQ, ...runQs]
  const runsRead = blocks.work && runSources.every(q => q.data !== undefined && !q.isError && !q.isPaused)
  const runsError = runSources.map(q => (q.isError ? errorText(q.error) : q.isPaused ? 'offline' : null)).find(e => e != null) ?? null
  const runsLoading = blocks.work && !runsRead && runsError == null

  const kinds = needsYou.count.state === 'known' && alerts ? { approve: needsYou.decisionItems.length, hands: alerts.yours.length } : undefined
  const verdict = ownerVerdict({ yours, kinds, approvals: needsYou.openCount.state === 'known' ? needsYou.decide.length : null, lawApprovals: needsYou.openCount.state === 'known' ? splitApprovals(needsYou.decide).laws.length : null, lane: laneText, nodes: nodeCount ? { ready: nodeCount.ready, total: nodeCount.total } : null })

  const marketData = current(marketQ)
  const marketItems = marketData != null && !isProxyError(marketData) && marketData.ok !== false ? marketData.freshness_summary ?? [] : undefined
  const marketError = marketQ.isError ? errorText(marketQ.error) : marketData != null && (isProxyError(marketData) || marketData.ok === false) ? 'market-data plugin did not answer' : null
  const dims = current(dimsQ)
  const session: string | null | undefined = dimsQ.isError ? null : dims != null ? (dims.session ?? null) : undefined
  const researchData = current(researchQ)
  const research = researchData != null && !isResearchProxyError(researchData) ? researchData.data : undefined
  const researchError = researchQ.isError ? errorText(researchQ.error) : researchData != null && isResearchProxyError(researchData) ? researchData.error : null
  const reach = (p: { probeReach: ProbeReach; readFailed: boolean }): ProbeReach => (p.readFailed ? 'unknown' : p.probeReach)
  const tileRows = [
    marketTile({ data: marketItems, error: marketError }, session),
    pluginsTile([
      { name: 'IB', reach: reach(ib), loading: ib.isLoading },
      { name: 'Massive', reach: reach(massive), loading: massive.isLoading },
      { name: 'IB Flex', reach: reach(flex), loading: flex.isLoading },
    ]),
    researchTile({ data: research, error: researchError }, now),
    backupTile({ data: current(backupQ), error: errorText(backupQ.error) }, now),
    copiesTile({ data: current(copiesQ), error: errorText(copiesQ.error) }),
  ]

  return {
    now,
    actionDomains: actionDomainsOf(actionsQ.data),
    needsYou,
    yours,
    verdict,
    alerts,
    alertsError,
    standbyEvidence,
    /** Done for you: null while unread, with the error when the read failed. */
    done: current(doneQ) ? doneForYou(current(doneQ)!.records, now, current(doneQ)!.more) : null,
    doneError: doneQ.isError ? errorText(doneQ.error) : doneQ.isPaused ? 'offline' : null,
    /** The runtime as last read, for what stops its controller (RuntimeHealthNotice, TD-411). */
    runtime,
    controls: runtime?.controls ?? [],
    controlsReadable: runtime !== undefined,
    // Paused offline is not a read either (review 493 B1): Last result, Open goals and Crew say so, not "Reading".
    runtimeError: needsYou.runtimeQuery.isError || needsYou.runtimeQuery.isPaused,
    runtimeReadAt: typeof needsYou.runtimeQuery.dataUpdatedAt === 'number' && needsYou.runtimeQuery.dataUpdatedAt > 0 ? needsYou.runtimeQuery.dataUpdatedAt : null,
    runtimeOpenedAt: openedAt.current,
    coordinator: !hasToken ? { state: 'error' as const, error: COORDINATOR_SIGN_IN }
      : rosterQ.isError ? { state: 'error' as const, error: `the seat roster could not be read, so who the coordinator is is unknown: ${errorText(rosterQ.error) ?? 'request failed'}` }
      : rosterQ.data && coordinatorThread == null ? { state: 'error' as const, error: 'the seat roster names no coordinator session' }
      : coordinatorQ.isError ? { state: 'error' as const, error: errorText(coordinatorQ.error) ?? 'Request failed' }
      : coordinatorQ.isPaused ? { state: 'error' as const, error: 'offline' }
      : coordinatorQ.data === undefined ? { state: 'loading' as const }
      : { state: 'read' as const, note: coordinatorQ.data.note, full: coordinatorQ.data.full },
    nodes,
    nodeCount,
    nodesError: errorText(nodesQ.error),
    lane,
    inFlight: runs.inProgress,
    records: records.slice(0, 4),
    runsRead,
    runsLoading,
    runsError,
    tiles: tileRows,
    updatedAt: Math.max(alertsQ.dataUpdatedAt, nodesQ.dataUpdatedAt, needsYou.query.dataUpdatedAt),
  }
}

export type OwnerConsoleData = ReturnType<typeof useOwnerConsole>
