#!/usr/bin/env node
/**
 * Bifrost Trade MCP server (Vision V4) — read-only GET proxy to Trade API gateway.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { jsonResult, tradeGet } from './tradeClient.js'

const SERVER_NAME = 'mcp-server-trade'
const SERVER_VERSION = '0.1.0'

/**
 * One gateway prefix per API process (TD-55, option B; 决定 2026-10-04): Traefik strips
 * `/api/<prefix>` and forwards to the process named in `process` — api-monitor (/api/monitor,
 * which also serves the ops router at /ops/* and the docs aggregate at /research/docs/*),
 * api-account (/api/account), api-market (/api/market), api-research (/api/research).
 * `probe` is under the prefix and answered by the domain's own router.
 * Mirrors config/trade-api-domains.yaml.
 */
export const DOMAINS = [
  { id: 'monitor', prefix: 'monitor', probe: '/status', process: 'api-monitor' },
  { id: 'docs', prefix: 'monitor', probe: '/research/docs/health', process: 'api-monitor' },
  { id: 'ops', prefix: 'monitor', probe: '/ops/health', process: 'api-monitor' },
  { id: 'account', prefix: 'account', probe: '/health', process: 'api-account' },
  { id: 'market', prefix: 'market', probe: '/health', process: 'api-market' },
  { id: 'research', prefix: 'research', probe: '/health', process: 'api-research' },
] as const

/**
 * The alias prefixes TD-55 B2 removed from the gateway (决定 2026-10-04): /api/<prefix>/… now
 * falls through to the SPA. docs and ops stay domain ids under /api/monitor. Their
 * get_trading/strategy/portfolio_health tools went with them (use get_account_health).
 */
const RETIRED_PREFIXES = ['docs', 'ops', 'trading', 'strategy', 'portfolio'] as const
export { RETIRED_PREFIXES }

/**
 * The paths get_trade_api may read: under /api/, not a control route, and not under a prefix TD-55 B2 removed
 * (/api/<retired>/… falls through to the SPA and answers 200 HTML, which read as data). Throws the reason.
 */
export function checkTradePath(path: string): void {
  if (!path.startsWith('/api/')) throw new Error('path must start with /api/')
  if (path.includes('/control/')) throw new Error('forbidden: control write paths')
  const prefix = path.slice('/api/'.length).split(/[/?]/)[0]
  if ((RETIRED_PREFIXES as readonly string[]).includes(prefix)) {
    throw new Error(`/api/${prefix}/ was removed from the gateway (TD-55 B2); list_trade_domains names the prefixes`)
  }
}

const PROCESSES = [...new Set(DOMAINS.map((d) => d.process))]

const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION })

server.tool('trade_mcp_health', 'MCP server health — read-only mode enforced', {}, async () =>
  jsonResult({
    ok: true,
    server: SERVER_NAME,
    version: SERVER_VERSION,
    mode: 'read_only',
    gateway: process.env.TRADE_API_GATEWAY ?? 'http://127.0.0.1:80',
    gatewayHost: process.env.TRADE_API_GATEWAY_HOST ?? '',
  }),
)

server.tool('trade_mcp_capabilities', 'List read-only Trade domain probe tools', {}, async () =>
  jsonResult({
    server: SERVER_NAME,
    mode: 'read_only',
    domains: DOMAINS,
    forbidden: ['POST', 'PUT', 'DELETE', 'ib:operator:cmd', 'Redis daemon control write'],
  }),
)

server.tool(
  'list_trade_domains',
  'Trade API domains with probe paths, the four API processes (one gateway prefix each) and the alias prefixes TD-55 B2 removed',
  {},
  async () =>
    jsonResult({ domains: DOMAINS, count: DOMAINS.length, processes: PROCESSES, retired_prefixes: RETIRED_PREFIXES }),
)

for (const d of DOMAINS) {
  server.tool(
    `get_${d.id}_health`,
    `GET /api/${d.prefix}${d.probe} — read-only health probe (answered by ${d.process})`,
    {},
    async (_args, extra) => jsonResult(await tradeGet(`/api/${d.prefix}${d.probe}`, extra.signal)),
  )
}

server.tool(
  'get_trade_api',
  'Generic read-only GET to Trade API (path must start with /api/)',
  { path: z.string().describe('Path e.g. /api/account/strategies/allocations or /api/monitor/status') },
  async ({ path }, extra) => {
    checkTradePath(path)
    return jsonResult(await tradeGet(path, extra.signal))
  },
)

async function main() {
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

// Started as a program (npx tsx src/index.ts); a test imports the module without starting it.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    console.error(err)
    process.exit(1)
  })
}
