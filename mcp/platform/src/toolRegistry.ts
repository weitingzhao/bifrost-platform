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
  /** Why the tool calls no single platform route (it reads several, or answers from the server itself); a tool with
   *  neither route nor no_route is a gap the map counts (capabilities gaps.no_route, sdk-widget-shell/I18). */
  no_route?: string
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
export function toolDirectory(consequential: (name: string) => boolean = () => false): { name: string; description: string; level: string | null; method: string | null; route: string | null; role: string | null; phase: string | null; no_route: string | null; params: string[]; consequence_note: boolean }[] {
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
      no_route: t.meta.no_route ?? null,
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
export const LEVEL_OF_UNMETERED: Readonly<Record<string, string>> = {}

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

/** A directory entry cut down to STRUCTURE_FIELDS, in that order; no_route after them, only on a tool that has one. */
export function toolStructure(t: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = Object.fromEntries(STRUCTURE_FIELDS.map((k) => [k, t[k] ?? null]))
  if (typeof t.no_route === 'string' && t.no_route !== '') out.no_route = t.no_route
  return out
}
