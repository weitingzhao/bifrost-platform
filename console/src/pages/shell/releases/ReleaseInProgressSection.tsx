import { StatusChip, ViewState } from '@bifrost/ui'
import { Panel, StateRow } from '@/components/layout/consoleLayoutV0'
import { shortSha, type AttentionRun } from '@/pages/shell/releases/releaseView'

const NO_RUN_IN_PROGRESS = 'No run in flight, and every failed run has a later success.'

export type ReleaseInProgressProps = {
  runs: AttentionRun[]
  runsLoading: boolean
  errors: string[]
}

const TH = 'px-2 py-2 text-left text-xs font-normal text-muted-foreground'
const TD = 'px-2 py-2 align-top'

/**
 * The body of the page's "In progress" section: running deliver and image-build runs, and failed runs that no later
 * success of the same pipeline has covered. A running run is activity (info), a failed one failing; its own status
 * is in the hover. On a phone the table is a card list with the pipeline as the title. The release window is said
 * once, in the lanes.
 */
export function ReleaseInProgressSection({ runs, runsLoading, errors }: ReleaseInProgressProps) {
  return (
    <Panel>
      <p className="m-0 text-xs text-muted-foreground">Running deliver and image-build runs, and failed runs that no later success of the same pipeline has covered.</p>
      {errors.map(message => <StateRow key={message} kind="failed" title="Runs could not be read" detail={message} />)}
      {runsLoading && runs.length === 0 ? <ViewState kind="loading" title="Reading the release runs" rows={2} cols={4} />
        : runs.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{NO_RUN_IN_PROGRESS}</p>
          : (
            <table className="w-full text-sm" data-phone="cards">
              <thead><tr><th className={TH}>Pipeline</th><th className={TH}>Status</th><th className={TH}>Run</th><th className={TH}>Started</th><th className={TH}>Revision</th></tr></thead>
              <tbody>
                {runs.map(run => (
                  <tr key={`${run.pipeline}/${run.name}`} className="border-t border-[var(--table-rule)]">
                    <td className={`${TD} font-mono-tabular [overflow-wrap:anywhere]`} data-label="Pipeline">{run.pipeline}</td>
                    <td className={TD} data-label="Status">
                      <StatusChip status={run.kind === 'failed' ? 'failing' : 'info'} title={run.status}>{run.kind === 'failed' ? 'failed' : 'running'}</StatusChip>
                    </td>
                    <td className={`${TD} font-mono-tabular [overflow-wrap:anywhere]`} data-label="Run" title={run.name}>{run.name}</td>
                    <td className={`${TD} whitespace-nowrap`} data-label="Started" title={run.startedAt}>{run.started}</td>
                    <td className={`${TD} font-mono-tabular`} data-label="Revision">{shortSha(run.revision) || run.revision}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
    </Panel>
  )
}
