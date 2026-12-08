import type { ApprovalReadings } from './readings'

/*
 * Whether an answer of GET /api/v1/readings/approvals is whole: every field the rows read is there. No imports at
 * runtime, so the Console's read (api/readings) and the brief's block (pages/brief/approvalsBlocks, which get_brief
 * loads through tsx) check it the same way.
 */

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const NUMBER_LISTS = ['requests', 'pending', 'rejected', 'expired', 'approved', 'executed', 'failed', 'unknown', 'waiting', 'drills'] as const

export function isApprovalReadings(value: unknown): value is ApprovalReadings {
  return record(value) && typeof value.as_of === 'string' && typeof value.zone === 'string' && typeof value.retained === 'number'
    && Array.isArray(value.days)
    && value.days.every(d => record(d) && typeof d.day === 'string' && Array.isArray(d.groups)
      && d.groups.every(g => record(g) && typeof g.requester === 'string' && Array.isArray(g.work_ids) && NUMBER_LISTS.every(key => Array.isArray(g[key]))))
}
