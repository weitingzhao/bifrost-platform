import { z } from 'zod'
import { jsonResult, platformGet } from './platformClient.js'
import { AUDIT_MAX_LIMIT, filterAudit } from './readFilters.js'
import { isRFC3339 } from './runtimeTools.js'
import { FIND_CAPABILITY_DESCRIPTION, findCapability, isMiss, reportMiss } from './findCapability.js'
import type { Reg } from './toolRegistry.js'

/** Finding tools, connectivity and payload checks, environments, auth and the audit log. Registered by index.ts on the full server. */
export function registerCoreTools(reg: Reg): void {
  reg('find_capability', FIND_CAPABILITY_DESCRIPTION, { query: z.string() }, async ({ query }) => {
    const answer = findCapability(query)
    if (isMiss(answer)) await reportMiss(answer.query)
    return jsonResult(answer)
  },
    { level: 'read', method: 'POST', route: '/api/v1/agentrt/capability-misses', role: 'viewer', phase: 'P0' },
  )

  reg('get_connectivity_matrix', 'Environment connectivity matrix', {}, async () =>
    jsonResult(await platformGet('/api/v1/matrix')),
    { level: 'read', method: 'GET', route: '/api/v1/matrix', role: 'viewer', phase: 'P0' },
  )

  reg(
    'verify_payload',
    'Matrix vs cluster datastore classification (NOMINAL/PROBE_DRIFT/DATA_LAYER/HTTP_FAIL per env)',
    {},
    async () => jsonResult(await platformGet('/api/v1/mission/verify-payload')),
    { level: 'read', method: 'GET', route: '/api/v1/mission/verify-payload', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'verify_mission_snapshot',
    'Fresh matrix reprobe + verify_payload + post_fix_verification (required before closing remediation jobs)',
    {},
    async () => jsonResult(await platformGet('/api/v1/mission/verify-snapshot')),
    { level: 'read', method: 'GET', route: '/api/v1/mission/verify-snapshot', role: 'viewer', phase: 'Agent' },
  )

  reg('list_environments', 'Registered environments', {}, async () =>
    jsonResult(await platformGet('/api/v1/environments')),
    { level: 'read', method: 'GET', route: '/api/v1/environments', role: 'viewer', phase: 'P0' },
  )

  reg('get_ops_context', 'Spine context (milestones, tracks)', {}, async () =>
    jsonResult(await platformGet('/api/v1/context')),
    { level: 'read', method: 'GET', route: '/api/v1/context', role: 'viewer', phase: 'P0' },
  )

  reg('get_auth_capabilities', 'Bearer token role and capabilities', {}, async () =>
    jsonResult(await platformGet('/api/v1/auth/capabilities')),
    { level: 'read', method: 'GET', route: '/api/v1/auth/capabilities', role: 'viewer', phase: 'P1' },
  )

  reg(
    'get_audit_log',
    `Actuation audit records, newest first: {records: [{id, at, actor, role, action, target, status, detail}]}. The platform keeps the newest ${AUDIT_MAX_LIMIT}. With no argument every kept record is returned. The filters are applied by this tool, not by the server (records must pass all that are given), and the answer then also carries matched (records that passed) and returned.`,
    {
      action_prefix: z.string().optional().describe('Only actions starting with this, e.g. release_policy.'),
      since: z.string().refine(isRFC3339, 'an RFC 3339 date and time, as 2026-11-12T09:00:00-06:00').optional().describe('Only records at or after this time (RFC 3339)'),
      since_minutes: z.number().int().min(1).max(43200).optional().describe('Only records of the last n minutes. With since too, the later of the two bounds holds'),
      target_contains: z.string().optional().describe('Only records whose target contains this text, ignoring case'),
      limit: z.number().int().min(1).max(AUDIT_MAX_LIMIT).optional().describe(`At most this many, newest first (max ${AUDIT_MAX_LIMIT}). Omitted: all that matched`),
    },
    async (filter) => jsonResult(filterAudit(await platformGet('/api/v1/audit'), filter, Date.now())),
    { level: 'read', method: 'GET', route: '/api/v1/audit', role: 'viewer', phase: 'P1' },
  )
}
