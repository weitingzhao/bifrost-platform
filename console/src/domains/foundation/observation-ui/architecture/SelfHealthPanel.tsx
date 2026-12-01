import {
  DenseDataTable,
  DenseTableBody,
  DenseTableCell,
  DenseTableHead,
  DenseTableHeadRow,
  DenseTableHeader,
  DenseTableRow,
  DenseTag,
  StatusLamp,
} from '@bifrost/ui'
import { useQuery } from '@tanstack/react-query'
import { fetchSelfHealth } from '@/api/core'
import type { SelfHealthProbeStatus } from '@/api/matrixTypes'
import { OpsSection } from '@/components/layout/OpsSection'
import { probesForViewer } from '@/lib/shell/shellStatusLine'

const STATUS_TAG: Record<SelfHealthProbeStatus, { variant: 'success' | 'warning' | 'danger' | 'category'; label: string }> = {
  ok: { variant: 'success', label: 'ok' },
  degraded: { variant: 'warning', label: 'degraded' },
  fail: { variant: 'danger', label: 'fail' },
  unknown: { variant: 'category', label: 'unknown' },
}

const STATUS_LAMP: Record<SelfHealthProbeStatus, 'ok' | 'degraded' | 'fail' | 'unknown'> = {
  ok: 'ok',
  degraded: 'degraded',
  fail: 'fail',
  unknown: 'unknown',
}

const CATEGORY_LABEL: Record<string, string> = {
  api: 'Platform API',
  console: 'Platform Console',
  gitops: 'Argo CD sync',
}

export function SelfHealthPanel({
  collapsible = false,
  defaultCollapsed = false,
  envFilter,
  viewerOnly = false,
}: {
  collapsible?: boolean
  defaultCollapsed?: boolean
  /** When set, only show probes for that env (overall lamp still reflects full payload). */
  envFilter?: 'stg' | 'prod'
  /** Status card: probes for self-health viewer_env. The request itself has no env query. */
  viewerOnly?: boolean
} = {}) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['platform', 'self-health'],
    queryFn: fetchSelfHealth,
    refetchInterval: 30_000,
  })

  const overall = data?.overall ?? 'unknown'
  const probes = viewerOnly
    ? data != null
      ? probesForViewer(data)
      : []
    : (data?.probes ?? []).filter(p => (envFilter == null ? true : p.env === envFilter))

  return (
    <OpsSection
      title="L1 control plane self-health"
      leading={<StatusLamp value={STATUS_LAMP[overall]} kind="reach" />}
      description={
        viewerOnly
          ? 'Platform API, Console, and Argo for this console environment.'
          : envFilter == null
            ? 'Platform probes its own API, Console, and Argo Application status in the environments listed below.'
            : `Platform probes for ${envFilter.toUpperCase()} — API, Console, and Argo Application status.`
      }
      actions={
        isLoading ? (
          <DenseTag variant="category">Loading…</DenseTag>
        ) : error ? (
          <DenseTag variant="danger">Error</DenseTag>
        ) : (
          <DenseTag variant={STATUS_TAG[overall].variant}>{STATUS_TAG[overall].label}</DenseTag>
        )
      }
      bodyPadding="default"
      overflow="visible"
      variant={collapsible ? 'flat' : 'elevated'}
      collapsible={collapsible}
      defaultCollapsed={defaultCollapsed}
    >
      {error && (
        <p className="text-dense-meta text-destructive m-0">
          {error instanceof Error ? error.message : 'Failed to load self-health'}
        </p>
      )}
      {probes.length > 0 && (
        <DenseDataTable compactKeep={[1, 3, 5]}>
          <DenseTableHeader>
            <DenseTableHeadRow>
              <DenseTableHead>Component</DenseTableHead>
              <DenseTableHead>Env</DenseTableHead>
              <DenseTableHead>Status</DenseTableHead>
              <DenseTableHead>Detail</DenseTableHead>
              <DenseTableHead className="text-right">Latency</DenseTableHead>
            </DenseTableHeadRow>
          </DenseTableHeader>
          <DenseTableBody>
            {probes.map(p => {
              const tag = STATUS_TAG[p.status]
              return (
                <DenseTableRow key={p.id}>
                  <DenseTableCell className="font-medium">
                    {CATEGORY_LABEL[p.category] ?? p.category}
                  </DenseTableCell>
                  <DenseTableCell>
                    <DenseTag variant={p.env === 'prod' ? 'info' : 'category'}>{p.env}</DenseTag>
                  </DenseTableCell>
                  <DenseTableCell>
                    <DenseTag variant={tag.variant}>{tag.label}</DenseTag>
                  </DenseTableCell>
                  <DenseTableCell className="text-[var(--muted-foreground)]">
                    {p.url ? (
                      <a href={p.url} className="text-primary underline" target="_blank" rel="noreferrer">
                        {p.detail}
                      </a>
                    ) : (
                      p.detail
                    )}
                  </DenseTableCell>
                  <DenseTableCell className="text-right font-mono-tabular text-[var(--muted-foreground)]">
                    {p.latency_ms > 0 ? `${p.latency_ms}ms` : '—'}
                  </DenseTableCell>
                </DenseTableRow>
              )
            })}
          </DenseTableBody>
        </DenseDataTable>
      )}
      {!isLoading && !error && probes.length === 0 && (
        <p className="m-0 text-dense-meta text-muted-foreground">
          {viewerOnly
            ? 'No self-health probes for this console environment.'
            : envFilter != null
              ? `No self-health probes for ${envFilter.toUpperCase()}.`
              : 'No self-health probes returned.'}
        </p>
      )}
      {data?.generated_at && (
        <p className="m-0 mt-2 text-[var(--text-dense-caption)] text-[var(--muted-foreground)]">
          Last probe: {new Date(data.generated_at).toLocaleString()}
        </p>
      )}
    </OpsSection>
  )
}
