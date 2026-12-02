import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

/**
 * Every tool this server registers, with its description and the metadata its registration carries (MCP plan
 * D, standard 3: the tool directory is computed from the code that registers the tools). npm run gen:tools
 * writes it to api/internal/mcp/tools.json, which platform-api serves as GET /api/v1/mcp/tools.
 */
export interface ToolMeta {
  /** read, routine, confirm or the like: what the old Go catalog called the level. */
  level?: string
  method?: string
  route?: string
  role?: string
  phase?: string
}

const tools = new Map<string, { description: string; meta: ToolMeta }>()

export function recordTool(name: string, description: string): void {
  const t = tools.get(name)
  tools.set(name, { description, meta: t?.meta ?? {} })
}

export function recordMeta(name: string, meta: ToolMeta): void {
  const t = tools.get(name)
  tools.set(name, { description: t?.description ?? '', meta })
}

export function registeredTools(): Map<string, { description: string; meta: ToolMeta }> {
  return tools
}

/** The directory as tools.json holds it: sorted by name; a field the registration does not carry is null. */
export function toolDirectory(): { name: string; description: string; level: string | null; method: string | null; route: string | null; role: string | null; phase: string | null }[] {
  return [...tools.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, t]) => ({
      name,
      description: t.description,
      level: t.meta.level ?? null,
      method: t.meta.method ?? null,
      route: t.meta.route ?? null,
      role: t.meta.role ?? null,
      phase: t.meta.phase ?? null,
    }))
}

/** server.tool, plus the form with the tool's directory metadata after the handler. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Reg = McpServer['tool'] & ((name: string, description: string, schema: Record<string, any>, cb: (...a: any[]) => unknown, meta: ToolMeta) => unknown)
