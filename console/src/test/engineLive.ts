import type { EngineLive } from '@/api/engineLive'

/** An engine answer that serves every read the Console switches on (the shape of GET /engine/v1/live on STG). */
export const STG_ENGINE: EngineLive = {
  routes: ['/engine/v1/communication', '/engine/v1/domains', '/engine/v1/hardware', '/engine/v1/report', '/engine/v1/delivery/lanes', '/engine/v1/agents', '/engine/v1/catalog'],
  listed: { agents: ['laws', 'owner-issues', 'plan-step', 'approval-readings', 'approvals'], catalog: ['seats'] },
}

/** What useEngineLive gives a test: STG has the engine, any other environment has none. */
export const engineLiveFor = (env: string | undefined) => ({ data: env === 'stg' ? STG_ENGINE : null, isLoading: false })
