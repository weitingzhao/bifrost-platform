import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'

/**
 * Every tool this server registers, with its description and the metadata its registration carries (MCP plan
 * D, standard 3: the tool directory is computed from the code that registers the tools). npm run gen:tools
 * writes its structure (toolStructure) to api/internal/mcp/tools.json; the text a registration carries
 * (description, parameters, consequence note) is not committed (TD-612): MCP_DUMP_TOOL_TEXT=<file> writes the
 * whole directory, which the platform-api image is built with; a platform-api run from a checkout writes it
 * itself (api/internal/mcp/tooltext.go).
 */
export interface ToolMeta {
  /** read, routine, confirm or the like: what the old Go catalog called the level. */
  level?: string
  method?: string
  route?: string
  role?: string
  phase?: string
}

const tools = new Map<string, { description: string; meta: ToolMeta; params: string[] }>()

export function recordTool(name: string, description: string, params: string[] = []): void {
  const t = tools.get(name)
  tools.set(name, { description, meta: t?.meta ?? {}, params })
}

export function recordMeta(name: string, meta: ToolMeta): void {
  const t = tools.get(name)
  tools.set(name, { description: t?.description ?? '', meta, params: t?.params ?? [] })
}

export function registeredTools(): Map<string, { description: string; meta: ToolMeta; params: string[] }> {
  return tools
}

/** The whole directory, text included: sorted by name; a field the registration does not carry is null. */
export function toolDirectory(consequential: (name: string) => boolean = () => false): { name: string; description: string; level: string | null; method: string | null; route: string | null; role: string | null; phase: string | null; params: string[]; consequence_note: boolean }[] {
  return [...tools.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, t]) => ({
      name,
      description: t.description,
      level: levelOf(name, t.meta) ?? null,
      method: t.meta.method ?? null,
      route: t.meta.route ?? null,
      role: t.meta.role ?? null,
      phase: t.meta.phase ?? null,
      params: [...t.params].sort(),
      consequence_note: consequential(name),
    }))
}

/** server.tool, plus the form with the tool's directory metadata after the handler. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Reg = McpServer['tool'] & ((name: string, description: string, schema: Record<string, any>, cb: (...a: any[]) => unknown, meta: ToolMeta) => unknown)

/**
 * The level of a tool whose registration carries no metadata. A registration
 * that carries a level wins; take the tool out of this table when it gains one.
 */
export const LEVEL_OF_UNMETERED: Readonly<Record<string, string>> = {
  check_full_ci_landings: 'read', find_by_task: 'read', find_capability: 'read', get_artifact: 'read',
  get_bus_states: 'read', get_catalog_index: 'read', get_catalog_repositories: 'read', get_ci_scorecard: 'read',
  get_commit_evidence: 'read', get_delivery: 'read', get_dev_session_logs: 'read', get_domain: 'read',
  get_domain_status: 'read', get_evaluation_readings: 'read', get_full_ci: 'read', get_law_brief: 'read',
  get_law_maintenance: 'read', get_laws: 'read', get_local_git_bridge: 'read', get_memories: 'read',
  get_memory_readings: 'read', get_owner: 'read', get_owner_issues: 'read', get_owner_said: 'read',
  get_overlap: 'read', get_package_users: 'read', get_plan: 'read', get_plan_view: 'read', get_release_context: 'read',
  get_release_window: 'read', get_repo_users: 'read', get_seats: 'read', get_ui_blocks: 'read', get_unit_config: 'read',
  get_unit_plan: 'read', get_unit_runs: 'read', get_unit_scope: 'read', get_unperceived: 'read',
  list_alerts: 'read', list_dev_sessions: 'read', list_records: 'read',
  list_regressions: 'read', list_targets: 'read', query_prometheus: 'read', read_message: 'read',
  search_artifacts: 'read', wait_for_event: 'read', wait_for_messages: 'read', wait_for_pipeline_run: 'read',
  wait_for_shippable: 'read', whoami: 'read',
  get_agent_threads: 'read', get_events: 'read', get_seat_card: 'read', get_team_idle: 'read', get_workforce: 'read',
  list_tasks: 'read', list_pending: 'read',
  ack_messages: 'routine', hold_release_window: 'routine', release_release_window: 'routine',
  maintain_law_text: 'routine', mark_regression_fixed: 'routine', put_artifact: 'routine',
  record_external_work_event: 'routine', record_owner_issues: 'routine', record_privilege_use: 'routine',
  register_external_work: 'routine', report_local_memory_counts: 'routine', report_regression: 'routine',
  report_status: 'routine', request_unit_evidence: 'routine', request_work: 'routine',
  restart_dev_session: 'routine', send_message: 'routine', write_memory: 'routine',
  // judge_law_text writes: meaning_changed on the law in force reverts it (a text_revert version).
  judge_law_text: 'routine', put_brief_note: 'routine',
  request_stop: 'confirm',
  // bifrost-approve, the Owner's stdio server: each call is his decision on a card.
  approve_request: 'confirm', reject_request: 'confirm',
}

/** A tool's level: its registration's, else the table's. */
export function levelOf(name: string, meta: ToolMeta = {}): string | undefined {
  return meta.level ?? LEVEL_OF_UNMETERED[name]
}

/**
 * The MCP tool annotations a registration's level gives, so a client can tell
 * a read from a write without parsing the description: read is read-only and
 * idempotent; routine writes but destroys nothing; confirm may destroy or is
 * hard to undo. A tool without a level gets its title only: a hint the server
 * cannot back is left out rather than guessed.
 */
export function annotationsFor(name: string, level: string | undefined = LEVEL_OF_UNMETERED[name]): ToolAnnotations {
  const title = name.replace(/_/g, ' ')
  switch (level) {
    case 'read':
      return { title, readOnlyHint: true, destructiveHint: false, idempotentHint: true }
    case 'routine':
      return { title, readOnlyHint: false, destructiveHint: false }
    case 'confirm':
      return { title, readOnlyHint: false, destructiveHint: true }
    default:
      return { title }
  }
}

/** The fields tools.json holds: what a tool is and where it routes, never its text (TD-612). */
export const STRUCTURE_FIELDS = ['name', 'level', 'method', 'route', 'role', 'phase'] as const

/** A directory entry cut down to STRUCTURE_FIELDS, in that order. */
export function toolStructure(t: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(STRUCTURE_FIELDS.map((k) => [k, t[k] ?? null]))
}
