import { readThroughEngine } from '@/api/engineGroupRead'

/** in_turn: mid-turn and heard from; silent: mid-turn and quiet past its threshold; idle: turn ended; waiting_owner: waiting for the person; host_lost: the host's heartbeat is too old; superseded: quiet session replaced by a later sidebar turn. */
export type AgentThreadStatus = 'in_turn' | 'silent' | 'idle' | 'waiting_owner' | 'host_lost' | 'superseded'

/**
 * A heartbeat's event. session_start and precompact (R5:5.5-12 §4.1) are read
 * from P-c1 and sent from P-c2: a session that began, and one about to compact.
 */
export type AgentThreadEvent = 'turn_start' | 'before_tool' | 'after_tool' | 'turn_end' | 'waiting_owner' | 'session_start' | 'precompact'

/**
 * Whether a session's work is in the runtime (R5:5.5-12 §3.1), the server's
 * judgement. linked names the latest work of the same (host, vendor, session,
 * epoch) and how many earlier epochs it had; unsupported is a Codex hook
 * thread; unknown a record from before the host was written, or a runtime
 * that could not be read.
 */
export type AgentThreadBindingState = 'linked' | 'unlinked' | 'refused' | 'unsupported' | 'unknown'
export type AgentThreadBinding = {
  state: AgentThreadBindingState
  external_work_id?: string
  root?: string
  plan_node_id?: string
  work_state?: string
  history?: number
}

/** What the client said of its own binding (§3.1): a diagnosis, never a permission. */
export type AgentThreadClientBindReason =
  | 'no_context' | 'no_description' | 'node_rejected' | 'not_dev_tree' | 'register_failed' | 'token_missing' | 'identity_fallback' | 'no_vendor_session'
export type AgentThreadClientBind = {
  state: 'unlinked' | 'refused' | 'linked'
  reason?: AgentThreadClientBindReason
  at?: string
}

/** The server's diagnosis of a row (§3.1). */
export type AgentThreadServerNote = 'codex_binding_after_s1_0' | 'runtime_unreadable' | 'legacy_no_host'

/** One row of GET /api/v1/agent/threads (platform api/internal/agentthreads View). */
export type AgentThread = {
  thread: string
  vendor: string
  host: string
  work?: string
  title?: string
  event: AgentThreadEvent
  tool?: string
  tool_timeout_s?: number
  reason?: string
  at: string
  turn_started_at: string
  notified_at?: string
  status: AgentThreadStatus
  quiet_seconds: number
  in_turn_seconds: number
  threshold_seconds: number
  // R5:5.5-12 §3.3: read from P-c1, written from P-c2; every one may be
  // absent (a platform before P-c2, an old client), and a row without them
  // reads as it did.
  binding?: AgentThreadBinding
  client_bind?: AgentThreadClientBind
  server_note?: AgentThreadServerNote
  /** When the server first heard from this (host, vendor, session, epoch). */
  first_seen_at?: string
  /**
   * How many PreCompact beats the server counted, by sequence. S1-0 (design
   * §12 D3) found PreCompact fires when a compaction is refused too, so this
   * counts attempts; whether S1-4 counts completed ones instead (SessionStart
   * compact or PostCompact) or renames it compaction_attempts is S1-4's to
   * settle. Read it as a count of attempts until then.
   */
  compactions?: number
  /** The vendor's raw session id (§3.1), not the transport thread id. */
  session?: string
  epoch?: number
  host_id_source?: 'file' | 'env' | 'hostname'
  /** The kind of token that sent the beats, written by the server. */
  token_kind?: string
  /**
   * Used tokens as the session's client read them from its own records at
   * its last turn end (LANE-COMPUTE); 'unmeasured' when it sent none. Never
   * estimated.
   */
  usage?: AgentThreadUsage | Unmeasured
  /** The model the session last reported (GET /agent/threads model; absent when never reported). */
  model?: string
  /** The harness's version as the session last reported it (absent when never reported). */
  harness_version?: string
  /** The session's reasoning effort as it last reported it: low, medium, high, xhigh or max (absent when never reported). */
  effort?: string
  /** The billing account the seat roster names for the session. */
  account?: string
  /** The account's limit readings; Codex reports a used percent, Claude none. */
  limits?: AgentThreadLimits | Unmeasured
  /** What the session last said it left running in the background; null when it never said, an empty list for none. */
  background?: {
    tasks: { id: string; description: string; started_at?: string }[]
    /** Older tasks past the list's limit. */
    more?: number
    reported_at: string
  } | null
}

export type Unmeasured = 'unmeasured'
export type TokenCount = number | Unmeasured
export type AgentThreadUsageWindow = { input: TokenCount; cache_read: TokenCount; cache_write: TokenCount; output: TokenCount }
export type AgentThreadUsage = { at: string; w5h: AgentThreadUsageWindow | Unmeasured; w7d: AgentThreadUsageWindow | Unmeasured }
export type AgentThreadLimitWindow = { used_percent: number | Unmeasured; resets_at: string; limit: Unmeasured; remaining: Unmeasured }
export type AgentThreadLimits = { at: string; w5h: AgentThreadLimitWindow | Unmeasured; w7d: AgentThreadLimitWindow | Unmeasured }

/**
 * The fields R5:5.5-12 §3.3 adds to a row: read from P-c1, written from P-c2.
 * The compiler holds the list to AgentThread, so a field cannot leave the
 * type while the list (and the mixed-version test that reads it) names it.
 */
export const AGENT_THREAD_SESSION_FIELDS = [
  'binding', 'client_bind', 'server_note', 'first_seen_at', 'compactions', 'session', 'epoch', 'host_id_source', 'token_kind',
] as const satisfies readonly (keyof AgentThread)[]

export type AgentVendorReport = {
  vendor: string
  wired: boolean
  token: boolean
  monitored: boolean
}

export type AgentHostStatus = 'alive' | 'lost' | 'never_reported'

export type AgentHost = {
  host: string
  at: string
  age_seconds: number
  status: AgentHostStatus
  vendors: AgentVendorReport[]
}

export type AgentThreadsResponse = {
  generated_at: string
  silent_after_seconds: number
  tool_grace_seconds: number
  host_lost_after_seconds?: number
  threads: AgentThread[]
  hosts?: AgentHost[]
  /** Cumulative new-thread registrations refused because the live cap was full. */
  threads_refused?: number
  /** When the last capacity refusal happened. Empty when none has. */
  last_thread_refusal?: string
}

/** A capacity refusal counts toward Needs You only while it is younger than one hour. */
const CAPACITY_REFUSAL_WINDOW_MS = 60 * 60 * 1000

/** Present tense while the last refusal is still inside the hour. The count is the stored counter, not a thread row. */
export function capacityRefusalText(count: number, at: string): string {
  return `monitoring is full: ${count} threads refused, last at ${at}`
}

/** Past tense once that refusal is an hour old or older. The counter is not cleared. */
export function capacityRefusalHistoricalText(count: number, at: string): string {
  return `monitoring refused ${count} threads earlier, last at ${at}`
}

/**
 * Status keeps the cumulative refusal. Inside the hour the sentence is present
 * tense; after that it is history. Needs You uses only the present sentence,
 * and only while `capacityRefusalActive` is true.
 */
export function capacityRefusalStatusText(
  res: Pick<AgentThreadsResponse, 'threads_refused' | 'last_thread_refusal' | 'generated_at'> | null | undefined,
): string {
  if (!res) return ''
  const count = res.threads_refused ?? 0
  const at = res.last_thread_refusal ?? ''
  if (count < 1 || at === '') return ''
  if (capacityRefusalActive(res)) return capacityRefusalText(count, at)
  return capacityRefusalHistoricalText(count, at)
}

/**
 * True when the last refusal is strictly younger than one hour, measured on
 * the server clock (`generated_at`). An age of exactly one hour does not count.
 * The badge adds one for the condition, not one per refused thread.
 */
export function capacityRefusalActive(
  res: Pick<AgentThreadsResponse, 'threads_refused' | 'last_thread_refusal' | 'generated_at'> | null | undefined,
  nowMs?: number,
): boolean {
  if (!res || (res.threads_refused ?? 0) < 1 || !res.last_thread_refusal) return false
  const at = Date.parse(res.last_thread_refusal)
  if (!Number.isFinite(at)) return false
  const now = nowMs ?? (res.generated_at ? Date.parse(res.generated_at) : Date.now())
  if (!Number.isFinite(now)) return false
  return now - at < CAPACITY_REFUSAL_WINDOW_MS
}

export const AGENT_THREADS_REFRESH_MS = 30_000

/** Viewer-level read, with the same token fallback as the approvals list (phone app). */
export async function fetchAgentThreads(): Promise<AgentThreadsResponse> {
  const body = await readThroughEngine<AgentThreadsResponse>('agents', 'threads', {})
  return { ...body, threads: body.threads ?? [], hosts: body.hosts ?? [] }
}

/** Title, else vendor and a short id. */
export function agentThreadName(t: Pick<AgentThread, 'title' | 'vendor' | 'thread'>): string {
  const title = t.title?.trim() ?? ''
  if (title !== '') return title
  return `${t.vendor} ${t.thread.slice(0, 8)}`
}

/** `45s`, `12m`, `1h 05m`, `2d 3h`. */
/** A duration in seconds as "45s", "12m", "3h 05m", "2d 4h"; "unknown" when the field was not given or is not a number. */
export function formatSeconds(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return 'unknown'
  const s = Math.max(0, Math.floor(seconds))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h ${String(m % 60).padStart(2, '0')}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

/** The last event as a phrase: `before_tool Bash (timeout 600s)`. */
export function lastEventText(t: Pick<AgentThread, 'event' | 'tool' | 'tool_timeout_s'>): string {
  let out: string = t.event
  if (t.tool) out += ` ${t.tool}`
  if (t.event === 'before_tool' && (t.tool_timeout_s ?? 0) > 0) out += ` (timeout ${t.tool_timeout_s}s)`
  return out
}

const MID_TURN_RANK: Record<AgentThreadStatus, number> = {
  host_lost: 0,
  silent: 1,
  in_turn: 2,
  waiting_owner: 3,
  superseded: 4,
  idle: 9,
}

/** Threads still open: host lost, then silent, then in turn, then waiting. Idle is left out. */
export function threadsMidTurn(threads: readonly AgentThread[]): AgentThread[] {
  return threads
    .filter(t => t.status !== 'idle')
    .sort((a, b) => {
      const rank = (MID_TURN_RANK[a.status] ?? 8) - (MID_TURN_RANK[b.status] ?? 8)
      if (rank !== 0) return rank
      return b.in_turn_seconds - a.in_turn_seconds
    })
}

/** Silent threads for Needs you. A wrapped run (id prefix `run-`) stays on the thread list and is not an Owner item. */
export function silentThreads(threads: readonly AgentThread[]): AgentThread[] {
  return threads.filter(t => t.status === 'silent' && !t.thread.startsWith('run-'))
}

export function lostHosts(hosts: readonly AgentHost[] | undefined): AgentHost[] {
  return (hosts ?? []).filter(h => h.status === 'lost').sort((a, b) => b.age_seconds - a.age_seconds)
}

/** Lost hosts and expected hosts that have never reported. Both count toward Needs You. */
export function hostsNeedingYou(hosts: readonly AgentHost[] | undefined): AgentHost[] {
  const rank = (h: AgentHost) => (h.status === 'never_reported' ? 0 : 1)
  return (hosts ?? [])
    .filter(h => h.status === 'lost' || h.status === 'never_reported')
    .sort((a, b) => {
      const byRank = rank(a) - rank(b)
      if (byRank !== 0) return byRank
      if (b.age_seconds !== a.age_seconds) return b.age_seconds - a.age_seconds
      return a.host < b.host ? -1 : a.host > b.host ? 1 : 0
    })
}

/** Vendors that are not wired or have no readable reporter token. They are not healthy. */
export function notMonitoredVendors(host: AgentHost): string[] {
  return host.vendors.filter(v => !v.monitored).map(v => v.vendor)
}
