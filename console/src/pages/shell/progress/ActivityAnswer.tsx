import { useQuery } from '@tanstack/react-query'
import { threadsMidTurn } from '@/api/agentThreads'
import { fetchApprovalList } from '@/api/approvals'
import { fetchSeatBoard } from '@/api/seatStatus'
import { useAgentThreads } from '@/hooks/useAgentThreads'
import { PageAnswer } from '@bifrost/ui'
import { isSignedOutError, type Health } from '@/components/layout/consoleLayoutV0Model'

const REFRESH_MS = 30_000

type Cause = { health: 'failing' | 'degraded'; label: string; source: string }

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Work → Activity's answer: is the crew working, and does anything need the Owner. Read from the same queries the
 * sections below use (seat statuses, agent threads, pending cards), so it adds no request of its own.
 */
export function ActivityAnswer() {
  const board = useQuery({ queryKey: ['seat-board'], queryFn: fetchSeatBoard, refetchInterval: REFRESH_MS, retry: false })
  const threads = useAgentThreads()
  const approvals = useQuery({ queryKey: ['approvals', 'pending'], queryFn: () => fetchApprovalList('pending'), refetchInterval: REFRESH_MS, retry: false })

  const mid = threadsMidTurn(threads.data?.threads ?? [])
  const silent = mid.filter(t => t.status === 'silent' || t.status === 'host_lost').length
  const waiting = mid.filter(t => t.status === 'waiting_owner').length
  const hostsDown = (threads.data?.hosts ?? []).filter(h => h.status !== 'alive').length
  const seats = board.data?.seats ?? []
  const stale = seats.filter(s => s.stale === true).length
  const cards = approvals.data?.length ?? 0

  const threadsRead = threads.data != null && !threads.isError
  const statusesRead = board.data != null && !board.isError
  const cardsRead = approvals.data != null && !approvals.isError
  const unread = [statusesRead ? '' : 'line statuses', threadsRead ? '' : 'agent threads', cardsRead ? '' : 'cards'].filter(Boolean)
  const loading = (board.isLoading || threads.isLoading || approvals.isLoading) && unread.length === 3

  const causes: Cause[] = []
  if (threadsRead && silent > 0) causes.push({ health: 'failing', label: plural(silent, 'thread silent or its host lost', 'threads silent or their host lost'), source: 'agent threads' })
  if (threadsRead && hostsDown > 0) causes.push({ health: 'failing', label: plural(hostsDown, 'host lost or never reported', 'hosts lost or never reported'), source: 'hosts' })
  if (cardsRead && cards > 0) causes.push({ health: 'degraded', label: plural(cards, 'card waits for you', 'cards wait for you'), source: 'approvals' })
  if (threadsRead && waiting > 0) causes.push({ health: 'degraded', label: plural(waiting, 'thread waits for you', 'threads wait for you'), source: 'agent threads' })
  if (statusesRead && stale > 0) causes.push({ health: 'degraded', label: plural(stale, 'line status is stale', 'line statuses are stale'), source: 'line statuses' })

  const worst: Health = causes.some(c => c.health === 'failing') ? 'failing' : causes.length > 0 ? 'degraded' : unread.length > 0 || loading ? 'unknown' : 'ok'
  const sentence = loading ? 'Reading the crew'
    : worst === 'failing' || worst === 'degraded' ? `${worst === 'failing' ? 'Failing' : 'Degraded'} — ${causes[0].label}`
      : worst === 'unknown' ? `Unknown — ${unread.join(', ')} unreadable`
        : `OK — ${plural(mid.length, 'thread', 'threads')} mid-turn, nothing waits for you`
  const counts = [
    threadsRead ? plural(mid.length, 'thread mid-turn', 'threads mid-turn') : '',
    statusesRead ? plural(seats.length, 'line status', 'line statuses') : '',
    cardsRead ? plural(cards, 'card for you', 'cards for you') : '',
  ].filter(Boolean)

  const signedOut = unread.length === 3 && [board.error, threads.error, approvals.error].every(e => e == null || isSignedOutError(e))
  return (
    <PageAnswer
      id="activity-answer"
      level={2}
      answer={sentence}
      status={worst}
      view={loading ? 'loading' : worst === 'unknown' && signedOut && !loading ? 'signedout' : undefined}
      reason={counts.length > 0 || (unread.length > 0 && worst !== 'unknown')
        ? `${counts.join(' · ')}${unread.length > 0 && worst !== 'unknown' ? `${counts.length > 0 ? ' · ' : ''}not read: ${unread.join(', ')}` : ''}`
        : undefined}
      causes={causes.map(c => ({
        key: c.label,
        status: c.health,
        text: <>{c.label}<span className="ml-2 text-[12px] text-[color-mix(in_srgb,var(--muted-foreground)_80%,transparent)]">{c.source}</span></>,
      }))}
    />
  )
}
