import { useQuery } from '@tanstack/react-query'
import { LinesLedger, type LedgerLineDetail, type LedgerLines } from '@bifrost/ui/city/linesledger'
import { engineQueryKey, engineUnreachableText, readEngine } from '@/api/engine'
import { engineServes, useEngineLive, type EngineLive } from '@/api/engineLive'
import { viewerRead } from '@/api/approvals'
import { useHashParam } from '@/lib/shell/useHashSection'
import { formatShellHash } from '@/lib/shell/consoleRoutes'

const AGENTS = '/engine/v1/agents'
const LINES = '/api/v1/agentrt/ledger/lines'

/** Whether this environment reads the ledgers through the engine (its own word, GET /engine/v1/live). */
export const engineLedgersOn = (live: EngineLive | null | undefined): boolean =>
  engineServes(live, AGENTS, 'ledger-lines') && engineServes(live, AGENTS, 'ledger-line')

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
function asLines(d: LedgerLines): LedgerLines {
  if (d == null || !Array.isArray(d.lines)) throw new Error('the answer is not the lines\' ledgers')
  return d
}
function asDetail(d: LedgerLineDetail): LedgerLineDetail {
  if (d == null || typeof d.id !== 'string' || !Array.isArray(d.items) || !Array.isArray(d.standards)) throw new Error('the answer is not a line\'s ledger')
  return { ...d, goals: Array.isArray(d.goals) ? d.goals : [], refs: Array.isArray(d.refs) ? d.refs : [] }
}
/** The all-lines read, shared by Ledgers and Trace (one cache entry). */
export const ledgerLinesQuery = (viaEngine: boolean, ready: boolean) => ({
  queryKey: viaEngine ? engineQueryKey(AGENTS, { read: 'ledger-lines' }) : ['ledger', 'lines'],
  queryFn: ({ signal }: { signal: AbortSignal }) => (viaEngine ? readAgents<LedgerLines>({ read: 'ledger-lines' }, signal) : readDirect<LedgerLines>('Ledgers', LINES, signal)).then(asLines),
  enabled: ready, refetchInterval: 60_000, retry: false,
})
/** One line's ledger, shared by Ledgers and Trace. */
export const ledgerLineQuery = (viaEngine: boolean, ready: boolean, line: string) => ({
  queryKey: viaEngine ? engineQueryKey(AGENTS, { read: 'ledger-line', line }) : ['ledger', 'line', line],
  queryFn: ({ signal }: { signal: AbortSignal }) => (viaEngine
    ? readAgents<LedgerLineDetail>({ read: 'ledger-line', line }, signal)
    : readDirect<LedgerLineDetail>('Ledger', `${LINES}/${encodeURIComponent(line)}`, signal)).then(asDetail),
  enabled: ready && line !== '', refetchInterval: 60_000, retry: false,
})
const errorText = (label: string, e: unknown) => `${label} could not be read: ${e instanceof Error ? e.message : String(e)}`
const ledgersHref = (line: string) => formatShellHash('command', new URLSearchParams(line ? { section: 'ledgers', line } : { section: 'ledgers' }).toString())

/**
 * Plan → Ledgers: every line's ledger, the states the platform computed from evidence (administration line's
 * /ledger readouts). The opened line is in the address (line=), so a link opens it. Failed reads say why.
 */
export function OwnerLedgers() {
  const live = useEngineLive()
  const viaEngine = engineLedgersOn(live.data)
  const ready = !live.isLoading
  const selected = useHashParam('line') ?? ''
  const lines = useQuery(ledgerLinesQuery(viaEngine, ready))
  const detail = useQuery(ledgerLineQuery(viaEngine, ready, selected))
  const errors = [
    ...(lines.isError ? [errorText('The ledgers', lines.error)] : []),
    ...(detail.isError ? [errorText(`The ledger of ${selected}`, detail.error)] : []),
  ]
  return <LinesLedger
    lines={lines.data ?? null}
    selected={selected}
    onSelect={id => { window.location.hash = ledgersHref(id) }}
    detail={detail.data ?? null}
    errors={errors}
    detailError={detail.isError ? (detail.error instanceof Error ? detail.error.message : String(detail.error)) : undefined}
  />
}
