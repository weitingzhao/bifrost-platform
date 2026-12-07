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
  const releaseError = errorText(releases.error) ?? releases.data?.error ?? releases.data?.status.rules_error ?? null
  return <div className="flex min-w-0 flex-col gap-3">
      <OpsSection
        title="Versions"
        description="One row per line the release rules name. A cell shows the live image or operator-plane version where the platform reads one, otherwise the newest deploying release record; without either the version is unknown."
        bodyPadding="none"
        overflow="visible"
        bodyClassName="ops-section-body--table"
      >
        {/* Layout rules v0: each read that failed is one StateRow (signed out is its own); the cells it feeds say
            Unknown, never a made-up version (I99 batch 1). */}
        {releaseError != null && releaseError !== '' && (isSignedOutError(releases.error)
          ? <StateRow kind="signedout" title="Sign in to read the release records" detail="Versions without a live image are unknown until then." />
          : <StateRow kind="failed" title="Release records could not be read" detail={`${releaseError}. Versions without a live image are unknown.`} />)}
        {runningImages.error != null && (isSignedOutError(runningImages.error)
          ? <StateRow kind="signedout" title="Sign in to read the running images" detail="Running versions are unknown until then." />
          : <StateRow kind="failed" title="Running images could not be read" detail={`${errorText(runningImages.error) ?? 'Read failed'}. Running versions are unknown.`} />)}
        <DenseDataTable>
          <DenseTableHeader>
            <DenseTableHeadRow>
              <DenseTableHead>Application</DenseTableHead>
              <DenseTableHead>STG</DenseTableHead>
              <DenseTableHead>PROD</DenseTableHead>
            </DenseTableHeadRow>
          </DenseTableHeader>
          <DenseTableBody>
            {lanes.length === 0 && (
              <DenseTableRow><DenseTableCell colSpan={3} className="text-muted-foreground">{releases.isLoading || runningImages.isLoading ? '…' : 'No release rules read: which lines ship is unknown.'}</DenseTableCell></DenseTableRow>
            )}
            {lanes.map(lane => {
              const stg = versionCell({ records, lane, env: 'stg', runningImages: imageCells })
              const prod = versionCell({ records, lane, env: 'prod', runningImages: imageCells })
              const loading = releases.isLoading || runningImages.isLoading
              return (
                <DenseTableRow key={lane}>
                  <DenseTableCell className="font-medium">{lane}</DenseTableCell>
                  <DenseTableCell className="max-w-[280px] truncate font-mono-tabular" title={stg.title}>
                    {loading && (stg.text === '—' || stg.text === 'Unknown') ? '…' : stg.text}
                  </DenseTableCell>
                  <DenseTableCell className="max-w-[280px] truncate font-mono-tabular" title={prod.title}>
                    {loading && (prod.text === '—' || prod.text === 'Unknown') ? '…' : prod.text}
                  </DenseTableCell>
                </DenseTableRow>
              )
            })}
          </DenseTableBody>
        </DenseDataTable>
      </OpsSection>

    <a href="#releases">Release history, STG smoke and rollback requests</a>
  </div>
}
