import type { Reg } from './toolRegistry.js'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { MESSAGE_DATA_NOTE } from './runtimeTools.js'
import { DELIVER_PART_MAX, ENVELOPE_TYPES, LEDGER_SUMMARY_MAX, SUMMARY_MAX, TASK_FIELD_MAX, TASK_PRIORITIES, TASK_VERDICTS } from './messageEnvelope.js'
import { ack, getEvents, getTeamIdle, listTasks, readMessage, reportStatus, send, waitDetailed } from './messageTools.js'

/** Compact JSON: these results land in a model's context, where indentation is paid for. */
function compact(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] }
}

/**
 * The inbox (W-31 2.3; envelope and summaries: LANE-agent-tool-comm). reg is
 * the server's tool registration, already scoped to the bridge's focus.
 */
export function registerMessageTools(reg: Reg): void {
  reg(
    'send_message',
    `Agent runtime: send a message to another actor — owner, thread:<session>, or roster:<seat id or name> (the thread that sits that seat now, per the roster seats.yaml; the answer names it as resolved_to; the chief of staff is roster:chief-of-staff). seat:<name> is a seat actor's own mailbox, read only by a client holding that seat's token: no session reads seat:chief_of_staff, so mail the chief of staff by roster. Prefer a typed message: type (ask = you expect a letter back: one with no letter back in 4 hours rings the coordinator, so a decision or an instruction goes as note or deliver; decide = a question for a ruling, deliver = handing work over, task = work you hand another line or a desk to do, status, note) with a one-line summary (≤${SUMMARY_MAX} chars) the receiver sees first — the summary is public: its first ${LEDGER_SUMMARY_MAX} chars go on the event ledger (message_posted) that Ops shows, while the body stays the receiver's — body as the optional full text, refs for artifact ids (sha256:…) or links instead of long text; kind is then left out. A deliver carries its six parts in deliver (done, evidence, where = how to see it on Ops, unverified, cost, after); it is sent without them, and the answer lists the missing ones. A task carries its work order in task (task, repo, acceptance required: acceptance says how the result is judged; need_by, priority urgent/normal/whenever, needs, context, scope (path prefixes inside repo the work may change), budget, grade, executor optional); it is not rung as an unanswered ask, it is overdue past its own need_by and expires there if still unread. Its receiver delivers with type deliver and task_id; its sender (or any thread of the sender's line in the roster: a seat of it, or a temporary visit that works for it) then sends task_id with verdict accepted or returned, or, before it is read, verdict cancelled or a new priority, or, read but not delivered, verdict withdrawn to close it. A receiver waiting on something (an event, another line) sends type status with task_id saying what: the task then reads waiting, not stalled, for 24 hours from that status. list_tasks reads the states. Untyped: kind (ask, answer, help, handover or note) and body. At most 8 KiB in all. Recorded as this thread. The answer's recipient counts the receiver's other unread letters and when it last read one; its note says when nobody may be reading that mailbox. ${MESSAGE_DATA_NOTE}`,
    {
      to: z.string(),
      type: z.enum(ENVELOPE_TYPES).optional(),
      summary: z.string().max(SUMMARY_MAX).optional(),
      kind: z.enum(['ask', 'answer', 'help', 'handover', 'note']).optional(),
      body: z.string().min(1).max(8192).optional(),
      refs: z.array(z.string().max(512)).max(20).optional(),
      about: z.array(z.string().max(200)).max(20).optional(),
      reply_to: z.string().optional(),
      deliver: z.object({
        done: z.string().max(DELIVER_PART_MAX).optional().describe('What got done'),
        evidence: z.string().max(DELIVER_PART_MAX).optional().describe('Commits, runs, readings that show it'),
        where: z.string().max(DELIVER_PART_MAX).optional().describe('How to see it on Ops'),
        unverified: z.string().max(DELIVER_PART_MAX).optional().describe('What was not verified'),
        cost: z.string().max(DELIVER_PART_MAX).optional().describe('What it cost: time, runs, Owner interruptions'),
        after: z.string().max(DELIVER_PART_MAX).optional().describe('What comes after, and the doer\'s own feedback'),
      }).optional(),
      task: z.object({
        task: z.string().min(1).max(TASK_FIELD_MAX).describe('What to do'),
        repo: z.string().min(1).max(200).describe('The repository it is done in'),
        acceptance: z.string().min(1).max(TASK_FIELD_MAX).describe('How the result is judged: a command, a test name, a behaviour'),
        grade: z.string().max(40).optional().describe('The size, as the work desk names it (片, 件, 段)'),
        need_by: z.string().datetime({ offset: true }).optional().describe('The latest it is wanted (RFC 3339); left out: not urgent'),
        priority: z.enum(TASK_PRIORITIES).optional().describe('Queue order only; normal when left out'),
        needs: z.array(z.string().max(60)).max(10).optional().describe('Hard needs: mcp_write, multi_repo, network, long_running'),
        context: z.array(z.string().max(512)).max(20).optional().describe('Files, commits, artifacts to read'),
        scope: z.array(z.string().min(1).max(200)).max(20).optional().describe('Path prefixes inside repo the work may change (e.g. api/internal/bus/); list_tasks reads them back'),
        budget: z.string().max(200).optional().describe('The most this order may cost'),
        executor: z.string().max(200).optional().describe('An executor wanted, with the reason'),
      }).optional().describe('A task\'s work order (type task only)'),
      task_id: z.string().optional().describe('The task this letter is about (m_…): a delivery, or its sender\'s verdict or new priority'),
      verdict: z.enum(TASK_VERDICTS).optional().describe('The sender\'s word on its task, with task_id'),
      priority: z.enum(TASK_PRIORITIES).optional().describe('A task\'s new priority, with task_id, while it is unread'),
      executor: z.string().max(200).optional().describe('With task_id, sent by the task\'s receiver: the thread:<session> doing its work (a Codex run a desk started); list_tasks reads it as the task\'s executor while the task is open'),
      matter: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/).optional()
        .describe('Whose domain the matter is: a domain id from config/domain-ownership.json (plan, coordination, audit…) or unknown; it goes on the ledger so Audit can count asks about your own domain and hand-overs of the receiver\'s own'),
    },
    async (input) => compact(await send(input)),
    { level: 'routine', method: 'POST', route: '/api/v1/agentrt/messages', phase: 'Agent' },
  )

  reg(
    'list_tasks',
    `Agent runtime: the task letters to or from an actor, each with its state read from the letters about it: queued (not read), claimed (read by its receiver), delivered (its receiver sent a letter with its task_id), accepted or returned (its sender's verdict, or one from a thread of the sender's line), cancelled (its sender's verdict before it was read), withdrawn (its sender's verdict before a delivery), expired (past need_by, unread); with position in the receiver's queue (priority, then age), need_by, overdue, waited_seconds, executor (the thread its receiver named doing the work, or the receiver), cost and unverified (its receiver\'s first deliver letter\'s cost and unverified parts, when it says). for: an actor or roster:<seat>, this thread when left out; state: open (default: queued and claimed), stalled (the open tasks for sent whose taker has shown no sign of life — heartbeat, letter read or sent, commit — for stall_after_minutes, and no status letter of its about the task in the last 24 hours) or all. Each open task carries status_at (its receiver\'s newest status letter about it) and stall {working, stalled, waiting (a quiet taker within 24 hours of its status), taker_last_sign, quiet_minutes} when the signs were read (signs_read). ${MESSAGE_DATA_NOTE}`,
    { for: z.string().optional(), state: z.enum(['open', 'stalled', 'all']).optional() },
    async (input) => compact(await listTasks(input)),
    { level: 'read', method: 'GET', route: '/api/v1/agentrt/tasks', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_team_idle',
    'Agent runtime: the side sessions an opener started in the last day, each with its last heartbeat, its open tasks, whether it is idle and why (reason: unread_task, quiet_on_task, working, waiting_owner or waiting_line on its own open ask, naming waits_on, waiting_ci while a CI run or landing of one of its commits is going, waiting_window while it holds the release window, or queue_empty; a side waiting is not idle), and the open ledger items of the opener\'s lines (read-only; GET /api/v1/agentrt/team-idle). A team whose sides are all idle while its opener\'s lines have open items reads alert: the case the team watch writes seat.team.idle for, a letter to the opener at most once an hour. unheard lists the threads (this one\'s own and its sides\') whose oldest unread letter has waited 30 minutes, listed busy when the thread showed a sign of life in the last 30 minutes (a long foreground wait: listed, not said); one with no sign that recent has its doorbell down, and the watch writes seat.mail.unheard to the opener (or the coordinator) to reach the session another way. for: a thread or roster:<seat>, this thread when left out; all: every opener\'s team.',
    { for: z.string().optional(), all: z.boolean().optional() },
    async (input) => compact(await getTeamIdle(input)),
    { level: 'read', method: 'GET', route: '/api/v1/agentrt/team-idle', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'get_events',
    'Agent runtime: the event ledger across streams, newest first (read-only; GET /api/v1/agentrt/events). types: event types of the closed vocabulary, e.g. policy_alert (a text that claims the Owner\'s approval: its rule, source, the list\'s phrase it holds, and message_id, the letter it was found in, for the alert ApprovalClaimInText), seat.mail.unheard, seat.team.idle; limit 1 to 500 (default 100); before_event_id reads further back; after (a cursor a read gave as next) reads what came since. Each event has event_id, event_stream_id, event_type, actor_id, at, cause_event_id and body_json. Bodies name letters by id, never their text.',
    {
      types: z.array(z.string()).max(20).optional(),
      limit: z.number().int().min(1).max(500).optional(),
      before_event_id: z.number().int().min(1).optional(),
      after: z.string().optional(),
    },
    async (input) => compact(await getEvents(input)),
    { level: 'read', method: 'GET', route: '/api/v1/agentrt/events', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'wait_for_messages',
    `Agent runtime: this thread's unread messages, oldest first; waits up to timeout_seconds (default 120, max 600; 0 reads once) for one. detail: auto (default: what you are asked to act on — ask, answer, help, handover, or a typed ask/decide/deliver — comes whole; notices come as their summary with body_omitted), summary, or full. Read a left-out body with read_message before you acknowledge it with ack_messages. ${MESSAGE_DATA_NOTE}`,
    {
      timeout_seconds: z.number().int().min(0).max(600).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      detail: z.enum(['auto', 'summary', 'full']).optional(),
    },
    async (input) => compact(await waitDetailed(input)),
    { level: 'read', method: 'GET', route: '/api/v1/agentrt/messages', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'read_message',
    `Agent runtime: one of this thread's unread messages whole (m_…), when wait_for_messages left its body out. ${MESSAGE_DATA_NOTE}`,
    { message_id: z.string() },
    async (input) => compact(await readMessage(input)),
    { level: 'read', method: 'GET', route: '/api/v1/agentrt/messages', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'report_status',
    'Agent runtime: record where your line stands, shown on Ops for the Owner instead of him asking (one call; sent as a "status" message from this thread to the status board with the message route; the latest one counts). goal: what this line is for; doing: what you are doing now; percent: 0 to 100 done; percent_basis: how the percent is counted (e.g. "3 of 5 steps landed"); waiting_on: what or whom you wait for, left out when nothing; wait: the same wait in four parts (LAW-6 八): what (an address such as roster:<seat> or owner, or a few words), since (RFC 3339), max_minutes (1 to 10080), escalate_to (owner, thread:, roster: or seat: address woken when it runs over); a wait without them counts as one with its parts missing; next: your next step. Each text at most 600 bytes. Write it when what you do, wait on or do next changes, not on a timer. The platform adds what it counts itself: your commits and how far each got, your cards waiting for the Owner, how long since your session moved.',
    {
      goal: z.string().min(1).max(600),
      doing: z.string().min(1).max(600),
      percent: z.number().int().min(0).max(100),
      percent_basis: z.string().min(1).max(600),
      waiting_on: z.string().max(600).optional(),
      wait: z.object({
        what: z.string().min(1).max(600),
        since: z.string().datetime({ offset: true }),
        max_minutes: z.number().int().min(1).max(10080),
        escalate_to: z.string().regex(/^(owner|(thread|roster|seat):[A-Za-z0-9_.:-]{1,120})$/),
      }).optional(),
      next: z.string().min(1).max(600),
      charter: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).optional().describe('Your seat: the file name of your charter in agent-config/charters, without .md'),
    },
    async (input) => compact(await reportStatus(input)),
    { level: 'routine', method: 'POST', route: '/api/v1/agentrt/messages', phase: 'Agent' },
  )

  reg(
    'ack_messages',
    'Agent runtime: acknowledge this thread\'s own messages (1 to 100 ids, m_…); acknowledging one twice changes nothing. Its body cannot be read afterwards. Or, in place of ids, older_than_days (1 to 90): archive this thread\'s unread letters older than that, up to 500 a call, oldest first; they are kept as read, not deleted.',
    { message_ids: z.array(z.string()).min(1).max(100).optional(), older_than_days: z.number().int().min(1).max(90).optional() },
    async (input) => compact(await ack(input)),
    { level: 'routine', method: 'POST', route: '/api/v1/agentrt/messages/ack', phase: 'Agent' },
  )
}
