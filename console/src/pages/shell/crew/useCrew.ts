import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useEngineLive } from '@/api/engineLive'
import { fetchSeatStatuses } from '@/api/seatStatus'
import { WORKFORCE_REFRESH_MS, fetchWorkforce } from '@/api/workforce'
import { engineLettersOn, lettersQuery } from '@/domains/coordination/communication/letters'
import { useLiveInterval } from '@/domains/foundation/bus/liveRefresh'
import { useAgentThreads } from '@/hooks/useAgentThreads'
import { addressBook, crewOf, sessionNames } from './crewModel'

/*
 * Crew's reads, shared by the Crew page and the live frame's sidebar on Crew (LANE-UIDESIGN): the roster, letters
 * over 7 days, agent turns and each line's report. Both use the same query keys, so the two together make one
 * request each. The letters' since is taken at each read, never kept in the key: the platform refuses a since more
 * than a week back, so a since fixed at load made every refetch after its first minute fail (HTTP 422, 2026-12-03).
 */

export function useCrew() {
  const engineLive = useEngineLive()
  const viaEngine = engineLettersOn(engineLive.data)
  const wf = useQuery({ queryKey: ['catalog', 'workforce'], queryFn: ({ signal }) => fetchWorkforce(signal), refetchInterval: WORKFORCE_REFRESH_MS, retry: false })
  const letters = useQuery({ ...lettersQuery(viaEngine), refetchInterval: 60_000, retry: false, enabled: !engineLive.isLoading })
  const threads = useAgentThreads()
  const statusInterval = useLiveInterval(30_000)
  const statuses = useQuery({ queryKey: ['seat-statuses'], queryFn: fetchSeatStatuses, refetchInterval: statusInterval, retry: false })
  const allLetters = useMemo(() => letters.data?.letters ?? [], [letters.data])
  /** No letters held and the read is over: say not read, never none. */
  const lettersUnread = letters.data == null && !letters.isPending
  const depts = useMemo(() => (wf.data ? crewOf(wf.data, allLetters, threads.data?.threads ?? [], statuses.data ?? []) : []), [wf.data, allLetters, threads.data, statuses.data])
  const people = useMemo(() => depts.flatMap(d => d.people), [depts])
  const book = useMemo(() => addressBook(people), [people])
  /** Sessions the roster does not hold, by their heartbeat's name, for letters to or from them. */
  const names = useMemo(() => sessionNames(threads.data?.threads ?? []), [threads.data])
  return { wf, letters, threads, statuses, allLetters, lettersUnread, depts, people, book, names }
}
