import { z } from 'zod'
import { getRequest, listRequests, requestAction, waitForRequest } from './approvalTools.js'
import { classifyAction, jsonResult, platformPost } from './platformClient.js'
import { REQUESTS_DEFAULT_LIMIT, REQUESTS_MAX_LIMIT } from './readFilters.js'
import type { Reg } from './toolRegistry.js'

/** Approval requests: request_action, withdraw, get, classify, list and wait. Registered by index.ts on the full server and the focus slices. */
export function registerApprovalTools(reg: Reg): void {
  reg(
    'request_action',
    'First check your seat card: what your line\'s permissions cover you decide and do yourself, and do not ask or file here (LAW-5 三). Create an approval request and return its id and number (#n). Does not run the action. The answer carries to_owner: a non-empty note means this card goes to the Owner\'s phone although it is neither a law ticket nor one of the six classes (LAW-6 二); do what the note says. When the Owner decides, the decision comes to this thread\'s platform inbox and is on the card (status, decided_by): read it with get_request or wait_for_request; do not ask the Owner whether he approved.',
    {
      action: z.string().describe('Action id from the approvals catalog'),
      params: z.record(z.string(), z.unknown()).optional().describe('Parameters signed into the approval'),
      reason: z.string().describe('Why this action is requested'),
      rollback: z.string().describe('How to undo it if the approval is executed'),
      work_id: z.string().optional().describe('Work item this request belongs to: W-n, TD-n or LANE-name'),
      requester_thread: z.string().optional().describe('One line naming the requesting thread'),
      drill: z.boolean().optional().describe('A drill: shown on the pages and in the notice as one, never approved, nothing runs'),
      owner_class: z.enum(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HW', 'NR']).optional().describe('Only when this request is one of the six classes that stay the Owner\'s: H1 trading and money, H2 credentials and secrets, H3 deleting or changing data, H4 Trade PROD release, H5 signed rules and the trust root, H6 auto mode rules; HW, a hardware, network or architecture change (LAW-6 二 3); or NR, an action with no way back that fits no other kind and for which a way back could not be added first (LAW-6 二). Leave it out otherwise: the readings count such a card as daily, a card that should not have reached the Owner'),
    },
    async ({ action, params, reason, rollback, work_id, requester_thread, drill, owner_class }) =>
      jsonResult(await requestAction({ action, params, reason, rollback, work_id, requester_thread, drill, owner_class })),
    { level: 'routine', method: 'POST', route: '/api/v1/approvals', role: 'operator', phase: 'Agent' },
  )

  reg(
    'withdraw_request',
    'Withdraw an approval card THIS thread built, before an executor has claimed it (a card built wrong or made moot; the Owner should not be asked to reject it). reason is required. The card ends rejected with a reason that starts "withdrawn by requester". It only narrows: it cannot approve or run anything, another thread\'s card is refused, and a card already running or run is refused. Returns {id, status, withdrawn}.',
    {
      id: z.string().describe('Approval id (appr_…) or number (57 or #57)'),
      reason: z.string().min(1).max(500).describe('Why the card is taken back, one line'),
    },
    async ({ id, reason }) => jsonResult(await platformPost(`/api/v1/approvals/${encodeURIComponent(id)}/withdraw`, { reason })),
    { level: 'routine', method: 'POST', route: '/api/v1/approvals/{id}/withdraw', role: 'operator', phase: 'Agent' },
  )

  reg(
    'get_request',
    'Read one approval request by id (appr_…) or number (57 or #57)',
    { id: z.string() },
    async ({ id }) => jsonResult(await getRequest(id)),
    { level: 'read', method: 'GET', route: '/api/v1/approvals/{id}', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'classify_action',
    'The level a catalogued action would get with these exact params, without creating or running anything: {action, tier, base_tier}. tier B runs at once when called; C and D become a card the Owner decides. base_tier is the catalog\'s level (GET /api/v1/actions); tier differs from it where the level depends on the params (e.g. poweroff_compute_node is B only for the on-demand compute node).',
    {
      action: z.string().describe('Action id, as GET /api/v1/actions lists it, e.g. poweroff_compute_node'),
      params: z.record(z.string(), z.unknown()).optional().describe('The params you would call it with, e.g. {"name": "gpu-server"}'),
    },
    async ({ action, params }) => jsonResult(await classifyAction(action, params ?? {})),
    { level: 'read', method: 'POST', route: '/api/v1/actions/{id}/classify', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'list_requests',
    `List approval requests: {approvals: [...]}, newest created first. status is pending (default), open (pending, approved, running, unknown) or all, and is applied by the server. action and limit are filtered by this tool: with either, only requests of that action are kept, at most limit of them (default ${REQUESTS_DEFAULT_LIMIT}, max ${REQUESTS_MAX_LIMIT}), and the answer also carries matched (requests that passed) and returned. With neither, the whole list is returned.`,
    {
      status: z.enum(['pending', 'open', 'all']).optional(),
      action: z.string().optional().describe('Exact action id, e.g. start_pipeline_run'),
      limit: z.number().int().min(1).max(REQUESTS_MAX_LIMIT).optional().describe(`Newest first; default ${REQUESTS_DEFAULT_LIMIT} when action is given, max ${REQUESTS_MAX_LIMIT}`),
    },
    async ({ status, action, limit }) => jsonResult(await listRequests(status ?? 'pending', { action, limit })),
    { level: 'read', method: 'GET', route: '/api/v1/approvals', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'wait_for_request',
    'Poll an approval until executed, failed, rejected, expired, unknown, or the timeout. approved and running keep waiting.',
    {
      id: z.string().describe('Approval id (appr_…) or number (57 or #57)'),
      timeout_seconds: z.number().int().min(1).max(600).optional().describe('Default 120, max 600'),
    },
    async ({ id, timeout_seconds }) => jsonResult(await waitForRequest(id, timeout_seconds ?? 120)),
    { level: 'read', method: 'GET', route: '/api/v1/approvals/{id}', role: 'viewer', phase: 'Agent' },
  )
}
