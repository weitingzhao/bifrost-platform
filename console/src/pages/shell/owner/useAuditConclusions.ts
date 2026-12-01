import { useQuery } from '@tanstack/react-query'
import { useEngineLive } from '@/api/engineLive'
import { auditThreadOf, fetchAuditConclusions } from '@/api/auditConclusions'
import { engineSeatsOn, fetchSeatRoster, seatsQueryKey } from '@/domains/coordination/communication/seatRoster'

/** The audit's standing conclusions, by the thread that sits the audit seat now (read from the roster, never written here). */
export function useAuditConclusions() {
  const engineLive = useEngineLive()
  const viaEngine = engineSeatsOn(engineLive.data)
  const seats = useQuery({ queryKey: seatsQueryKey(viaEngine), queryFn: ({ signal }) => fetchSeatRoster(viaEngine, signal), enabled: !engineLive.isLoading, staleTime: 300_000, retry: false })
  const author = auditThreadOf(seats.data?.seats)
  const q = useQuery({
    queryKey: ['audit', 'conclusions', author],
    queryFn: ({ signal }) => fetchAuditConclusions(author!, signal),
    enabled: author != null, refetchInterval: 300_000, retry: false,
  })
  const why = seats.error instanceof Error ? `the seat roster could not be read: ${seats.error.message}`
    : seats.data && author == null ? 'no seat in the roster owns the audit domain'
    : q.error instanceof Error ? q.error.message : null
  return { conclusions: q.data, author, why, loading: engineLive.isLoading || seats.isLoading || (author != null && q.isLoading) }
}
