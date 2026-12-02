import { Lamp } from '@/components/layout/consoleLayoutV0'
import { formatSeconds, notMonitoredVendors, type AgentHost } from '@/api/agentThreads'

/** One reporting machine: heartbeat age, lost or alive, and vendors that are not monitored. */
export function HostHeartbeatRow({ host }: { host: AgentHost }) {
  const dark = notMonitoredVendors(host)
  const lost = host.status === 'lost'
  const never = host.status === 'never_reported'
  const health = never || lost ? 'failing' : 'ok'
  return (
    <li
      className="flex w-full min-w-0 list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card)] px-3 py-2"
      data-agent-host={host.host}
      data-agent-host-status={host.status}
    >
      <span className="truncate font-mono text-[13px] font-semibold text-foreground">{host.host}</span>
      <span className="inline-flex items-center gap-1 text-[12px] text-foreground" data-health={health}>
        <Lamp health={health} size="sm" />
        <span className="font-semibold">{health}</span>
        <span className="text-muted-foreground">·</span>
        <span>{never ? 'Never reported' : lost ? 'Lost' : 'Alive'}</span>
      </span>
      <span className="text-[12px] text-muted-foreground">
        {never ? 'no heartbeat yet' : `heartbeat ${formatSeconds(host.age_seconds)} ago`}
      </span>
      {dark.length > 0 ? (
        <span className="inline-flex items-center gap-1 text-[12px] text-foreground"><Lamp health="degraded" size="sm" />{`not monitored: ${dark.join(', ')}`}</span>
      ) : null}
    </li>
  )
}
