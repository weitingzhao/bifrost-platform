import { Button, DenseTag } from '@bifrost/ui'
import { TAG_VARIANT } from '@/lib/shell/stateWords'
import { useQuery } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { fetchDataHusbandry, type HusbandryLaneView } from '@/api/dataHusbandry'
import { useOpsToolUrls } from '@/lib/architecture/opsToolRackCatalog'
import { useOrchestrationStatus } from '@/domains/tenant/orchestration/useOrchestrationStatus'
import { formatSchedulesSummary } from '@/lib/research/researchHealthCopy'
import { statusOfWord } from '@bifrost/ui/city/world'
import { massiveReadinessHref } from '@/lib/research/massiveNav'


function LaneChip({ lane }: { lane: HusbandryLaneView }) {
  return (
    <li
      className="inline-flex items-center gap-1.5 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card-fill)] px-2 py-1"
      title={lane.detail}
    >
      {/* The engine's seven words (the engine's statusOfWord); the lane's own verdict is in the hover. */}
      <DenseTag variant={TAG_VARIANT[statusOfWord(lane.verdict)]} title={lane.verdict}>{statusOfWord(lane.verdict)}</DenseTag>
      <span className="text-dense-caption font-medium text-foreground">{lane.label}</span>
      {lane.source != null && lane.source !== '' ? (
        <span className="text-dense-micro text-muted-foreground">src={lane.source}</span>
      ) : null}
    </li>
  )
}

/** Shared Market / Flex / Research husbandry strip (void ≠ fail; Job Complete ≠ success). */
export function HusbandryStrip({ className }: { className?: string }) {
  const dagster = useOpsToolUrls().dagster
  const q = useQuery({
    queryKey: ['data-husbandry'],
    queryFn: fetchDataHusbandry,
    refetchInterval: 30_000,
    retry: 1,
  })
  const orchQ = useOrchestrationStatus()
  const snap = q.data
  const schedulesLine = formatSchedulesSummary({
    schedulesTotal: orchQ.data?.schedules_total,
    schedulesRunning: orchQ.data?.schedules_running,
    schedulesStopped: orchQ.data?.schedules_stopped,
    recentFailures: orchQ.data?.recent_failures,
  })

  // Read-only. Until 2026-10-07 a degraded strip POSTed /checklist/husbandry-sync
  // from the page, which merged the probe into the checklist and could dispatch
  // full-auto remediation from whichever Console happened to be open (the Owner's
  // dev laptop included). Maintenance runs in PROD only, never on a page view.
  return (
    <div
      className={[
        'flex flex-col gap-1.5 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card-fill)] px-2.5 py-2',
        className ?? '',
      ].join(' ')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-dense-meta font-semibold uppercase tracking-wide text-muted-foreground">
          Data husbandry
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <p className="m-0 text-dense-caption text-muted-foreground">
            {q.isLoading
              ? 'Loading…'
              : snap != null
                ? `${snap.overall} · ${snap.detail}`
                : q.error != null
                  ? (q.error as Error).message
                  : '—'}
          </p>
          <Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-dense-caption" asChild>
            <a
              href={massiveReadinessHref()}
              title="Open Massive Coverage → Readiness"
            >
              <ExternalLink size={12} aria-hidden />
              Open Massive
            </a>
          </Button>
          <Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-dense-caption" asChild>
            <a
              href={dagster}
              target="_blank"
              rel="noopener noreferrer"
              title="Open Dagster batch schedule UI"
            >
              <ExternalLink size={12} aria-hidden />
              Open Dagster
            </a>
          </Button>
        </div>
      </div>
      {snap != null ? (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {snap.lanes.map(lane => (
            <LaneChip key={lane.id} lane={lane} />
          ))}
        </ul>
      ) : null}
      {schedulesLine != null ? (
        <p
          className="m-0 text-dense-caption text-muted-foreground"
          title="ops_dagster husbandry schedules"
        >
          Batch: {schedulesLine}
          {orchQ.data?.overdue ? ' · trading_day overdue' : ''}
        </p>
      ) : null}
      {snap?.note != null ? (
        <p className="m-0 text-dense-micro text-muted-foreground/80">{snap.note}</p>
      ) : null}
    </div>
  )
}
