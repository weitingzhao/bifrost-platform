import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useEngineLive } from '@/api/engineLive'
import { fetchSeatStatuses } from '@/api/seatStatus'
import { WORKFORCE_REFRESH_MS, fetchWorkforce } from '@/api/workforce'
import { engineLettersOn, fetchLetters, lettersQueryKey, lettersSince } from '@/domains/coordination/communication/letters'
import { useLiveInterval } from '@/domains/foundation/bus/liveRefresh'
import { useAgentThreads } from '@/hooks/useAgentThreads'
import { addressBook, crewOf } from './crewModel'

/*
 * Crew's reads, shared by the Crew page and the live frame's sidebar on Crew (LANE-UIDESIGN): the roster, letters
 * over 7 days, agent turns and each line's report. Both use the same query keys, so the two together make one
 * request each; the letters window is fixed once per page load so the key is the same for both.
 */

let since: string | null = null
const sinceOnce = () => (since ??= lettersSince())

export function useCrew() {
  const engineLive = useEngineLive()
  const viaEngine = engineLettersOn(engineLive.data)
  const from = sinceOnce()
  const wf = useQuery({ queryKey: ['catalog', 'workforce'], queryFn: ({ signal }) => fetchWorkforce(signal), refetchInterval: WORKFORCE_REFRESH_MS, retry: false })
  const letters = useQuery({ queryKey: [...lettersQueryKey(viaEngine), from], queryFn: ({ signal }) => fetchLetters(viaEngine, from, signal), refetchInterval: 60_000, retry: false, enabled: !engineLive.isLoading })
  const threads = useAgentThreads()
  const statusInterval = useLiveInterval(30_000)
  const statuses = useQuery({ queryKey: ['seat-statuses'], queryFn: fetchSeatStatuses, refetchInterval: statusInterval, retry: false })
  const allLetters = useMemo(() => letters.data?.letters ?? [], [letters.data])
  const depts = useMemo(() => (wf.data ? crewOf(wf.data, allLetters, threads.data?.threads ?? [], statuses.data ?? []) : []), [wf.data, allLetters, threads.data, statuses.data])
  const people = useMemo(() => depts.flatMap(d => d.people), [depts])
  const book = useMemo(() => addressBook(people), [people])
  return { wf, letters, threads, statuses, allLetters, depts, people, book }
}
