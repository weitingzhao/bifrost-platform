import { cn, StatusChip } from '@bifrost/ui'
import type { ControlRoomAttentionItem, ControlRoomBayId } from '@/lib/control-room/controlRoomBays'
import { GroupHead, Panel } from '@/components/layout/consoleLayoutV0'
import { type Health } from '@/components/layout/consoleLayoutV0Model'

export type ControlRoomAttentionStripProps = {
  items: ControlRoomAttentionItem[]
  onSelectBay: (id: ControlRoomBayId) => void
  /** Checks that have not answered or cannot be judged: an empty list does not mean they are fine. */
  unknownCount?: number
  className?: string
}

function severityHealth(s: ControlRoomAttentionItem['severity']): Health {
  if (s === 'critical') return 'failing'
  if (s === 'warning') return 'degraded'
  return 'unknown'
}

/** Cross-bay attention queue — a row opens the owning bay (expand + scroll). */
export function ControlRoomAttentionStrip({
  items,
  onSelectBay,
  unknownCount = 0,
  className,
}: ControlRoomAttentionStripProps) {
  if (items.length === 0) {
    return (
      <Panel as="section" className={cn('control-room-attention', className)} aria-label="Attention">
        {/* An empty list is a count, not a health verdict: no green lamp, no ok word. */}
        <GroupHead title="Attention" />
        <p className="m-0 text-[13px] text-muted-foreground">
          {unknownCount > 0
            ? `Nothing failed or degraded; ${unknownCount} check${unknownCount === 1 ? '' : 's'} not judged yet.`
            : 'Nothing failed or degraded.'}
        </p>
      </Panel>
    )
  }

  const worst: Health = items.some(i => i.severity === 'critical') ? 'failing' : items.some(i => i.severity === 'warning') ? 'degraded' : 'unknown'
  return (
    <Panel as="section" className={cn('control-room-attention', className)} aria-label="Attention" attention={worst}>
      <GroupHead title="Attention" after={<StatusChip status="info">{`${items.length} item${items.length === 1 ? '' : 's'}`}</StatusChip>} />
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {items.map(item => (
          <li key={item.id}>
            <button
              type="button"
              className="flex min-h-10 w-full min-w-0 items-center gap-2 rounded-[var(--control-radius)] border border-transparent px-2 text-left hover:border-[var(--card-border)] hover:bg-[var(--muted)]"
              onClick={() => onSelectBay(item.bayId)}
            >
              <StatusChip status={severityHealth(item.severity)} />
              <span className="min-w-0 flex-1 break-words text-[13px] sm:truncate" title={`${item.severity}: ${item.summary}`}>
                {item.summary}
              </span>
              <span className="shrink-0 text-[12px] font-medium text-primary">Open bay →</span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  )
}
