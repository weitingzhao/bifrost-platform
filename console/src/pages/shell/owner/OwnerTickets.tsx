import { useQuery } from '@tanstack/react-query'
import { AdministrationTickets, type TicketCard, type TicketReadings } from '@bifrost/ui/city/administration'
import { engineQueryKey, engineUnreachableText, readEngine } from '@/api/engine'
import { engineServes, type EngineLive } from '@/api/engineLive'
import { useEngineLive } from '@/api/engineLive'
import { viewerRead } from '@/api/approvals'
import { approvalHref } from '@/lib/shell/consoleRoutes'

const AGENTS = '/engine/v1/agents'

/** Whether this environment reads both through the engine (its own word, GET /engine/v1/live). */
export const engineTicketsOn = (live: EngineLive | null | undefined): boolean =>
  engineServes(live, AGENTS, 'approval-readings') && engineServes(live, AGENTS, 'approvals')

async function readAgents<T>(query: Record<string, string>, signal: AbortSignal): Promise<T> {
  const a = await readEngine<T>(AGENTS, { query, signal })
  if (!a.reached) throw new Error(engineUnreachableText(a))
  if (a.data == null) {
    const why = a.evidence.filter(e => e.outcome !== 'read').map(e => e.source + (e.detail ? ': ' + e.detail : '')).join('; ')
    throw new Error(why || 'no data')
  }
  return a.data
}
async function readDirect<T>(label: string, path: string, signal: AbortSignal): Promise<T> {
  return (await (await viewerRead(label, path, signal)).json()) as T
}

/** A readings body this page can read: days and open are lists; anything else is said as not read, never drawn as 0. */
function asReadings(d: TicketReadings): TicketReadings {
  if (d == null || !Array.isArray(d.days) || !Array.isArray(d.open)) throw new Error('the answer is not the approval readings')
  return d
}

const errorText = (label: string, e: unknown) => `${label} could not be read: ${e instanceof Error ? e.message : String(e)}`

/**
 * Plan → Tickets: what reached the Owner today (law tickets, the six classes, daily cards whose target is 0) and the
 * cards still open, from the platform's approval records and the cards themselves. A read that failed is said above
 * what was read; numbers without their cards stay numbers.
 */
export function OwnerTickets() {
  const live = useEngineLive()
  const viaEngine = engineTicketsOn(live.data)
  const ready = !live.isLoading
  const readings = useQuery({
    queryKey: viaEngine ? engineQueryKey(AGENTS, { read: 'approval-readings' }) : ['readings', 'approvals'],
    queryFn: ({ signal }) => (viaEngine
      ? readAgents<TicketReadings>({ read: 'approval-readings' }, signal)
      : readDirect<TicketReadings>('Approval readings', '/api/v1/readings/approvals', signal)).then(asReadings),
    enabled: ready, refetchInterval: 60_000, retry: false,
  })
  const cards = useQuery({
    queryKey: viaEngine ? engineQueryKey(AGENTS, { read: 'approvals', status: 'all' }) : ['approvals', 'all'],
    queryFn: ({ signal }) => (viaEngine
      ? readAgents<{ approvals?: TicketCard[] }>({ read: 'approvals', status: 'all' }, signal)
      : readDirect<{ approvals?: TicketCard[] }>('Approvals', '/api/v1/approvals?status=all', signal)).then(d => (Array.isArray(d?.approvals) ? d.approvals : [])),
    enabled: ready, refetchInterval: 60_000, retry: false,
  })
  const errors = [
    ...(readings.isError ? [errorText('The approval records', readings.error)] : []),
    ...(cards.isError ? [errorText('The cards', cards.error)] : []),
  ]
  return <AdministrationTickets
    readings={readings.data ?? null}
    cards={cards.data ?? null}
    errors={errors}
    cardHref={n => approvalHref(String(n))}
  />
}
