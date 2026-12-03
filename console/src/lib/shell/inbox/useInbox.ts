import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchApprovalList } from '@/api/approvals'
import { fetchQuestionList } from '@/api/questions'
import { fetchSeatStatuses } from '@/api/seatStatus'
import { fetchTelemetryAlerts } from '@/api/telemetry'
import { WORKFORCE_REFRESH_MS, fetchWorkforce } from '@/api/workforce'
import { useLiveInterval } from '@/domains/foundation/bus/liveRefresh'
import { usePlatformAuth } from '@/hooks/usePlatformAuth'
import { NEEDS_YOU_REFRESH_MS } from '@/pages/shell/needs-you/useNeedsYou'
import { inboxItems } from './inboxFromReads'
import type { InboxItem, Scope } from './inboxModel'
import { loadLayout, saveLayout, type ViewerLayout } from './viewerLayout'

/*
 * The live frame's reads (LANE-UIDESIGN shell v5). Every query uses the key the rest of the Console already reads
 * (Needs you, the owner's alerts, the seat board), so the sidebar adds no request of its own; the bus refreshes them.
 */

export type InboxRead = { items: InboxItem[]; missing: string[]; readAt: number }

/** `scope`: on Crew the roster is read too (the Crew page's own read, same key), so everyone is a row. */
export function useInbox(scope?: Scope): InboxRead {
  const live = useLiveInterval(NEEDS_YOU_REFRESH_MS)
  const alertsEvery = useLiveInterval(30_000)
  const seatsEvery = useLiveInterval(30_000)
  const approvals = useQuery({ queryKey: ['approvals', 'all'], queryFn: () => fetchApprovalList('all'), refetchInterval: live, retry: false })
  const questions = useQuery({ queryKey: ['questions', 'all'], queryFn: () => fetchQuestionList('all'), refetchInterval: live, retry: false })
  const alerts = useQuery({ queryKey: ['telemetry', 'alerts'], queryFn: fetchTelemetryAlerts, refetchInterval: alertsEvery, retry: false })
  const seats = useQuery({ queryKey: ['seat-statuses'], queryFn: fetchSeatStatuses, refetchInterval: seatsEvery, retry: false })
  const roster = useQuery({ queryKey: ['catalog', 'workforce'], queryFn: ({ signal }) => fetchWorkforce(signal), refetchInterval: WORKFORCE_REFRESH_MS, retry: false, enabled: scope === 'crew' })
  const workforce = scope === 'crew' ? roster.data : undefined
  const stamp = Math.max(approvals.dataUpdatedAt, questions.dataUpdatedAt, alerts.dataUpdatedAt, seats.dataUpdatedAt, workforce ? roster.dataUpdatedAt : 0)
  return useMemo(() => {
    const now = Date.now()
    const missing = [
      approvals.isError && 'Cards', questions.isError && 'Questions', alerts.isError && 'Alerts', seats.isError && 'Line reports', scope === 'crew' && roster.isError && 'People',
    ].filter((x): x is string => typeof x === 'string')
    return { items: inboxItems({ approvals: approvals.data, questions: questions.data, alerts: alerts.data, seats: seats.data, workforce }, now), missing, readAt: stamp }
    // The answers and their errors are the inputs; a new read changes `stamp`.
  }, [approvals.data, questions.data, alerts.data, seats.data, approvals.isError, questions.isError, alerts.isError, seats.isError, workforce, roster.isError, scope, stamp])
}

/** The signed-in viewer's layout, kept in this browser under their principal; every change is saved at once. */
export function useViewerLayout(): [ViewerLayout, (edit: (l: ViewerLayout) => ViewerLayout) => void] {
  const { caps } = usePlatformAuth()
  const principal = caps?.authenticated ? caps.principal ?? null : null
  const store = typeof window === 'undefined' ? undefined : window.localStorage
  const [layout, setLayout] = useState(() => loadLayout(store, principal))
  // Another viewer signs in on this browser: their layout, not the last one's.
  useEffect(() => { setLayout(loadLayout(store, principal)) }, [store, principal])
  const edit = useCallback((f: (l: ViewerLayout) => ViewerLayout) => {
    setLayout(prev => {
      const next = f(prev)
      if (next !== prev) saveLayout(store, principal, next)
      return next
    })
  }, [store, principal])
  return [layout, edit]
}
