import { Button } from '@bifrost/ui'
import { ExternalLink, GitBranch } from 'lucide-react'
import { ELEMENTARY_REPORT_URL, type ElementaryStatus } from '@/api/researchEngine'
import { OpsSection } from '@/components/layout/OpsSection'
import { operatorTime } from '@/lib/shell/operatorClock'

function formatWhen(iso?: string | null): string {
  if (!iso) return '—'
  try {
    return operatorTime(iso, { seconds: true })
  } catch {
    return iso
  }
}

export function ResearchDbtCatalogTab({
  elementary,
  elementaryErr,
}: {
  elementary: ElementaryStatus | null
  elementaryErr: string | null
}) {

  const reportReady = Boolean(elementary?.present)

  return (
    <>
      <OpsSection title="Open Elementary report" collapsible defaultCollapsed={false}>
        <div className="flex flex-col gap-3 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card-fill)] px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-dense-label font-medium text-foreground">
              <GitBranch className="size-4 shrink-0 text-muted-foreground" />
              Lineage DAG · Catalog · Test coverage
            </div>
            <p className="text-dense-meta text-muted-foreground">
              Elementary OSS is a full SPA — open it in a new browser tab. Status and HTML both come
              from Research API (
              <code className="font-mono">GET /analytics/elementary</code>
              {' · '}
              <code className="font-mono">/analytics/elementary/files/*</code>
              ).
            </p>
            <p className="text-dense-meta font-mono text-muted-foreground">{ELEMENTARY_REPORT_URL}</p>
            <p className="text-dense-meta text-muted-foreground">
              {elementaryErr
                ? elementaryErr
                : reportReady
                  ? `Report present${elementary?.mtime ? ` · mtime ${formatWhen(elementary.mtime)}` : ''}`
                  : 'Report pending — regenerate after the next Dagster dbt-sepa run'}
            </p>
          </div>
          <Button asChild size="default" variant={reportReady ? 'default' : 'outline'}>
            <a href={ELEMENTARY_REPORT_URL} target="_blank" rel="noreferrer">
              <ExternalLink className="size-4" />
              Open Elementary report
            </a>
          </Button>
        </div>
      </OpsSection>
    </>
  )
}
