import type { Reg } from './toolRegistry.js'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { MESSAGE_DATA_NOTE } from './runtimeTools.js'
import { DELIVER_PART_MAX, ENVELOPE_TYPES, LEDGER_SUMMARY_MAX, SUMMARY_MAX } from './messageEnvelope.js'
import { ack, readMessage, reportStatus, send, waitDetailed } from './messageTools.js'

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
    `Agent runtime: send a message to another actor — owner, seat:<name> (seat:chief_of_staff is the chief of staff), thread:<session>, or roster:<seat id or name> (the thread that sits that seat now, per the roster seats.yaml; the answer names it as resolved_to). Prefer a typed message: type (ask = you expect a letter back: one with no letter back in 4 hours rings the coordinator, so a decision or an instruction goes as note or deliver; decide = a question for a ruling, deliver = handing work over, status, note) with a one-line summary (≤${SUMMARY_MAX} chars) the receiver sees first — the summary is public: its first ${LEDGER_SUMMARY_MAX} chars go on the event ledger (message_posted) that Ops shows, while the body stays the receiver's — body as the optional full text, refs for artifact ids (sha256:…) or links instead of long text; kind is then left out. A deliver carries its six parts in deliver (done, evidence, where = how to see it on Ops, unverified, cost, after); it is sent without them, and the answer lists the missing ones. Untyped: kind (ask, answer, help, handover or note) and body. At most 8 KiB in all. Recorded as this thread. The answer's recipient counts the receiver's other unread letters and when it last read one; its note says when nobody may be reading that mailbox. ${MESSAGE_DATA_NOTE}`,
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
      matter: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/).optional()
        .describe('Whose domain the matter is: a domain id from config/domain-ownership.json (plan, coordination, audit…) or unknown; it goes on the ledger so Audit can count asks about your own domain and hand-overs of the receiver\'s own'),
    },
    async (input) => compact(await send(input)),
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
  )

  reg(
    'read_message',
    `Agent runtime: one of this thread's unread messages whole (m_…), when wait_for_messages left its body out. ${MESSAGE_DATA_NOTE}`,
    { message_id: z.string() },
    async (input) => compact(await readMessage(input)),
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
  )

  reg(
    'ack_messages',
    'Agent runtime: acknowledge this thread\'s own messages (1 to 100 ids, m_…); acknowledging one twice changes nothing. Its body cannot be read afterwards. Or, in place of ids, older_than_days (1 to 90): archive this thread\'s unread letters older than that, up to 500 a call, oldest first; they are kept as read, not deleted.',
    { message_ids: z.array(z.string()).min(1).max(100).optional(), older_than_days: z.number().int().min(1).max(90).optional() },
    async (input) => compact(await ack(input)),
  )
}
