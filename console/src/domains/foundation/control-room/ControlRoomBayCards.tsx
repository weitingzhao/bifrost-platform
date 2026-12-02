import { cn, StatusChip } from '@bifrost/ui'
import {
  type ControlRoomBayId,
  type ControlRoomBaySignal,
} from '@/lib/control-room/controlRoomBays'
import { GroupHead } from '@/components/layout/consoleLayoutV0'
import { healthOf } from '@/components/layout/consoleLayoutV0Model'

export type ControlRoomBayCardsProps = {
  bays: ControlRoomBaySignal[]
  activeBay: ControlRoomBayId | null
  openBayIds: ReadonlySet<ControlRoomBayId>
  onSelectBay: (id: ControlRoomBayId) => void
}

function BayCard({
  bay,
  selected,
  open,
  onSelect,
}: {
  bay: ControlRoomBaySignal
  selected: boolean
  open: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'control-room-bay-card flex min-h-10 min-w-[10rem] flex-1 flex-col gap-1 rounded-[var(--card-radius)] border bg-[var(--card)] px-3 py-2 text-left transition-colors hover:bg-[var(--muted)]',
        selected || open ? 'border-[var(--primary)]' : 'border-[var(--card-border)]',
      )}
      aria-pressed={open}
    >
      <span className="flex w-full flex-wrap items-center gap-2">
        <span className="shrink-0 text-[13px] font-semibold text-foreground">{bay.label}</span>
        <StatusChip status={healthOf(bay.signal)} />
        {open && <span className="ml-auto text-[12px] font-medium text-muted-foreground">Shown below ↓</span>}
      </span>
      <span className="line-clamp-2 text-[12px] text-muted-foreground" title={bay.reason}>
        {bay.reason}
      </span>
    </button>
  )
}

/**
 * One card per check — the sole picker; click opens that check's detail below (accordion).
 */
export function ControlRoomBayCards({
  bays,
  activeBay,
  openBayIds,
  onSelectBay,
}: ControlRoomBayCardsProps) {
  return (
    <section className="control-room-bay-cards flex flex-col gap-2" aria-label="Checks">
      <GroupHead title="Checks" after={<span className="text-[12px] text-muted-foreground">Pick one to open its detail below</span>} />
      <div className="flex flex-wrap gap-2">
        {bays.map(bay => (
          <BayCard
            key={bay.id}
            bay={bay}
            selected={activeBay === bay.id}
            open={openBayIds.has(bay.id)}
            onSelect={() => onSelectBay(bay.id)}
          />
        ))}
      </div>
    </section>
  )
}
