import { useMemo } from 'react'
import { StatusChip, statusWordOf } from '@bifrost/ui'
import type { TopologyNode, TopologyResponse } from '@/api/matrixTypes'
import { Lamp } from '@/components/layout/consoleLayoutV0'
import type { Health } from '@/components/layout/consoleLayoutV0Model'
import type { GapOverview } from '@/domains/foundation/runtime-map/lib/gapAnalysis'
import { chipsForNode, type RoleView, type StackChipModel } from '@/domains/foundation/runtime-map/lib/roleComponentRegistry'
import { countServiceStats, hostRoleLine } from '@/domains/foundation/runtime-map/lib/runtimeMapRegistry'
import { hostNames, partsText } from '@/domains/foundation/runtime-map/lib/hostWords'
import { StackChip } from './StackChip'

const GROUP_LABELS: Record<string, string> = { external: 'External', linux: 'Linux', mac: 'Mac', compute: 'GPU' }

/**
 * The hardware topology on a phone: one 44px row a host (its lamp, name, role and address, probes and live
 * components), in the topology's own order (row, then column); the selected or highlighted host opens to its
 * components. The links between hosts are drawn only on the desk's map.
 */
export function HostList({ data, roleView, gapOverview, selectedNodeId, highlightNodeIds, highlightChipIds, selectedChipId, onSelectNode, onSelectChip }: {
  data: TopologyResponse
  roleView: RoleView
  gapOverview: GapOverview
  selectedNodeId: string | null
  highlightNodeIds: Set<string>
  highlightChipIds: Set<string>
  selectedChipId?: string | null
  onSelectNode: (nodeId: string) => void
  onSelectChip?: (chip: StackChipModel, nodeId: string) => void
}) {
  const nodes = useMemo(() => [...data.nodes].sort((a, b) => a.grid.row - b.grid.row || a.grid.col - b.grid.col), [data.nodes])
  const gaps = useMemo(() => new Map(gapOverview.nodeGaps.map(g => [g.nodeId, g])), [gapOverview])
  // Two hosts can share a label (two Mac Minis): each shows its address beside it.
  const names = useMemo(() => hostNames(data.nodes), [data.nodes])
  return (
    <ul aria-label="Hosts" className="m-0 flex list-none flex-col p-0">
      {nodes.map(node => <HostRow key={node.id} node={node} name={names.get(node.id) ?? node.label} roleView={roleView} gap={gaps.get(node.id)}
        open={selectedNodeId === node.id || highlightNodeIds.has(node.id)} highlightChipIds={highlightChipIds} selectedChipId={selectedChipId}
        onSelect={() => onSelectNode(node.id)} onSelectChip={onSelectChip ? chip => onSelectChip(chip, node.id) : undefined} />)}
    </ul>
  )
}

function HostRow({ node, name, roleView, gap, open, highlightChipIds, selectedChipId, onSelect, onSelectChip }: {
  node: TopologyNode
  name: string
  roleView: RoleView
  gap?: GapOverview['nodeGaps'][number]
  open: boolean
  highlightChipIds: Set<string>
  selectedChipId?: string | null
  onSelect: () => void
  onSelectChip?: (chip: StackChipModel) => void
}) {
  const stats = countServiceStats(node.matrix_services ?? [])
  const role = hostRoleLine(node, roleView)
  const health = statusWordOf(node.status) as Health
  const chips = open ? chipsForNode(node, roleView, {}) : []
  return (
    <li data-host={node.id} data-open={open ? 'yes' : 'no'} className="border-t border-[var(--table-rule)] first:border-t-0">
      <button type="button" aria-expanded={open} onClick={onSelect} title={`${name} · ${node.status}`}
        className="flex min-h-11 w-full min-w-0 items-center gap-2 py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
        <Lamp health={health} size="sm" label={health} />
        {/* Name and sub-line wrap and the address shows whole; the probes and parts go on their own line under them. */}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[13px] font-semibold [overflow-wrap:anywhere]">{name}</span>
          <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {[role, GROUP_LABELS[node.group] ?? node.group].filter(Boolean).join(' · ')}
            {node.host ? <> · <span data-host-address className="whitespace-nowrap font-mono-tabular">{node.host}</span></> : null}
          </span>
          {(stats.total > 0 || (gap != null && gap.totalCount > 0)) && <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {stats.total > 0 && <StatusChip status={stats.fail > 0 ? 'failing' : 'info'} title={`${stats.ok} of ${stats.total} probes on this host answer`}>{stats.fail > 0 ? `${stats.fail} probes failing` : `probes ${stats.ok}/${stats.total}`}</StatusChip>}
            {gap != null && gap.totalCount > 0 && <span className="text-xs text-muted-foreground" title={`${gap.totalCount} components on this host in this view`}>{partsText(gap)}</span>}
          </span>}
        </span>
        <span aria-hidden className={`shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
      </button>
      {open && chips.length > 0 && <div className="flex flex-wrap gap-2 pb-3">
        {chips.map(chip => <StackChip key={`${roleView}-${chip.chipId}`} chip={chip} roleView={roleView}
          selected={selectedChipId === chip.chipId} highlighted={highlightChipIds.has(chip.chipId)} onClick={onSelectChip ? () => onSelectChip(chip) : undefined} />)}
      </div>}
    </li>
  )
}
