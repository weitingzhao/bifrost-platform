import type { ReactNode } from 'react'
import type { Signal } from '@/lib/control-room/missionSignals'
import {
  controlRoomStaleSourcesLabel,
  formatControlRoomFreshness,
  type ControlRoomBayId,
  type ControlRoomBaySignal,
} from '@/lib/control-room/controlRoomBays'
import { StatusChip } from '@bifrost/ui'
import { GroupHead, Panel } from '@/components/layout/consoleLayoutV0'
import { healthOf, type Health } from '@/components/layout/consoleLayoutV0Model'

export type ControlRoomVerdictStripProps = {
  missionSignal: Signal
  primaryCause: string
  dataUpdatedAt: number
  /** Mission probes that are stale (useMissionSnapshot) — named next to freshness. */
  staleSources?: readonly string[]
  bays: ControlRoomBaySignal[]
  isLoading?: boolean
  /** Optional secondary actions — never page-level Launch/Deploy (those live on TCC). */
  actions?: ReactNode
  /** Click a non-ok bay chip → open/scroll that bay (Summary→Detail continuity). */
  onSelectBay?: (id: ControlRoomBayId) => void
}

const ORDER: readonly Health[] = ['failing', 'degraded', 'unknown', 'ok']

/** How many checks are in each of the four words, worst first. */
function countsLabel(bays: readonly ControlRoomBaySignal[]): string {
  return ORDER.map(h => [h, bays.filter(b => healthOf(b.signal) === h).length] as const)
    .filter(([, n]) => n > 0)
    .map(([h, n]) => `${n} ${h}`)
    .join(' · ')
}

/**
 * Probes group: the mission and network probes only; the page's own answer sits above it, so this one says what
 * it covers and never reads as the whole system's.
 */
export function ControlRoomVerdictStrip({
  missionSignal,
  primaryCause,
  dataUpdatedAt,
  staleSources,
  bays,
  isLoading = false,
  actions,
  onSelectBay,
}: ControlRoomVerdictStripProps) {
  const health: Health = isLoading ? 'unknown' : healthOf(missionSignal)
  const counts = countsLabel(bays)
  const attentionBays = bays.filter(b => b.signal !== 'ok' && b.signal !== 'unknown')
  const staleLabel = isLoading ? '' : controlRoomStaleSourcesLabel(staleSources, dataUpdatedAt)

  return (
    <Panel as="section" className="control-room-verdict" aria-label="Mission and network probes" attention={health}>
      <GroupHead
        title="Probes"
        after={<StatusChip status={health} />}
        actions={actions}
      />
      <p className="m-0 min-w-0 break-words text-[13px] text-foreground" title={primaryCause}>
        {isLoading ? 'Reading the probes…' : primaryCause}
      </p>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-[12px] text-muted-foreground">
        <span>{counts || '—'}</span>
        {onSelectBay != null && attentionBays.map(bay => (
          <button
            key={bay.id}
            type="button"
            className="v0-action"
            title={`${bay.label}: ${bay.reason} — open it below`}
            onClick={() => onSelectBay(bay.id)}
          >
            <StatusChip status={healthOf(bay.signal)} />
            Open {bay.label} ›
          </button>
        ))}
        <span className="font-mono-tabular">freshness {formatControlRoomFreshness(dataUpdatedAt)}</span>
        {staleLabel !== '' ? (
          <StatusChip
            status="degraded"
            title="These probes failed, answered too long ago, or never answered — their dimensions read unknown."
          >
            {staleLabel}
          </StatusChip>
        ) : null}
      </div>
    </Panel>
  )
}
