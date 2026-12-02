import { useQuery } from '@tanstack/react-query'
import { threadsMidTurn } from '@/api/agentThreads'
import { fetchApprovalList } from '@/api/approvals'
import { fetchSeatBoard } from '@/api/seatStatus'
import { useAgentThreads } from '@/hooks/useAgentThreads'
import { HealthWord, Lamp, Panel } from '@/components/layout/consoleLayoutV0'
import type { Health } from '@/components/layout/consoleLayoutV0Model'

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
  const sentence = loading ? 'Reading the crew…'
    : worst === 'failing' || worst === 'degraded' ? `${worst === 'failing' ? 'Failing' : 'Degraded'} — ${causes[0].label}`
      : worst === 'unknown' ? `Unknown — ${unread.join(', ')} unreadable`
        : `OK — ${plural(mid.length, 'thread', 'threads')} mid-turn, nothing waits for you`
  const counts = [
    threadsRead ? plural(mid.length, 'thread mid-turn', 'threads mid-turn') : '',
    statusesRead ? plural(seats.length, 'line status', 'line statuses') : '',
    cardsRead ? plural(cards, 'card for you', 'cards for you') : '',
  ].filter(Boolean)

  return (
    <Panel as="section" attention={worst} aria-label="Activity answer" data-tone={worst} className="w-full gap-3">
      <p className="m-0 flex min-w-0 items-center gap-3 text-[22px] font-bold leading-7 text-foreground">
        <Lamp health={worst} size="lg" />
        <span className="min-w-0 break-words">{sentence}</span>
      </p>
      {causes.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]" aria-label="Causes">
          {causes.map(c => (
            <li key={c.label} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <HealthWord health={c.health} className="sm:w-[88px]" />
              <span className="min-w-0 text-foreground">{c.label}</span>
              <span className="ml-2 text-[12px] text-[color-mix(in_srgb,var(--muted-foreground)_80%,transparent)]">{c.source}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {counts.length > 0 || (unread.length > 0 && worst !== 'unknown') ? (
        <p className="m-0 text-[13px] text-muted-foreground">
          {counts.join(' · ')}
          {unread.length > 0 && worst !== 'unknown' ? `${counts.length > 0 ? ' · ' : ''}not read: ${unread.join(', ')}` : ''}
        </p>
      ) : null}
    </Panel>
  )
}
