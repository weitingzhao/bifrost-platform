import { useQuery } from '@tanstack/react-query'
import { DenseDataTable, DenseTableBody, DenseTableCell, DenseTableHead, DenseTableHeadRow, DenseTableHeader, DenseTableRow } from '@bifrost/ui'
import { OpsSection } from '@/components/layout/OpsSection'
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
        {releaseError != null && releaseError !== '' && (
          <p className="m-0 px-3 py-2 text-[var(--text-dense-meta)] text-[var(--destructive)]">{releaseError}</p>
        )}
        {errorText(runningImages.error) != null && (
          <p className="m-0 px-3 py-2 text-[var(--text-dense-meta)] text-[var(--destructive)]">{errorText(runningImages.error)}</p>
        )}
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
