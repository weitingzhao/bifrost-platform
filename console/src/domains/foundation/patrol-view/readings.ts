import { readThroughEngine } from '@/api/engineGroupRead'

export type PatrolTrustLevel = 'L0' | 'L1' | 'L2'
export type PatrolRunResult = 'success' | 'failure' | 'skipped' | 'escalated' | 'running'
export type PatrolTrigger = 'cron' | 'manual' | 'webhook'

export type PatrolSkill = {
  id: string
  name: string
  description: string
  schedule: string
  prompt_template: string
  mcp_tools: string[]
  trust_level: PatrolTrustLevel
  scope: string
  timeout_seconds: number
  enabled: boolean
  last_run_at?: string
  last_result?: PatrolRunResult
  next_run_at?: string
  cron_actuation?: string
}

export type PatrolRun = {
  id: string
  skill_id: string
  skill_name: string
  trigger: PatrolTrigger
  started_at: string
  finished_at?: string
  duration_ms?: number
  result: PatrolRunResult
  evidence?: string
  error?: string
}

export type PatrolSkillsResponse = {
  skills: PatrolSkill[]
}

export type PatrolRunsResponse = {
  runs: PatrolRun[]
  total: number
}

export function fetchPatrolSkills(): Promise<PatrolSkillsResponse> {
  return readThroughEngine('agents', 'patrol-skills', {})
}

export function fetchPatrolRuns(limit = 50): Promise<PatrolRunsResponse> {
  return readThroughEngine('agents', 'patrol-runs', { limit: String(limit) })
}
