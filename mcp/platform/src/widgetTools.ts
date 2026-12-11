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

/** The tools, as the SDK at the version the Lobby stands on lists them: widgetTools.json is this, written down. */
export async function widgetToolsNow(): Promise<{ doc: string; tools: WidgetTool[] }> {
  await engineAtHand()
  const at = createRequire(join(fileURLToPath(new URL('../../../lobby/', import.meta.url)), 'x.js')).resolve('bifrost-sdk/agents')
  const { toolsSaid } = (await import(pathToFileURL(at).href)) as { toolsSaid: (name: string, call: (t: string) => string | null) => Omit<WidgetTool, 'call'>[] }
  const calls = Object.fromEntries(Object.entries(CALLED).map(([call, name]) => [name, call]))
  return { doc: 'The Lobby’s tools, written by npm run gen:widget-tools from bifrost-sdk; not by hand.', tools: toolsSaid('the Lobby', t => CALLED[t] ?? null).map(t => ({ call: calls[t.name]!, ...t })) }
}
