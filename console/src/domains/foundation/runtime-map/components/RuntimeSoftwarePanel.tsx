import { useEffect, useMemo, useRef, useState } from 'react'
import { phaseWords, trackWords } from '@/domains/foundation/runtime-map/lib/hostWords'
import { Button, DenseTag, StatusChip } from '@bifrost/ui'
import type { MatrixResponse, TopologyResponse } from '@/api/matrixTypes'
import type { OpsContextResponse } from '@/api/opsContextTypes'
import { ComponentIcon } from '@/domains/foundation/runtime-map/components/ComponentIcon'
import { StatusLamp } from '@/components/StatusLamp'
import { summarizeMatrix } from '@/lib/control-room/matrixSummary'
import type { GapOverview, ScopeGapSummary } from '@/domains/foundation/runtime-map/lib/gapAnalysis'
import { componentIdForScopeTag } from '@/domains/foundation/runtime-map/lib/infraVisualRegistry'
import {
  getFailingTargets,
  layerHasFailingTarget,
  sortTargetsByReachability,
} from '@/domains/foundation/runtime-map/lib/runtimeMapHealth'
import {
  buildScopeLayers,
  filterScopeLayersForNode,
  getNode,
  type RuntimeMapSelection,
  type ScopeLayer,
  type ScopeTag,
} from '@/domains/foundation/runtime-map/lib/runtimeMapRegistry'

interface RuntimeSoftwarePanelProps {
  matrix: MatrixResponse | undefined
  context: OpsContextResponse | undefined
  topology: TopologyResponse | undefined
  selection: RuntimeMapSelection
  gapOverview?: GapOverview
  onSelectTarget: (targetId: string) => void
  onSelectScope: (tag: ScopeTag) => void
}

export function RuntimeSoftwarePanel({
  matrix,
  context,
  topology,
  selection,
  gapOverview,
  onSelectTarget,
  onSelectScope,
}: RuntimeSoftwarePanelProps) {
  const allLayers = useMemo(() => buildScopeLayers(matrix), [matrix])
  const failCount = getFailingTargets(matrix).length
  const [showAllLayers, setShowAllLayers] = useState(false)

  const selectedNode =
    selection?.kind === 'node' && topology != null ? getNode(topology, selection.id) : undefined

  const baseLayers = useMemo(() => {
    if (selectedNode) return filterScopeLayersForNode(selectedNode, allLayers)
    return allLayers
  }, [allLayers, selectedNode])

  const layers = useMemo(() => {
    if (showAllLayers || failCount === 0) return baseLayers
    return baseLayers.filter(layer => layerHasFailingTarget(layer.targetIds, matrix))
  }, [baseLayers, showAllLayers, failCount, matrix])

  const summary = matrix != null ? summarizeMatrix(matrix) : null
  const listRef = useRef<HTMLDivElement>(null)

  const scopeGapMap = useMemo(() => {
    const map = new Map<string, ScopeGapSummary>()
    for (const sg of gapOverview?.scopeGaps ?? []) map.set(sg.tag, sg)
    return map
  }, [gapOverview])

  useEffect(() => {
    if (selection?.kind !== 'target' && selection?.kind !== 'scope') return
    const root = listRef.current
    if (!root) return
    const selector =
      selection.kind === 'target'
        ? `[data-target-id="${selection.id}"]`
        : `[data-scope-tag="${selection.tag}"]`
    const el = root.querySelector(selector)
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selection])

  return (
    <section aria-label="Software stack and probes" className="v0-panel runtime-software-panel flex min-h-0 min-w-0 flex-col gap-3 p-3 sm:p-4">
      <header>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 text-[13px] font-semibold">Software stack & probes</h3>
          {failCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="min-h-10"
              onClick={() => setShowAllLayers(v => !v)}
            >
              {showAllLayers
                ? 'Show failures only'
                : `Show all layers (${baseLayers.length})`}
            </Button>
          )}
        </div>
        {summary != null && matrix != null && (
          <p className="m-0 mt-1 text-xs text-[var(--muted-foreground)]">
            {matrix.label}: ok {summary.ok} · failing {summary.fail} · degraded {summary.degraded}
            {matrix.generated_at != null && (
              <>
                {' '}
                · refreshed {formatAge(matrix.generated_at)}
              </>
            )}
            {context != null && (
              <>
                {' '}
                · deployment: {phaseWords(context.deployment.phase)} · current migration: {trackWords(context.deployment.active_track)}
              </>
            )}
          </p>
        )}
        {selectedNode != null && (
          <p className="m-0 mt-1 text-[var(--text-dense)]">
            Filtered for <strong>{selectedNode.label}</strong>
          </p>
        )}
        {failCount > 0 && !showAllLayers && (
          <p className="m-0 mt-1 text-xs text-[var(--muted-foreground)]">
            Showing {layers.length} layer(s) with failures.
          </p>
        )}
      </header>

      <div
        ref={listRef}
        className="runtime-scope-list flex flex-col overflow-auto max-h-[520px]"
      >
        {layers.map(layer => (
          <ScopeLayerCard
            key={layer.tag}
            layer={layer}
            matrix={matrix}
            scopeGap={scopeGapMap.get(layer.tag)}
            selected={selection?.kind === 'scope' && selection.tag === layer.tag}
            selectedTargetId={selection?.kind === 'target' ? selection.id : null}
            forceOpen={
              selection?.kind === 'scope' && selection.tag === layer.tag
            }
            onSelectScope={() => onSelectScope(layer.tag)}
            onSelectTarget={onSelectTarget}
          />
        ))}
      </div>
    </section>
  )
}

function ScopeLayerCard({
  layer,
  matrix,
  scopeGap,
  selected,
  selectedTargetId,
  forceOpen,
  onSelectScope,
  onSelectTarget,
}: {
  layer: ScopeLayer
  matrix: MatrixResponse | undefined
  scopeGap?: ScopeGapSummary
  selected: boolean
  selectedTargetId: string | null
  forceOpen?: boolean
  onSelectScope: () => void
  onSelectTarget: (id: string) => void
}) {
  const [open, setOpen] = useState(true)
  const isOpen = forceOpen || open
  const targets = sortTargetsByReachability(
    matrix?.targets.filter(t => layer.targetIds.includes(t.id)) ?? [],
  )

  return (
    <div
      data-scope-tag={layer.tag}
      className={[
        'runtime-scope-card border-t border-[var(--table-rule)] first:border-t-0',
        selected ? 'runtime-scope-card--selected' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <button
        type="button"
        className="runtime-scope-card-header flex min-h-10 w-full items-center gap-2 py-2 text-left"
        onClick={() => {
          setOpen(v => !v)
          onSelectScope()
        }}
      >
        <ComponentIcon
          componentId={componentIdForScopeTag(layer.tag)}
          variant="scope"
          showWell
          className="shrink-0"
        />
        <DenseTag variant="category" className="font-mono-tabular shrink-0">{layer.tag}</DenseTag>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold">{layer.component}</div>
          <div className="truncate text-xs text-[var(--muted-foreground)]">
            {layer.technology}
          </div>
        </div>
        {/* Coverage in the four words: live is ok, partial degraded, not probed unknown. */}
        {scopeGap != null && (
          <StatusChip status={scopeGap.status === 'live' ? 'ok' : scopeGap.status === 'partial' ? 'degraded' : 'unknown'} className="shrink-0">
            {scopeGap.status === 'live' ? 'live' : scopeGap.status === 'partial' ? 'partial' : 'not probed'}
          </StatusChip>
        )}
        {scopeGap == null && layer.plannedOnly && <StatusChip status="unknown" className="shrink-0">not probed</StatusChip>}
        <span aria-hidden className={`shrink-0 text-[var(--muted-foreground)] transition-transform ${isOpen ? 'rotate-90' : ''}`}>›</span>
      </button>
      {isOpen && (
        <div className="pb-2">
          {targets.length > 0 ? (
            <ul className="m-0 list-none p-0 flex flex-col gap-1">
              {targets.map(t => (
                <li key={t.id} data-target-id={t.id}>
                  <button
                    type="button"
                    className={[
                      'runtime-target-row flex min-h-10 w-full items-center gap-2 rounded-[var(--control-radius)] px-2 text-left',
                      selectedTargetId === t.id ? 'runtime-target-row--selected' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => onSelectTarget(t.id)}
                  >
                    <StatusLamp value={t.reachability} kind="reach" />
                    <span className="font-mono-tabular text-[13px]">{t.id}</span>
                    <span className="min-w-0 flex-1 truncate text-xs text-[var(--muted-foreground)]">
                      {t.detail}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-xs text-[var(--muted-foreground)]">
              {/* No probe watches it: whether it runs is not measured here, which says nothing about a plan. */}
              No probe watches this layer here, so whether it runs is not measured.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function formatAge(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60_000) return 'just now'
  const min = Math.floor(ms / 60_000)
  if (min < 60) return `${min}m ago`
  return `${Math.floor(min / 60)}h ago`
}
