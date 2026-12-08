import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { jsonResult, platformGet } from './platformClient.js'
import { recordMeta } from './toolRegistry.js'

const SERVER_NAME = 'mcp-server-prometheus'
const SERVER_VERSION = '0.1.0'

/** Register the Prometheus MCP tools: PromQL through platform-api /telemetry/promql, read-only. */
export function registerPrometheusBridge(server: McpServer): void {
  // Directory metadata for tools.json (toolRegistry.ts): a bridge registers on its own server, not through reg.
  recordMeta('query_prometheus', { level: 'read', method: 'GET', route: '/api/v1/telemetry/promql', role: 'viewer', phase: 'Agent' })
  server.tool('platform_mcp_health', 'MCP server health + version', {}, async () =>
    jsonResult({
      ok: true,
      server: SERVER_NAME,
      version: SERVER_VERSION,
      focus: 'prometheus',
      platform_api_url: process.env.PLATFORM_API_URL ?? 'http://127.0.0.1:8780',
    }),
  )

  server.tool(
    'query_prometheus',
    'Run instant PromQL query via platform-api telemetry proxy',
    {
      promql: z.string().describe('Prometheus expression (instant vector query)'),
      namespace: z.string().optional().describe('Optional namespace hint (metadata only)'),
    },
    async ({ promql, namespace }) => {
      const params = new URLSearchParams({ q: promql })
      if (namespace != null && namespace !== '') params.set('ns', namespace)
      return jsonResult(await platformGet(`/api/v1/telemetry/promql?${params.toString()}`))
    },
  )
  // list_alerts and list_targets were here: they read the routes of the full server's get_telemetry_alerts and
  // get_telemetry_targets, so every session saw each twice. One tool, one server (mcp/platform/naming.json): the
  // full server keeps them (0-foundation-decouple/I60).
}
