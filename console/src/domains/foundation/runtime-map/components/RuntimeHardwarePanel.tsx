import { useState } from 'react'
import type { TopologyResponse } from '@/api/matrixTypes'
import { InfraMapCanvas } from '@/domains/foundation/runtime-map/components/InfraMapCanvas'
import { defaultRoleView } from '@/domains/foundation/runtime-map/lib/hostWords'
import type { LayoutMode } from '@/domains/foundation/runtime-map/lib/infraMapLayout'
import type { RoleView, StackChipModel } from '@/domains/foundation/runtime-map/lib/roleComponentRegistry'

interface RuntimeHardwarePanelProps {
  data: TopologyResponse
  clusterLive?: boolean
  onOpenCluster?: () => void
  selectedNodeId: string | null
  selectedEdgeId: string | null
  highlightNodeIds: string[]
  highlightEdgeIds?: string[]
  highlightChipIds?: string[]
  selectedChipId?: string | null
  onSelectNode: (nodeId: string) => void
  onSelectEdge: (edgeId: string) => void
  onSelectChip: (chip: StackChipModel, nodeId: string) => void
}

export function RuntimeHardwarePanel({
  data,
  clusterLive,
  onOpenCluster,
  selectedNodeId,
  selectedEdgeId,
  highlightNodeIds,
  highlightEdgeIds,
  highlightChipIds,
  selectedChipId,
  onSelectNode,
  onSelectEdge,
  onSelectChip,
}: RuntimeHardwarePanelProps) {
  // Opens on the stack the topology readout says the system runs on (its deployment phase), not on a fixed view.
  const [roleView, setRoleView] = useState<RoleView>(() => defaultRoleView(data.deployment_phase))
  const [showGhostOverlay, setShowGhostOverlay] = useState(false)
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('dataPath')

  return (
    <section aria-label="Hardware topology" className="v0-panel runtime-hardware-panel flex min-w-0 flex-col gap-3 p-3 sm:p-4">
      <InfraMapCanvas
        data={data}
        clusterLive={clusterLive}
        onOpenCluster={onOpenCluster}
        roleView={roleView}
        onRoleViewChange={setRoleView}
        layoutMode={layoutMode}
        onLayoutModeChange={setLayoutMode}
        showGhostOverlay={showGhostOverlay}
        onToggleGhostOverlay={() => setShowGhostOverlay(v => !v)}
        selectedNodeId={selectedNodeId}
        selectedEdgeId={selectedEdgeId}
        highlightNodeIds={highlightNodeIds}
        highlightEdgeIds={highlightEdgeIds}
        highlightChipIds={highlightChipIds}
        selectedChipId={selectedChipId}
        onSelectNode={onSelectNode}
        onSelectEdge={onSelectEdge}
        onSelectChip={onSelectChip}
      />
    </section>
  )
}
