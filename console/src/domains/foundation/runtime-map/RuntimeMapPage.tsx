import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ClusterSummary } from '@/api/clusterTypes'
import type { MatrixResponse, TopologyResponse } from '@/api/matrixTypes'
import type { OpsContextResponse } from '@/api/opsContextTypes'
import { SectionBand, ViewState } from '@bifrost/ui'
import { StateRow } from '@/components/layout/consoleLayoutV0'
import { RuntimeAgentStrip } from '@/domains/foundation/runtime-map/components/RuntimeAgentStrip'
import { RuntimeHardwarePanel } from '@/domains/foundation/runtime-map/components/RuntimeHardwarePanel'
import { RuntimeHealthStrip } from '@/domains/foundation/runtime-map/components/RuntimeHealthStrip'
import { RuntimeMapDrawer } from '@/domains/foundation/runtime-map/components/RuntimeMapDrawer'
import { RuntimeSoftwarePanel } from '@/domains/foundation/runtime-map/components/RuntimeSoftwarePanel'
import { buildGapOverview } from '@/domains/foundation/runtime-map/lib/gapAnalysis'
import { chipIdsMatchingTarget } from '@/domains/foundation/runtime-map/lib/infraVisualRegistry'
import type { RuntimeMapNavigateOptions } from '@/domains/foundation/runtime-map/lib/runtimeMapNavigation'
import type { StackChipModel } from '@/domains/foundation/runtime-map/lib/roleComponentRegistry'
import {
  filterEdgesByTarget,
  filterNodesByTarget,
  getEdge,
  type RuntimeMapSelection,
  type ScopeTag,
} from '@/domains/foundation/runtime-map/lib/runtimeMapRegistry'

/** Folds on the Hosts page are remembered under its address. */
const HOSTS_FOLD_KEY = 'console#hosts'

interface RuntimeMapPageProps {
  topology: TopologyResponse | undefined
  matrix: MatrixResponse | undefined
  context: OpsContextResponse | undefined
  clusterSummary?: ClusterSummary
  isLoading: boolean
  error: Error | null
  initialFocus?: RuntimeMapNavigateOptions | null
  onInitialFocusConsumed?: () => void
  onOpenCluster?: () => void
}

export function RuntimeMapPage({
  topology,
  matrix,
  context,
  clusterSummary,
  isLoading,
  error,
  initialFocus,
  onInitialFocusConsumed,
  onOpenCluster,
}: RuntimeMapPageProps) {
  const [selection, setSelection] = useState<RuntimeMapSelection>(null)
  const [showFullMatrix, setShowFullMatrix] = useState(false)
  const [selectedChipId, setSelectedChipId] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [userDismissedDrawer, setUserDismissedDrawer] = useState(false)

  const gapOverview = useMemo(
    () => buildGapOverview(topology, matrix, 'compose'),
    [topology, matrix],
  )

  const applySelection = useCallback(
    (next: RuntimeMapSelection, chipId?: string | null) => {
      setShowFullMatrix(false)
      setSelection(next)
      setSelectedChipId(chipId ?? null)
      if (!userDismissedDrawer && next != null) {
        setDrawerOpen(true)
      }
    },
    [userDismissedDrawer],
  )

  useEffect(() => {
    if (initialFocus == null || isLoading || !topology) return
    if (initialFocus.targetId) {
      applySelection({ kind: 'target', id: initialFocus.targetId })
    }
    onInitialFocusConsumed?.()
  }, [initialFocus, isLoading, topology, applySelection, onInitialFocusConsumed])

  const selectedNodeId = selection?.kind === 'node' ? selection.id : null
  const selectedEdgeId = selection?.kind === 'edge' ? selection.id : null

  const highlightNodeIds = useMemo(() => {
    if (!topology) return []
    if (selection?.kind === 'target') return filterNodesByTarget(selection.id, topology)
    if (selection?.kind === 'edge') {
      const edge = getEdge(topology, selection.id)
      if (!edge) return []
      return edge.from === edge.to ? [edge.from] : [edge.from, edge.to]
    }
    if (selection?.kind === 'node') return [selection.id]
    return []
  }, [topology, selection])

  const highlightEdgeIds = useMemo(() => {
    if (!topology) return []
    if (selection?.kind === 'target') return filterEdgesByTarget(selection.id, topology)
    return []
  }, [topology, selection])

  const highlightChipIds = useMemo(() => {
    if (!topology) return []
    if (selection?.kind === 'target') return chipIdsMatchingTarget(topology, selection.id)
    if (selection?.kind === 'edge') {
      const edge = getEdge(topology, selection.id)
      if (edge?.matrix_target) return chipIdsMatchingTarget(topology, edge.matrix_target)
    }
    return []
  }, [topology, selection])

  const handleSelectChip = (chip: StackChipModel, nodeId: string) => {
    if (chip.matrixTargetId) {
      applySelection({ kind: 'target', id: chip.matrixTargetId }, chip.chipId)
      return
    }
    if (chip.scopeTag) {
      applySelection({ kind: 'scope', tag: chip.scopeTag }, chip.chipId)
      return
    }
    applySelection({ kind: 'node', id: nodeId }, chip.chipId)
  }

  if (isLoading) {
    return <ViewState kind="loading" title="Loading runtime map" rows={4} cols={4} />
  }

  if (error) {
    return <StateRow kind="failed" title="Failed to load runtime map" detail={error.message} />
  }

  if (!topology) {
    return <StateRow kind="notwired" title="Topology data unavailable." />
  }

  const clusterLive = clusterSummary?.reachability === 'ok'

  const drawerSelection = drawerOpen ? selection : null

  // The answer, then the map and the probes as one section, then the agent pack folded: siblings of the Hosts page,
  // so each band folds its own body.
  return (
    <>
      <RuntimeHealthStrip
        topology={topology}
        matrix={matrix}
        gapOverview={gapOverview}
        onSelectTarget={id => applySelection({ kind: 'target', id })}
        onSelectNode={id => applySelection({ kind: 'node', id })}
        onOpenCluster={onOpenCluster}
      />

      <SectionBand id="hosts-map" title="Hardware and software" persistKey={HOSTS_FOLD_KEY} className="mt-1 min-h-10 lg:mt-3"
        note="Select a host, a link or a component to sync both panels" />
      <div className="runtime-map-layout runtime-map-split grid min-h-0 min-w-0 gap-4 min-[1600px]:grid-cols-[11fr_9fr]">
        <RuntimeHardwarePanel
          data={topology}
          clusterLive={clusterLive}
          onOpenCluster={onOpenCluster}
          selectedNodeId={selectedNodeId}
          selectedEdgeId={selectedEdgeId}
          highlightNodeIds={highlightNodeIds}
          highlightEdgeIds={highlightEdgeIds}
          highlightChipIds={highlightChipIds}
          selectedChipId={selectedChipId}
          onSelectNode={id => applySelection({ kind: 'node', id })}
          onSelectEdge={id => applySelection({ kind: 'edge', id })}
          onSelectChip={handleSelectChip}
        />
        <RuntimeSoftwarePanel
          matrix={matrix}
          context={context}
          topology={topology}
          selection={selection}
          gapOverview={gapOverview}
          onSelectTarget={id => applySelection({ kind: 'target', id })}
          onSelectScope={tag => applySelection({ kind: 'scope', tag })}
        />
      </div>

      <RuntimeMapDrawer
        selection={drawerSelection}
        topology={topology}
        matrix={matrix}
        context={context}
        showFullMatrix={showFullMatrix}
        onClose={() => {
          setShowFullMatrix(false)
          setSelection(null)
          setSelectedChipId(null)
          setDrawerOpen(false)
          setUserDismissedDrawer(true)
        }}
        onToggleFullMatrix={() => setShowFullMatrix(v => !v)}
      />

      <SectionBand id="hosts-agent-context" title="Agent context" persistKey={HOSTS_FOLD_KEY} defaultOpen={false} className="mt-1 min-h-10 lg:mt-3"
        note="A topology-scoped pack for an agent; the selection narrows it" />
      <RuntimeAgentStrip
        topology={topology}
        matrix={matrix}
        context={context}
        selection={selection}
        gapOverview={gapOverview}
      />

    </>
  )
}

export type { RuntimeMapSelection, ScopeTag }
