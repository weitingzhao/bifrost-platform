import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { engineAtHand } from './enginePackage.js'

/** The Lobby's calls by the names they have here (naming.json); one not named is not a tool of this server: a widget
 *  is read by get_brief w=<id>. */
export const CALLED: Record<string, string> = {
  connect: 'connect_widgets', find_widgets: 'find_widgets', read_reading: 'read_reading', find_sources: 'find_sources', read_source: 'read_source',
  try_change: 'try_widget_change', make_change: 'make_widget_change', undo_change: 'undo_widget_change',
}
type Field = { type?: string; enum?: string[]; description?: string; anyOf?: { type: string }[] }
/** A tool as the SDK lists it (bifrost-sdk, sdk/agents/mcp.ts), under its name here; call: what the Lobby calls it. */
export type WidgetTool = { call: string; name: string; description: string; annotations?: { readOnlyHint: true }; inputSchema: { properties: Record<string, Field>; required?: string[] } }

/** The tools, as the SDK at the version the Lobby stands on lists them. */
export async function widgetToolsNow(): Promise<WidgetTool[]> {
  await engineAtHand()
  const at = createRequire(join(fileURLToPath(new URL('../../../lobby/', import.meta.url)), 'x.js')).resolve('bifrost-sdk/agents')
  const { toolsSaid } = (await import(pathToFileURL(at).href)) as { toolsSaid: (name: string, call: (t: string) => string | null) => Omit<WidgetTool, 'call'>[] }
  const calls = Object.fromEntries(Object.entries(CALLED).map(([call, name]) => [name, call]))
  return toolsSaid('the Lobby', t => CALLED[t] ?? null).map(t => ({ call: calls[t.name]!, ...t }))
}

const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`
const field = (f: Field, needed: boolean) => [
  f.anyOf ? 'z.union([z.string(), z.record(z.string(), z.unknown())])' : f.enum ? `z.enum([${f.enum.map(q).join(', ')}])` : f.type === 'number' ? 'z.number().int().min(1)' : 'z.string().min(1).max(2000)',
  needed ? '' : '.optional()', f.description ? `.describe(${q(f.description)})` : '',
].join('')

/** registerWidgets.ts, as it is to be: the names and the words stand in it as they are, for what reads this server's
 *  tools from its source (api/internal/instruments, the Console's parity test). */
export async function registerWidgetsText(): Promise<string> {
  const tools = (await widgetToolsNow()).map(t => {
    const ps = Object.entries(t.inputSchema.properties), reads = t.annotations?.readOnlyHint
    return `  reg(
    ${q(t.name)},
    ${q(t.description)},
    {${ps.length ? `\n${ps.map(([k, f]) => `      ${k}: ${field(f, !!t.inputSchema.required?.includes(k))},\n`).join('')}    ` : ''}},
    told(${[t.call, ...ps.map(([k]) => k)].map(q).join(', ')}),
    { level: ${reads ? "'read', role: 'viewer'" : "'routine', role: 'operator'"}, phase: 'Agent', no_route },
  )`
  })
  return `// Written by npm run gen:widget-tools from bifrost-sdk, the version the Lobby stands on (widgetTools.ts); not by hand.
${tools.some(t => t.includes('z.')) ? "import { z } from 'zod'\n" : ''}import { consoleUrl } from './briefTool.js'
import { lobbyCall, platformGet } from './platformClient.js'
import type { Reg } from './toolRegistry.js'

/** The Lobby's widgets and connections, changed by a call: an agent connects, looks, tries a change, makes it and undoes it, and the
 *  page everyone reads has it with no release (m_01M9GN494PP2CXKREF5M4DBRSP). The Lobby answers them itself, at its own
 *  address (bifrost-sdk, sdk/serve); here they are passed on to it. Registered by index.ts on the full server. */
export function registerWidgetTools(reg: Reg): void {
  const told = (call: string, ...keys: string[]) => async (a: Record<string, unknown> = {}) => {
    const at = consoleUrl(await platformGet('/health'))
    if (!at) throw new Error('this platform has no Lobby whose address is known')
    return { content: [{ type: 'text' as const, text: await lobbyCall(at, call, Object.fromEntries(keys.flatMap(k => (a[k] === undefined || a[k] === '' ? [] : [[k, a[k]]])))) }] }
  }
  const no_route = 'the Lobby answers it at its own address (/lobby/mcp)'

${tools.join('\n')}
}
`
}
