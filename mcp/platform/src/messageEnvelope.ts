/**
 * Message envelope and summaries (LANE-agent-tool-comm, design v1 §4).
 *
 * Why: a message that lands in a model's context is paid for on every turn
 * after it, until the context is compacted. Most messages between seats are
 * status and notices that the receiver only needs to know exist; the body is
 * needed only for the ones it acts on. So a sender may say what a message is
 * (type) and give a one-line summary and references, and a receiver may read
 * the summaries first and fetch a body only when it needs it.
 *
 * The envelope is JSON in the message body: the platform stores the body as
 * text and keeps the five kinds it has (no migration). A body that is not an
 * envelope is still a message; its summary is its first line.
 */

/** What a message is; 'fact' is the platform's own and is not sent from a tool. */
export const ENVELOPE_TYPES = ['ask', 'decide', 'deliver', 'status', 'note', 'task'] as const
export type EnvelopeType = (typeof ENVELOPE_TYPES)[number] | 'fact'

/** The platform kind each type is stored as. */
export const KIND_OF: Record<EnvelopeType, 'ask' | 'handover' | 'note'> = {
  ask: 'ask',
  decide: 'ask',
  deliver: 'handover',
  // A task waits on its own need_by, not on the four hours an ask has (coord/tasks.go).
  task: 'handover',
  status: 'note',
  note: 'note',
  fact: 'note',
}

export const SUMMARY_MAX = 200
/** How much of the summary the platform puts on message_posted (coord.MaxLetterSummary). */
export const LEDGER_SUMMARY_MAX = 140
export const BODY_MAX = 8192

/**
 * The six parts of a hand-over (LAW-7 three): what got done, the evidence, where
 * on Ops to see it, what was not verified, what it cost, and what comes after.
 * Each is a field so the receiver and Audit read them without parsing headings.
 */
export const DELIVER_PARTS = ['done', 'evidence', 'where', 'unverified', 'cost', 'after'] as const
export type DeliverPart = (typeof DELIVER_PARTS)[number]
export type DeliverParts = Partial<Record<DeliverPart, string>>
export const DELIVER_PART_MAX = 1500

/**
 * A task's work order (LANE-COMMTASK): what to do, in which repo, and how its
 * result is judged; the rest is optional. Its state (queued, claimed,
 * delivered, accepted, returned, cancelled, withdrawn, expired) is read by the platform
 * from the letters about it: list_tasks.
 */
export interface TaskSpec {
  task: string
  repo: string
  acceptance: string
  grade?: string
  need_by?: string
  priority?: TaskPriority
  needs?: string[]
  context?: string[]
  /** Path prefixes in repo the work may change (TASK_SCOPE_MAX at most); left out: not stated. */
  scope?: string[]
  budget?: string
  executor?: string
}
export const TASK_PRIORITIES = ['urgent', 'normal', 'whenever'] as const
/** How many path prefixes a task's scope holds at most. */
export const TASK_SCOPE_MAX = 20
export type TaskPriority = (typeof TASK_PRIORITIES)[number]
/**
 * A sender's word on its task: cancelled before it is read; withdrawn before a delivery (a task read
 * but not to be delivered); accepted or returned after its delivery.
 */
export const TASK_VERDICTS = ['accepted', 'returned', 'cancelled', 'withdrawn'] as const
export type TaskVerdict = (typeof TASK_VERDICTS)[number]
export const TASK_FIELD_MAX = 2000

/** Why a work order cannot be sent, or undefined when it can. */
export function taskSpecError(t: TaskSpec): string | undefined {
  for (const k of ['task', 'repo', 'acceptance'] as const) {
    if (!t[k]?.trim()) return `task.${k} is required`
  }
  for (const [k, v] of Object.entries(t)) {
    if (typeof v === 'string' && v.length > TASK_FIELD_MAX) return `task.${k} is at most ${TASK_FIELD_MAX} characters: put the long part in an artifact and name it in task.context`
  }
  if (t.need_by && !(/^\d{4}-\d{2}-\d{2}T/.test(t.need_by) && !Number.isNaN(Date.parse(t.need_by)))) return 'task.need_by is an RFC 3339 time'
  if (t.priority && !TASK_PRIORITIES.includes(t.priority)) return `task.priority is one of ${TASK_PRIORITIES.join(', ')}`
  if (t.scope) {
    if (t.scope.length > TASK_SCOPE_MAX) return `task.scope holds at most ${TASK_SCOPE_MAX} path prefixes`
    for (const s of t.scope) {
      // A prefix inside task.repo, as git names paths: what a commit of the
      // work may change is read against it (the out-of-domain readings).
      if (!/^[A-Za-z0-9._-][A-Za-z0-9._/-]{0,199}$/.test(s) || s.split('/').includes('..')) return `task.scope entries are path prefixes inside the repository (e.g. api/internal/bus/), not ${JSON.stringify(s)}`
    }
  }
  return undefined
}

export interface Envelope {
  v: 1
  type: EnvelopeType
  summary: string
  refs?: string[]
  about?: string[]
  reply_to?: string
  /** The team:<seat> or up address the platform fanned this letter out from; set by the platform, not the sender. */
  via?: string
  text?: string
  deliver?: DeliverParts
  task?: TaskSpec
  task_id?: string
  verdict?: TaskVerdict
  priority?: TaskPriority
  /** The thread doing a task its receiver names (with task_id): a Codex run the desk started. */
  executor?: string
}

export interface EnvelopeInput {
  type: (typeof ENVELOPE_TYPES)[number]
  summary: string
  text?: string
  refs?: string[]
  about?: string[]
  reply_to?: string
  deliver?: DeliverParts
  task?: TaskSpec
  task_id?: string
  verdict?: TaskVerdict
  priority?: TaskPriority
  /** The thread doing a task its receiver names (with task_id): a Codex run the desk started. */
  executor?: string
}

/** The parts of a deliver envelope that are missing or blank, in DELIVER_PARTS order. */
export function missingDeliverParts(parts: DeliverParts | undefined): DeliverPart[] {
  return DELIVER_PARTS.filter((k) => !parts?.[k]?.trim())
}

/** The kind and body to send for an envelope, or why it cannot be sent. */
export function buildEnvelope(input: EnvelopeInput): { kind: string; body: string } | { error: string } {
  const summary = input.summary.trim()
  if (summary === '' || summary.length > SUMMARY_MAX || /[\r\n]/.test(summary)) {
    return { error: `summary is one line of 1 to ${SUMMARY_MAX} characters` }
  }
  const env: Envelope = { v: 1, type: input.type, summary }
  if (input.refs?.length) env.refs = input.refs
  if (input.about?.length) env.about = input.about
  if (input.reply_to) env.reply_to = input.reply_to
  if (input.text) env.text = input.text
  if (input.task) {
    if (input.type !== 'task') return { error: 'task goes with type task' }
    const bad = taskSpecError(input.task)
    if (bad) return { error: bad }
    env.task = input.task
  } else if (input.type === 'task') {
    return { error: 'a task carries its work order in task (task, repo, acceptance; need_by, priority, needs, context, scope, budget optional)' }
  }
  if (input.task_id) {
    if (input.type === 'task') return { error: 'task_id names the task a later letter is about; a task is its own id' }
    if (!/^m_[0-9A-HJKMNP-TV-Z]{26}$/.test(input.task_id)) return { error: 'task_id is the task letter\'s message id (m_…)' }
    env.task_id = input.task_id
  }
  if (input.verdict || input.priority) {
    if (!input.task_id) return { error: 'verdict and priority go with task_id: the task they are about' }
    if (input.verdict && !TASK_VERDICTS.includes(input.verdict)) return { error: `verdict is one of ${TASK_VERDICTS.join(', ')}` }
    if (input.priority && !TASK_PRIORITIES.includes(input.priority)) return { error: `priority is one of ${TASK_PRIORITIES.join(', ')}` }
    if (input.verdict) env.verdict = input.verdict
    if (input.priority) env.priority = input.priority
  }
  if (input.executor) {
    if (!input.task_id) return { error: 'executor goes with task_id: the task whose work that thread is doing' }
    if (!/^thread:[A-Za-z0-9_.-]{1,120}$/.test(input.executor)) return { error: 'executor is a thread:<session> address' }
    env.executor = input.executor
  }
  if (input.deliver) {
    if (input.type !== 'deliver') return { error: 'deliver parts go with type deliver' }
    const parts: DeliverParts = {}
    for (const k of DELIVER_PARTS) {
      const v = input.deliver[k]?.trim()
      if (!v) continue
      if (v.length > DELIVER_PART_MAX) return { error: `deliver.${k} is at most ${DELIVER_PART_MAX} characters: put the long part in an artifact and pass its id in refs` }
      parts[k] = v
    }
    if (Object.keys(parts).length) env.deliver = parts
  }
  const body = JSON.stringify(env)
  if (Buffer.byteLength(body) > BODY_MAX) {
    return { error: `the message is ${Buffer.byteLength(body)} bytes; at most ${BODY_MAX}: put the long part in an artifact (put_artifact) and pass its id in refs` }
  }
  return { kind: KIND_OF[input.type], body }
}

/** The envelope a body carries, or undefined for a plain body. */
export function parseEnvelope(body: string): Envelope | undefined {
  if (!body.startsWith('{')) return undefined
  try {
    const o = JSON.parse(body) as Partial<Envelope>
    if (o && o.v === 1 && typeof o.type === 'string' && typeof o.summary === 'string') return o as Envelope
  } catch {
    // a body that only looks like JSON is a plain body
  }
  return undefined
}

export interface InboxMessage {
  message_id: string
  from?: string
  to?: string
  kind?: string
  body?: string
  created_at?: string
  [k: string]: unknown
}

export type Detail = 'auto' | 'summary' | 'full'

/**
 * Whether a message is shown whole under detail 'auto': what the receiver is
 * asked to act on (an ask, an answer, a request for help, a handover) is;
 * a notice (kind note, or an envelope of type status, note or fact) is
 * summarized.
 */
export function wholeUnderAuto(m: InboxMessage): boolean {
  const env = parseEnvelope(m.body ?? '')
  if (env) return env.type === 'ask' || env.type === 'decide' || env.type === 'deliver' || env.type === 'task'
  return m.kind !== 'note'
}

function firstLine(s: string): string {
  const line = s.split('\n', 1)[0].trim()
  return line.length > SUMMARY_MAX ? `${line.slice(0, SUMMARY_MAX - 1)}…` : line
}

/** A message as the receiver sees it under detail. */
export function present(m: InboxMessage, detail: Detail): Record<string, unknown> {
  const body = m.body ?? ''
  const env = parseEnvelope(body)
  const whole = detail === 'full' || (detail === 'auto' && wholeUnderAuto(m))
  const { body: _drop, ...meta } = m
  const head: Record<string, unknown> = { ...meta, bytes: Buffer.byteLength(body) }
  if (env) {
    head.type = env.type
    head.summary = env.summary
    if (env.refs) head.refs = env.refs
    if (env.about) head.about = env.about
    if (env.reply_to) head.reply_to = env.reply_to
    if (env.via) head.via = env.via
    // A task's links are short and read at every detail; its work order is read whole, like a delivery.
    if (env.task_id) head.task_id = env.task_id
    if (env.verdict) head.verdict = env.verdict
    if (env.priority) head.priority = env.priority
    if (env.executor) head.executor = env.executor
    if (whole) head.text = env.text ?? ''
    if (whole && env.deliver) head.deliver = env.deliver
    if (whole && env.task) head.task = env.task
  } else {
    head.summary = firstLine(body)
    if (whole) head.body = body
  }
  if (!whole) head.body_omitted = true
  return head
}
