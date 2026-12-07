import { loopFrameOn } from '@/lib/shell/loopFrame'
import { Bar, Card, Stat } from './OwnerParts'
import type { Tone } from './ownerModel'
import { OpsVerdictStrip } from '@/components/layout/OpsVerdictStrip'
import { useSystemVerdict } from '@/domains/foundation/shell/useShellStatusLine'
import { TAG_VARIANT } from '@/lib/shell/stateWords'
import type { OwnerConsoleData } from './useOwnerConsole'
import { StateRow } from '@/components/layout/consoleLayoutV0'

function nodeTone(status: string, mode: string | undefined): Tone {
  if (mode === 'standby') return 'muted'
  return status === 'Ready' ? 'ok' : 'fail'
}

/** System: platform alerts and cluster nodes. Delivery belongs to Work. */
export function OwnerSystem({ data }: { data: OwnerConsoleData }) {
  const { alerts, nodes, nodeCount } = data
  const yoursCritical = alerts?.yours.filter(r => r.tone === 'fail').length ?? 0
  return <section aria-label="System" className="flex flex-col gap-3">
    <h2 className="m-0 text-lg font-semibold">System</h2>
    <SystemVerdictStrip />
    <div className="grid gap-4 @3xl:grid-cols-2">
      <Card label="Health" title="Health" more={{ href: '#status', text: loopFrameOn() ? 'Health' : 'Status' }}>
        {data.alertsError && <p role="alert" className="m-0 text-sm">Alerts could not be read: {data.alertsError}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Stat value={alerts?.critical ?? (data.alertsError ? '?' : '…')} label={yoursCritical > 0 && yoursCritical === alerts?.critical ? 'critical · yours' : 'critical to look at'} tone={alerts && alerts.critical > 0 ? 'fail' : undefined} />
          <Stat value={alerts?.warning ?? (data.alertsError ? '?' : '…')} label="warnings to look at" tone={alerts && alerts.warning > 0 ? 'warn' : undefined} />
        </div>
        {alerts && <p className="m-0 text-sm text-muted-foreground">{alerts.total} firing in all, as the frame counts: {alerts.critical + alerts.warning} to look at,{alerts.unrated > 0 ? ` ${alerts.unrated} with no severity on the rule,` : ''} {alerts.noise} from planned standby or info{alerts.merged > 0 ? `, ${alerts.merged} told with another` : ''}.</p>}
      </Card>
    </div>
    <Card label="Nodes" title={nodeCount ? `Nodes · ${nodeCount.ready} of ${nodeCount.total} ready${nodeCount.standby ? `, ${nodeCount.standby} on standby` : ''}` : 'Nodes'} more={{ href: '#infrastructure?section=cluster', text: loopFrameOn() ? 'Cluster' : 'Infrastructure' }}>
      {/* Layout rules v0: a failed read and an empty list are each one StateRow (I99 batch 1). */}
      {data.nodesError && <StateRow kind="failed" title="Nodes could not be read" detail={`${data.nodesError}. The nodes are unknown.`} />}
      {!data.nodesError && nodes.length === 0 && <StateRow kind="empty" title="No nodes reported yet" />}
      <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 @xl:grid-cols-3 @5xl:grid-cols-6">{nodes.map(node => {
        const tone = nodeTone(node.status, node.elastic_mode)
        const standby = node.elastic_mode === 'standby'
        return <li key={node.name} className="flex min-w-0 flex-col gap-1.5 rounded-[var(--control-radius)] border-t-4 bg-[var(--control-fill)] p-2.5" style={{ borderTopColor: `var(${tone === 'ok' ? '--color-lamp-green' : tone === 'fail' ? '--color-lamp-red' : '--color-lamp-gray'})` }}>
          {/* Two to a row on a phone: the state wraps under the name whole, never broken inside the word (I99 batch 1). */}
          <div className="flex flex-wrap items-baseline justify-between gap-x-1"><span className="min-w-0 truncate font-mono text-sm font-semibold" title={node.name}>{node.name}</span><span className="shrink-0 whitespace-nowrap text-xs font-semibold">{standby ? 'Standby' : node.status}</span></div>
          <span className="truncate text-xs text-muted-foreground" title={node.roles}>{node.roles || node.workload_label || '—'}</span>
          {!standby && <>
            <div className="flex justify-between text-xs"><span>CPU</span><span className="font-mono">{node.cpu_usage_percent != null ? `${node.cpu_usage_percent.toFixed(1)}%` : '—'}</span></div>
            <Bar percent={node.cpu_usage_percent ?? 0} tone="info" />
            <div className="flex justify-between text-xs"><span>Memory</span><span className="font-mono">{node.memory_usage_percent != null ? `${node.memory_usage_percent.toFixed(1)}%` : '—'}</span></div>
            <Bar percent={node.memory_usage_percent ?? 0} tone="info" />
          </>}
        </li>
      })}</ul>
    </Card>
  </section>
}

const WORD = { ok: 'ok', degraded: 'warn', failing: 'fail', unknown: 'unknown', loading: 'pending' } as const
const LAMP = { ok: 'ok', degraded: 'degraded', failing: 'fail', unknown: 'unknown', loading: 'unknown' } as const

/**
 * System's verdict first (every page leads with one sentence and its numbers, from the source the
 * frame uses): the same useSystemVerdict as the frame's status line, so the two never disagree.
 */
function SystemVerdictStrip() {
  const { verdict } = useSystemVerdict()
  const word = WORD[verdict.tone]
  const rest = verdict.sentence.replace(/^(All clear|Degraded|Failing|Unknown)\s*—?\s*/, '')
  return (
    <OpsVerdictStrip
      title="SYSTEM"
      ariaLabel="System verdict"
      compact
      lamp={LAMP[verdict.tone]}
      tagLabel={word === 'pending' ? '…' : word}
      tagVariant={TAG_VARIANT[word]}
      summary={[`System ${word === 'pending' ? '…' : word}`, rest].filter(Boolean).join(' · ')}
    />
  )
}
