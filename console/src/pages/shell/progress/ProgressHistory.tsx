import { useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import { ViewState } from '@bifrost/ui'
import { GroupHead, Panel } from '@/components/layout/consoleLayoutV0'
import { AGENT_RUNTIME_POLL_MS, fetchRuntimeProgress } from '@/api/agentRuntime'
import { useLiveInterval } from '@/domains/foundation/bus/liveRefresh'
import { NowClock, Tick, relative } from './progressClock'
import { ProgressTimeline } from './ProgressTimeline'
import { runtimeUnreadLine } from '../owner/ownerModel'

/**
 * Finished work, on Records: the runtime's event timeline (steps done, decisions, plan changes, controls, releases).
 * The goal, task and attempt lists that were here went with the dispatch lane (LANE-BIZ-ALIGN, 2026-11-13).
 */
export function ProgressHistory() {
  const openedAt = useRef(Date.now())
  const progressInterval = useLiveInterval(AGENT_RUNTIME_POLL_MS)
  const runtimeQ = useQuery({ queryKey: ['agent-runtime-progress'], queryFn: ({ signal }) => fetchRuntimeProgress(signal), refetchInterval: progressInterval, retry: false })
  const runtime = runtimeQ.data
  // History stays as last read when a read fails or is paused offline, and says so with when (review 488 A1, B1).
  const unreadable = runtimeQ.isError || runtimeQ.isPaused
  const readAt = runtimeQ.dataUpdatedAt > 0 ? runtimeQ.dataUpdatedAt : null
  // Layout rules v0 (10-cockpit/I99 batch 1): one panel, its head says when the runtime was last updated; a read that
  // failed keeps what was read before under one alert line that says when (the line stays whole: review 488 A1).
  return <NowClock><Panel as="section" aria-label="Work history" className="w-full min-w-0">
    <GroupHead title="History" after={!unreadable ? <span className="text-xs text-muted-foreground">Runtime updated: <time title={runtime?.generated_at}><Tick text={now => relative(runtime?.generated_at || '', now)} /></time></span> : null} />
    {runtimeQ.isPending && !runtimeQ.isPaused && <ViewState kind="loading" title="Reading the agent runtime" rows={4} cols={2} />}
    {unreadable && <p role="alert" className="m-0 break-words text-[13px] leading-5 text-foreground"><Tick text={now => `${runtimeUnreadLine(readAt, openedAt.current, now)}${runtimeQ.error ? ` Error: ${runtimeQ.error.message}` : ' Offline.'}${runtime ? ' Below is what was read then.' : ''}`} /></p>}
    <ProgressTimeline runtime={runtime} now={Date.now()} />
  </Panel></NowClock>
}
