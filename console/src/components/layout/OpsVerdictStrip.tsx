import type { ReactNode } from 'react'
import { DenseTag, StatusLamp, cn } from '@bifrost/ui'

export type OpsVerdictLamp = 'ok' | 'degraded' | 'fail' | 'unknown'
export type OpsVerdictTagVariant = 'success' | 'warning' | 'danger' | 'neutral' | 'info'

export type OpsVerdictStripProps = {
  /** Uppercase verdict title, e.g. "SYSTEM VERDICT · PROD" — may include inline NS Segment. */
  title: ReactNode
  lamp: OpsVerdictLamp
  tagLabel: string
  tagVariant: OpsVerdictTagVariant
  /** Explains the tag when its color is intentionally non-alerting. */
  tagTitle?: string
  /** One-line cause / metrics (may include inline tags). */
  summary: ReactNode
  /** Primary CTAs — always discoverable. */
  actions?: ReactNode
  /** Optional second line (metrics, chips, hints). */
  meta?: ReactNode
  /** Extra chips after the primary verdict tag (same row). */
  extraTags?: ReactNode
  /** Optional body under the strip (e.g. ranked issues) — same panel, one composition. */
  body?: ReactNode
  /** Optional icon before title (e.g. Task Mode icon). */
  leading?: ReactNode
  /** Single-row, tighter padding — meta stays on the first line. */
  compact?: boolean
  ariaLabel?: string
  className?: string
}

/**
 * Shared page verdict — first act on the canvas (Mission Control + Rocket Placement/Cluster).
 * StatusLamp · title · DenseTag · summary · actions (+ optional meta / body).
 * Rocket lane operate pages use LaneStateStrip instead.
 */
export function OpsVerdictStrip({
  title,
  lamp,
  tagLabel,
  tagVariant,
  tagTitle,
  summary,
  actions,
  meta,
  extraTags,
  body,
  leading,
  compact = false,
  ariaLabel = 'Page verdict',
  className,
}: OpsVerdictStripProps) {
  const metaNode =
    meta != null ? (
      <div
        className={cn(
          'flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[var(--text-dense-caption)] text-muted-foreground',
          !compact && 'mt-1 gap-x-3',
        )}
      >
        {meta}
      </div>
    ) : null

  const identityRow = (
    <>
      <StatusLamp value={lamp} kind="reach" />
      {leading}
      {typeof title === 'string' ? (
        <span className="text-[var(--text-dense-label)] font-semibold tracking-wide">{title}</span>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">{title}</div>
      )}
      <DenseTag variant={tagVariant} title={tagTitle} className="text-[10px] font-semibold">
        {tagLabel}
      </DenseTag>
      {extraTags}
    </>
  )

  const summaryNode = (
    <span className="min-w-0 text-[var(--text-dense-meta)]">{summary}</span>
  )

  return (
    <section
      className={cn('page-section panel-elevated px-3', compact ? 'py-1.5' : 'py-2.5', className)}
      aria-label={ariaLabel}
    >
      {compact ? (
        <div className="flex flex-col gap-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {identityRow}
            {actions != null ? (
              <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                {actions}
              </div>
            ) : null}
          </div>
          {(summary != null || meta != null) ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              {summaryNode}
              {metaNode}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {identityRow}
          {/* On a phone the summary takes its own line and wraps; nothing of it is cut off. */}
          <span className="min-w-0 basis-full break-words text-[var(--text-dense-meta)] sm:basis-0 sm:flex-1">{summary}</span>
          {actions != null ? (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div>
          ) : null}
        </div>
      )}
      {!compact ? metaNode : null}
      {body != null ? (
        <div className="cluster-health-verdict-body mt-2 border-t border-[var(--table-rule)] pt-2">{body}</div>
      ) : null}
    </section>
  )
}
