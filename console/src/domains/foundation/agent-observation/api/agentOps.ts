import { serverFetch } from '@/api/serverContact'
import type { AgentBridgeResponse, AgentDeployStatusResponse } from './agentTypes'
import { parseError } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'

export function fetchAgentDeployStatus(): Promise<AgentDeployStatusResponse> {
  return readThroughEngine('agents', 'agent-deploy', {}, async () => {
    const r = await serverFetch('/api/v1/agent/deploy')
    if (!r.ok) throw await parseError('agent deploy status', r)
    return r.json() as Promise<AgentDeployStatusResponse>
  })
}

export function fetchAgentBridge(): Promise<AgentBridgeResponse> {
  return readThroughEngine('agents', 'agent-bridge', {}, async () => {
    const r = await serverFetch('/api/v1/agent/bridge')
    if (!r.ok) throw await parseError('agent bridge', r)
    return r.json() as Promise<AgentBridgeResponse>
  })
}
