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

/** Viewer-level read, with the same token fallback as the approvals list (phone app). */
export async function fetchAgentThreads(): Promise<AgentThreadsResponse> {
  const body = await readThroughEngine<AgentThreadsResponse>('agents', 'threads', {})
  return { ...body, threads: body.threads ?? [], hosts: body.hosts ?? [] }
}
