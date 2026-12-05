import { readThroughEngine } from '@/api/engineGroupRead'

export type ChecklistItemSignalDto = {
  item_id: string
  /** The item's name from the checklist catalog. */
  label?: string
  signal: string
  detail?: string
  env?: string
}

export type ChecklistDispatchActionDto = {
  item_id: string
  gate: string
  fix_scope?: string
  job_id?: string
  queue_id?: string
  detail?: string
  skipped_d10?: boolean
  at?: string
}

export type ChecklistSignalsResponse = {
  updated_at?: string
  last_run_id?: string
  source?: string
  signals: ChecklistItemSignalDto[]
  last_dispatch?: ChecklistDispatchActionDto[]
  quiet_success_streak?: number
  last_fail_at?: string
  last_all_ok_at?: string
  new_failures?: string[]
}


export function fetchChecklistSignals(): Promise<ChecklistSignalsResponse> {
  return readThroughEngine('agents', 'checklist', {})
}
