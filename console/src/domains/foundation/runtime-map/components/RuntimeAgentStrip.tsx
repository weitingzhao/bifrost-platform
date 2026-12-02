import { useMemo, useState } from 'react'
import type { MatrixResponse, TopologyResponse } from '@/api/matrixTypes'
import type { OpsContextResponse } from '@/api/opsContextTypes'
import type { GapOverview } from '@/domains/foundation/runtime-map/lib/gapAnalysis'
import { buildRuntimeLlmPack } from '@/domains/foundation/runtime-map/lib/buildRuntimeLlmPack'
import type { RuntimeMapSelection } from '@/domains/foundation/runtime-map/lib/runtimeMapRegistry'

interface RuntimeAgentStripProps {
  topology: TopologyResponse | undefined
  matrix: MatrixResponse | undefined
  context: OpsContextResponse | undefined
  selection: RuntimeMapSelection
  gapOverview?: GapOverview
}

async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text)
}

/**
 * The body of the Hosts page's "Agent context" section (folded by its band): the topology-scoped pack an agent reads,
 * narrowed by the map's selection, and a copy action.
 */
export function RuntimeAgentStrip({
  topology,
  matrix,
  context,
  selection,
  gapOverview,
}: RuntimeAgentStripProps) {
  const [copied, setCopied] = useState(false)

  const pack = useMemo(
    () => buildRuntimeLlmPack(topology, matrix, context, selection, gapOverview),
    [topology, matrix, context, selection, gapOverview],
  )

  async function handleCopy() {
    await copyText(pack)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }

  return (
    <section aria-label="Agent context" className="v0-panel agent-focus-dock flex min-w-0 flex-col gap-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-xs text-[var(--muted-foreground)]">
          Topology-scoped pack — selection highlights hardware / SCOPE / gap context.
        </p>
        <button type="button" className="v0-action" onClick={() => void handleCopy()} disabled={topology == null}>
          {copied ? 'Copied' : 'Copy all'}
        </button>
      </div>
      <pre className="llm-content-pre m-0 max-h-96 overflow-auto font-mono-tabular text-xs">{pack}</pre>
    </section>
  )
}
