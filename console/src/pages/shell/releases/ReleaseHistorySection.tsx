import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SectionBand, StatusChip, ViewState } from '@bifrost/ui'
import type { ReleaseListResponse, ReleaseRecord } from '@/api/releases'
import { serverFetch } from '@/api/serverContact'
import { readThroughEngine } from '@/api/engineGroupRead'
import { LedgerGrid } from '@bifrost/ui/city/ledger'
import { GroupHead, Panel, StateRow } from '@/components/layout/consoleLayoutV0'
import {
  historyScope,
  HISTORY_LIMIT,
  releaseLedgerTable,
  shortSha,
  type SupersededRun,
} from '@/pages/shell/releases/releaseView'

export type ReleaseHistoryProps = {
  records: ReleaseRecord[]
  recordsLoading: boolean
  recordsError: string | null
  superseded: SupersededRun[]
  /** The page the fold is remembered for. */
  persistKey: string
}

const TH = 'px-2 py-2 text-left text-xs font-normal text-muted-foreground'
const TD = 'px-2 py-2 align-top'

/**
 * The page's "History" section, folded: its band and its body, placed among the page's sections. Finished releases,
 * and failed runs a later success of the same pipeline superseded. The page reads the newest 40 for its lanes; here
 * every record the platform keeps is read (the list takes any ?limit=, no cursor), and only once the section is
 * opened (PROD keeps far more than 40).
 */
export function ReleaseHistorySection({ records, recordsLoading, recordsError, superseded, persistKey }: ReleaseHistoryProps) {
  const [open, setOpen] = useState(false)
  const history = useQuery({
    queryKey: ['releases', 'records', 'history', HISTORY_LIMIT],
    queryFn: ({ signal }) => readThroughEngine<ReleaseListResponse>('delivery', 'releases', { limit: String(HISTORY_LIMIT) }, async () => {
      const r = await serverFetch(`/api/v1/releases?limit=${HISTORY_LIMIT}`, { signal })
      if (!r.ok) throw new Error(`releases: HTTP ${r.status}`)
      return (await r.json()) as ReleaseListResponse
    }, signal),
    enabled: open,
    // PROD keeps 1673 records (1.1 MB on 2026-11-23); the list has no cursor or total yet (asked of delivery), so it is
    // read up to HISTORY_LIMIT on opening and refreshed slowly, not every minute.
    refetchInterval: 5 * 60_000,
  })
  const all = history.data && !history.data.error ? history.data.records : null
  const shown = all ?? records
  const historyError = history.error instanceof Error ? history.error.message : history.data?.error || null
  const count = recordsLoading && all == null ? '…' : String(shown.length + superseded.length)
  return <>
    <SectionBand id="release-history" title={`History · ${count}`} open={open} onOpenChange={setOpen} persistKey={persistKey} className="min-h-10" />
    <Panel>
      <p className="m-0 text-xs text-muted-foreground">Finished releases, and failed runs a later success of the same pipeline superseded.</p>
      <GroupHead title="Recent releases" />
      <p className="m-0 text-xs text-muted-foreground">Deploying runs roll out; image builds are deployed later by a pin or GitOps sync.</p>
      {recordsError != null && recordsError !== '' && <StateRow kind="failed" title="Release records could not be read" detail={recordsError} />}
      <div className="min-w-0">
        {recordsLoading ? <ViewState kind="loading" title="Reading the release records" rows={3} cols={4} /> : (
          <LedgerGrid
            table={releaseLedgerTable(shown)}
            selected=""
            onSelect={() => {}}
            scope={historyScope({ shown: shown.length, full: all != null, reading: open && history.isLoading, error: historyError })}
          />
        )}
      </div>

      <GroupHead title="Superseded failures" />
      {superseded.length === 0 ? <p className="m-0 text-sm text-muted-foreground">No superseded failures.</p> : (
        <table className="w-full text-sm" data-phone="cards">
          <thead>
            <tr><th className={TH}>Pipeline</th><th className={TH}>Status</th><th className={TH}>Run</th><th className={TH}>Started</th><th className={TH}>Revision</th><th className={TH}>Superseded by</th></tr>
          </thead>
          <tbody>
            {superseded.map(run => (
              <tr key={`${run.pipeline}/${run.name}`} className="border-t border-[var(--table-rule)]">
                <td className={`${TD} font-mono-tabular [overflow-wrap:anywhere]`} data-label="Pipeline">{run.pipeline}</td>
                <td className={`${TD} whitespace-nowrap`} data-label="Status"><StatusChip status="info">superseded</StatusChip> <span className="text-muted-foreground">{run.status}</span></td>
                <td className={`${TD} font-mono-tabular [overflow-wrap:anywhere]`} data-label="Run" title={run.name}>{run.name}</td>
                <td className={`${TD} whitespace-nowrap`} data-label="Started" title={run.startedAt}>{run.started}</td>
                <td className={`${TD} font-mono-tabular`} data-label="Revision">{shortSha(run.revision) || run.revision}</td>
                <td className={`${TD} font-mono-tabular [overflow-wrap:anywhere]`} data-label="Superseded by" title={run.supersededBy}>{run.supersededBy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  </>
}
