import { PageAnswer, statusWordOf, type PageAnswerCause, type PageAnswerStatus } from '@bifrost/ui'
import type { MatrixResponse, TopologyResponse } from '@/api/matrixTypes'
import { summarizeMatrix } from '@/lib/control-room/matrixSummary'
import type { GapOverview } from '@/domains/foundation/runtime-map/lib/gapAnalysis'
import {
  getAffectedNodeIds,
  getFailingTargets,
} from '@/domains/foundation/runtime-map/lib/runtimeMapHealth'

interface RuntimeHealthStripProps {
  topology: TopologyResponse | undefined
  matrix: MatrixResponse | undefined
  gapOverview?: GapOverview
  onSelectTarget: (targetId: string) => void
  onSelectNode: (nodeId: string) => void
  onOpenCluster?: () => void
}

const LINK = 'inline-flex min-h-10 items-center font-mono-tabular underline underline-offset-4 hover:text-foreground'

/**
 * The Hosts answer (Console layout rules v0 PageAnswer): the probe matrix in the four status words, one sentence, the
 * counts and the component coverage as its reason, and each failing probe as a cause with the hosts it runs on; a
 * probe or a host in a cause selects it on the map.
 */
export function RuntimeHealthStrip({
  topology,
  matrix,
  gapOverview,
  onSelectTarget,
  onSelectNode,
  onOpenCluster,
}: RuntimeHealthStripProps) {
  if (!topology || !matrix) return null

  const summary = summarizeMatrix(matrix)
  // A probe not read is not an answer: with any unread probe the page cannot say ok.
  const worst = statusWordOf(summary.worstReach) as PageAnswerStatus
  const status: PageAnswerStatus = worst === 'ok' && summary.unknown > 0 ? 'unknown' : worst
  const answer = summary.fail > 0 ? `${summary.fail} of ${summary.total} probes failing`
    : summary.degraded > 0 ? `${summary.degraded} of ${summary.total} probes degraded`
      : summary.ok > 0 ? (summary.unknown > 0 ? `${summary.ok} of ${summary.total} probes answer, ${summary.unknown} not read` : `All ${summary.ok} probes answer`) : 'No probe answered'
  const gap = gapOverview != null && gapOverview.totalComponents > 0
    ? ` · completion ${gapOverview.overallCompletionPct}% · live ${gapOverview.liveComponents} · planned ${gapOverview.plannedComponents}${gapOverview.failComponents > 0 ? ` · failing ${gapOverview.failComponents}` : ''} · gap ${gapOverview.plannedComponents + gapOverview.failComponents}`
    : ''
  const causes: PageAnswerCause[] = getFailingTargets(matrix).map(target => {
    const hosts = getAffectedNodeIds(topology, target.id).map(id => topology.nodes.find(n => n.id === id)).filter(n => n != null)
    return {
      key: target.id,
      status: statusWordOf(target.reachability) as PageAnswerStatus,
      text: <span className="inline-flex flex-wrap items-center gap-x-2">
        <button type="button" className={LINK} onClick={() => onSelectTarget(target.id)}>{target.id}</button>
        {target.detail ? <span className="text-muted-foreground">{target.detail}</span> : null}
        {hosts.length > 0 && <span className="text-muted-foreground">on</span>}
        {hosts.map(node => <button key={node.id} type="button" className={LINK} onClick={() => onSelectNode(node.id)}>{node.label}</button>)}
      </span>,
    }
  })

  return (
    <div aria-label="Runtime map verdict" data-testid="runtime-map-verdict">
      <PageAnswer
        level={2}
        answer={answer}
        status={status}
        reason={`${matrix.label} · ok ${summary.ok} · failing ${summary.fail} · degraded ${summary.degraded}${summary.unknown > 0 ? ` · unknown ${summary.unknown}` : ''}${gap}`}
        causes={causes}
        maxCauses={Math.max(3, causes.length)}
        actions={onOpenCluster ? [{ label: 'Open Cluster', onClick: onOpenCluster }] : undefined}
      />
    </div>
  )
}
