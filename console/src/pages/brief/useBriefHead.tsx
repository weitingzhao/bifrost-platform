import type { ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchAliveMap } from '@/api/briefReads'
import { fetchSeatCard, type SeatCard } from '@/api/seatCard'
import { fetchAgentThreads } from '@/api/agentThreads'
import { UserMenu } from '@/components/UserMenu'
import { ThemeMenu } from '../../sdk/ThemeMenu'
import type { HeadKind } from './BriefHead'
import { type HeadAgent, type HeadSeat, headAgentOf, headSeatOf } from './aliveBlocks'
import type { HeadWhere } from './headWhere'
import { openerOf } from './opener'

/** What every brief head shows about the page whatever the page is: its level, the seat and its duty card, the agent
 *  sitting it, the account. undefined: still being read. */
export type BriefHeadOf = { kind: HeadKind | null; seat: HeadSeat | null; card: SeatCard | null | undefined; agent: HeadAgent | null | undefined; account: ReactNode }

/** The one place a brief head's who-and-where is read (CI line m_01M98KGSTB): a page passes its place
 *  (headWhere) and draws its own title, scope and clock. The reads share the page's cache keys. */
export function useBriefHead(where: HeadWhere): BriefHeadOf {
  const { kind } = where, line = openerOf() ?? where.line
  const client = useQueryClient()
  const map = useQuery({ queryKey: ['brief', 'workforce'], queryFn: ({ signal }) => fetchAliveMap(signal), enabled: line != null, staleTime: 30_000, retry: false })
  const card = useQuery({ queryKey: ['brief', 'seat-card', line], queryFn: ({ signal }) => fetchSeatCard(line!, signal), enabled: line != null, staleTime: 60_000, retry: false })
  const threads = useQuery({ queryKey: ['brief', 'agent-threads'], queryFn: () => fetchAgentThreads(), enabled: line != null, staleTime: 30_000, retry: false })
  const seat = line ? headSeatOf(map.data, line) : null
  return {
    kind,
    seat,
    card: line == null ? undefined : card.isPending ? undefined : card.data ?? null,
    agent: line == null ? undefined : threads.isPending ? undefined : headAgentOf(seat, threads.data?.threads),
    account: <UserMenu opsApiHealthy={undefined} onRefresh={() => { void client.invalidateQueries() }} signIn className="brief-account" look={<ThemeMenu />} />,
  }
}
