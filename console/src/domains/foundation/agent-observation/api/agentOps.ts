import type { AgentBridgeResponse, AgentDeployStatusResponse } from './agentTypes'
import { readThroughEngine } from '@/api/engineGroupRead'

export function fetchAgentDeployStatus(): Promise<AgentDeployStatusResponse> {
  return readThroughEngine('agents', 'agent-deploy', {})
}

export function fetchAgentBridge(): Promise<AgentBridgeResponse> {
  return readThroughEngine('agents', 'agent-bridge', {})
}
