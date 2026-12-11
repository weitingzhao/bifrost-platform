import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { consoleUrl } from './briefTool.js'
import { lobbyCall, platformGet } from './platformClient.js'
import type { Reg } from './toolRegistry.js'
import type { WidgetTool } from './widgetTools.js'

type Field = WidgetTool['inputSchema']['properties'][string]
const kind = (f: Field): z.ZodTypeAny =>
  f.anyOf ? z.union([z.string(), z.record(z.string(), z.unknown())])
  : f.enum ? z.enum(f.enum as [string, ...string[]])
  : f.type === 'number' ? z.number().int().min(1)
  : z.string().min(1).max(2000)

/** The Lobby's widgets and connections, changed by a call: an agent connects, looks, tries a change, makes it and undoes it, and the
 *  page everyone reads has it with no release (m_01M9GN494PP2CXKREF5M4DBRSP). The Lobby answers them itself, at its own
 *  address (bifrost-sdk, sdk/serve); here they are passed on to it. What they are and say is the SDK's
 *  (widgetTools.json; nothing of it by hand, m_01M9JB623K). Registered by index.ts on the full server. */
export function registerWidgetTools(reg: Reg): void {
  const told = async (call: string, args: Record<string, unknown>) => {
    const at = consoleUrl(await platformGet('/health'))
    if (!at) throw new Error('this platform has no Lobby whose address is known')
    return { content: [{ type: 'text' as const, text: await lobbyCall(at, call, args) }] }
  }
  const { tools } = JSON.parse(readFileSync(new URL('../widgetTools.json', import.meta.url), 'utf8')) as { tools: WidgetTool[] }
  for (const t of tools) {
    const shape = Object.fromEntries(Object.entries(t.inputSchema.properties).map(([k, f]) => {
      const is = f.description ? kind(f).describe(f.description) : kind(f)
      return [k, t.inputSchema.required?.includes(k) ? is : is.optional()]
    }))
    reg(t.name, t.description, shape, (a: Record<string, unknown> = {}) => told(t.call, Object.fromEntries(Object.entries(a).filter(([k, v]) => k in shape && v !== undefined && v !== ''))), {
      ...(t.annotations?.readOnlyHint ? { level: 'read', role: 'viewer' } : { level: 'routine', role: 'operator' }),
      phase: 'Agent', no_route: 'the Lobby answers it at its own address (/lobby/mcp)',
    })
  }
}
