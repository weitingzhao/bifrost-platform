import { useQuery } from '@tanstack/react-query'
import { DenseDataTable, DenseTableBody, DenseTableCell, DenseTableHead, DenseTableHeadRow, DenseTableHeader, DenseTableRow } from '@bifrost/ui'
import { OpsSection } from '@/components/layout/OpsSection'
import { StateRow } from '@/components/layout/consoleLayoutV0'
import { isSignedOutError } from '@/components/layout/consoleLayoutV0Model'
import { fetchReleaseRecords, fetchRunningImages } from '@/api/releases'
import { RELEASE_RECORD_LIMIT, versionCell, versionLanes } from '../releases/releaseView'
function errorText(error: unknown): string | null { return error instanceof Error ? error.message : null }
export function ServiceVersions() {
  const releases = useQuery({
    queryKey: ['releases', 'records', RELEASE_RECORD_LIMIT],
    queryFn: () => fetchReleaseRecords(RELEASE_RECORD_LIMIT),
    refetchInterval: 30_000,
  })
  const runningImages = useQuery({
    queryKey: ['releases', 'running-images'],
    queryFn: fetchRunningImages,
    refetchInterval: 30_000,
  })
  const records = releases.data?.records ?? []
  const imageCells = runningImages.data?.cells
  const lanes = versionLanes(releases.data?.status.rule_list, imageCells)
  const loading = releases.isLoading || runningImages.isLoading
  const shown = (c: { text: string; title?: string }) => (loading && (c.text === '—' || c.text === 'Unknown') ? { ...c, text: '…' } : c)
  const rows = lanes.map(lane => ({
    lane,
    stg: shown(versionCell({ records, lane, env: 'stg', runningImages: imageCells })),
    prod: shown(versionCell({ records, lane, env: 'prod', runningImages: imageCells })),
  }))
  const releaseError = errorText(releases.error) ?? releases.data?.error ?? releases.data?.status.rules_error ?? null
  return <div className="flex min-w-0 flex-col gap-3">
      <OpsSection
        title="Versions"
        description="One row per line the release rules name. A cell shows the live image or operator-plane version where the platform reads one, otherwise the newest deploying release record; without either the version is unknown."
        bodyPadding="none"
        overflow="visible"
        bodyClassName="ops-section-body--table"
      >
        {/* Layout rules v0: each read that failed is one StateRow (signed out is its own) saying in one sentence which
            versions are not known; the error's own text is on hover. The table keeps the last answer (I100). */}
        {releaseError != null && releaseError !== '' && (isSignedOutError(releases.error)
          ? <StateRow kind="signedout" title="Sign in to read the release records" detail="Versions without a running image are unknown until then." />
          : <StateRow kind="failed" title="Release records could not be read" why={releaseError} detail={records.length ? 'Release versions are from the last answer.' : 'Versions without a running image are unknown.'} />)}
        {runningImages.error != null && (isSignedOutError(runningImages.error)
          ? <StateRow kind="signedout" title="Sign in to read the running images" detail="Running versions are unknown until then." />
          : <StateRow kind="failed" title="Running images could not be read" why={errorText(runningImages.error) ?? undefined} detail={imageCells ? 'Running versions are from the last answer.' : 'Running versions are unknown.'} />)}
        {lanes.length === 0 ? (
          <p className="m-0 px-3 py-2 text-sm text-muted-foreground">{loading ? '…' : 'No release rules read: which lines ship is unknown.'}</p>
        ) : <>
          {/* Wide: one row per line. Narrow (under 640px): one small card per line, STG over PROD, so neither column
              scrolls out of sight (I100, the Owner's 390 review). */}
          <div className="hidden sm:block">
            <DenseDataTable>
              <DenseTableHeader>
                <DenseTableHeadRow>
                  <DenseTableHead>Application</DenseTableHead>
                  <DenseTableHead>STG</DenseTableHead>
                  <DenseTableHead>PROD</DenseTableHead>
                </DenseTableHeadRow>
              </DenseTableHeader>
              <DenseTableBody>
                {rows.map(r => (
                  <DenseTableRow key={r.lane}>
                    <DenseTableCell className="font-medium">{r.lane}</DenseTableCell>
                    <DenseTableCell className="whitespace-normal font-mono-tabular [overflow-wrap:anywhere]" title={r.stg.title}>{r.stg.text}</DenseTableCell>
                    <DenseTableCell className="whitespace-normal font-mono-tabular [overflow-wrap:anywhere]" title={r.prod.title}>{r.prod.text}</DenseTableCell>
                  </DenseTableRow>
                ))}
              </DenseTableBody>
            </DenseDataTable>
          </div>
          <ul aria-label="Versions" className="m-0 flex list-none flex-col gap-2 p-3 sm:hidden">
            {rows.map(r => (
              <li key={r.lane} className="flex min-w-0 flex-col gap-0.5 rounded-[var(--control-radius)] bg-[var(--control-fill)] px-3 py-2 text-sm">
                <span className="font-medium">{r.lane}</span>
                {([['STG', r.stg], ['PROD', r.prod]] as const).map(([env, c]) => (
                  <span key={env} className="flex min-w-0 gap-2 text-xs">
                    <span className="w-10 shrink-0 text-muted-foreground">{env}</span>
                    <span className="min-w-0 font-mono-tabular [overflow-wrap:anywhere]" title={c.title}>{c.text}</span>
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </>}
      </OpsSection>

    <a href="#releases">Release history, STG smoke and rollback requests</a>
  </div>
}
