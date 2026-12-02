import { serverFetch } from '@/api/serverContact'
import { useQuery } from '@tanstack/react-query'
import { SectionBand, StatusChip, statusWordOf } from '@bifrost/ui'
import { fetchAgentBridge, fetchAgentDeployStatus } from '@/api/agentOps'
import type { AgentBridgeResponse, AgentDeployTarget, RunnerStatus } from '@/api/agentTypes'
import { Lamp, Panel } from '@/components/layout/consoleLayoutV0'
import type { Health } from '@/components/layout/consoleLayoutV0Model'
import { findRunnerForDeployTarget, runnerStatusReach } from '@/lib/agent/macHostRole'

type PlatformHealth = {
  status?: string
  operator_plane?: string
}

async function fetchPlatformHealthDetail(): Promise<PlatformHealth> {
  const r = await serverFetch('/health')
  if (!r.ok) throw new Error(`health: HTTP ${r.status}`)
  return (await r.json()) as PlatformHealth
}

function runnerCards(
  bridge: AgentBridgeResponse | undefined,
  runners: RunnerStatus[],
  targets: AgentDeployTarget[],
): Array<{
  key: string
  role: string
  runner: RunnerStatus
  peer?: string
}> {
  if (targets.length > 0) {
    return targets.map(target => ({
      key: target.id,
      role: target.role,
      runner: findRunnerForDeployTarget(bridge, target) ?? {
        url: '',
        status: 'unknown',
        role: target.role,
      },
      peer: target.peer_ssh || target.peer_url,
    }))
  }
  return runners.map((runner, index) => ({
    key: runner.url || runner.role || String(index),
    role: runner.role ?? 'operator-plane',
    runner,
    peer: undefined,
  }))
}

/** The role the deploy target reports, and the host its runner answers on: never a host written here. */
function seatLabel(role: string, url?: string): string {
  let host = ''
  try { host = url ? new URL(url).hostname : '' } catch { /* no address: the role alone */ }
  return host ? `${role} (${host})` : role
}

/** The operator-plane runners the deploy targets report: status and version, plus mutual watch. */
export function MiniCards() {
  const healthQ = useQuery({
    queryKey: ['platform', 'health', 'operator-plane'],
    queryFn: fetchPlatformHealthDetail,
    refetchInterval: 60_000,
  })
  const bridgeQ = useQuery({
    queryKey: ['agent', 'bridge', 'mini-cards'],
    queryFn: fetchAgentBridge,
    refetchInterval: 60_000,
  })
  const deployQ = useQuery({
    queryKey: ['agent', 'deploy', 'mini-cards'],
    queryFn: fetchAgentDeployStatus,
    refetchInterval: 60_000,
  })
  const bridge = bridgeQ.data
  const runners =
    bridge?.runners != null && bridge.runners.length > 0
      ? bridge.runners
      : bridge != null
        ? [bridge.remediation_runner]
        : []
  const targets = deployQ.data?.targets ?? []
  const cards = runnerCards(bridge, runners, targets)
  const plane = healthQ.data?.operator_plane

  return <>
    <SectionBand id="hosts-operator-plane" title="Operator plane" persistKey="console#hosts" className="mt-1 min-h-10 lg:mt-3"
      note="Release actions live on Releases." />
    <Panel>
      <p className="m-0 text-xs text-muted-foreground">Operator plane status and version on each runner its deploy target reports, plus mutual watch.</p>
      <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="text-muted-foreground">Operator plane</span>
        <span className="font-mono [overflow-wrap:anywhere]">{plane ?? (healthQ.isLoading ? '…' : 'unknown')}</span>
      </p>
      {cards.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">
          {bridgeQ.isLoading ? 'Loading operator-plane…' : 'No operator-plane status'}
        </p>
      ) : (
        <ul className="m-0 grid list-none gap-x-6 p-0 sm:grid-cols-2">
          {cards.map(card => {
            const reach = runnerStatusReach(card.runner.status)
            const health = statusWordOf(reach) as Health
            return (
              <li key={card.key} className="flex min-w-0 flex-col gap-1 border-t border-[var(--table-rule)] py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Lamp health={health} size="sm" />
                  <span className="text-[13px] font-semibold">{seatLabel(card.role, card.runner.url)}</span>
                  <StatusChip status={health}>{card.runner.status || 'unknown'}</StatusChip>
                  {card.runner.active === true ? <StatusChip status="info">active</StatusChip> : null}
                </div>
                <p className="m-0 text-xs text-muted-foreground">
                  operator-plane · {card.runner.status || 'unknown'}
                  {' · '}
                  {card.runner.version != null && card.runner.version !== ''
                    ? card.runner.version
                    : 'version unknown'}
                </p>
                <p className="m-0 text-xs text-muted-foreground">
                  {card.peer != null && card.peer !== '' ? `Mutual watch → ${card.peer}` : 'Mutual watch not reported'}
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  </>
}
