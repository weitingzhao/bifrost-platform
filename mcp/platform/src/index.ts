#!/usr/bin/env node
/**
 * Bifrost Ops Platform MCP server (P5).
 * Proxies platform-api — same routes, Bearer auth, audit on actuation side.
 */
import { writeFileSync } from 'node:fs'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { capWaitHandler } from './waitCap.js'
import { z } from 'zod'
import { registerQuestionTools } from './registerQuestions.js'
import { jsonResult, platformGet } from './platformClient.js'
import { registerPrometheusBridge } from './prometheusBridge.js'
import { registerApproveBridge } from './registerApprove.js'
import { namingSection } from './naming.js'
import { registerLocalBridge } from './registerLocal.js'
import { checkFocus } from './bridgeFocus.js'
import { defaultRuntimeDeps } from './runtimeTools.js'
import { registerMessageTools } from './registerMessages.js'
import { registerCoreTools } from './registerCore.js'
import { registerDataTools } from './registerData.js'
import { registerDeliveryTools } from './registerDelivery.js'
import { registerClusterTools } from './registerCluster.js'
import { registerEvidenceTools } from './registerEvidence.js'
import { registerCatalogTools } from './registerCatalog.js'
import { registerReadingsTools } from './registerReadings.js'
import { registerWidgetTools } from './registerWidgets.js'
import { registerCiTools } from './registerCi.js'
import { registerWorkloadTools } from './registerWorkloads.js'
import { registerApprovalTools } from './registerApprovals.js'
import { registerRuntimeTools } from './registerRuntime.js'
import { registerWindowTools } from './registerWindow.js'
import { registerArtifactTools } from './registerArtifacts.js'
import { registerWorkOrder } from './workOrder.js'
import { startMemorySync } from './memorySync.js'
import { stampsSession, writeStamp } from './codeStamp.js'
import { lawBrief, loadLawBrief } from './lawBrief.js'
import { startReloadWatch } from './mcpReload.js'
import { startCodeWatch } from './mcpCode.js'
import { scopeToolHandlers } from './toolContext.js'
import { asCaller, bifrostSessionId, sessionFellBack } from './sessionId.js'
import { presenceSkip, registerPresence } from './presence.js'
import { keyCheck, serveShared } from './httpServe.js'

import { CONSEQUENCES, withConsequence } from './consequenceNotes.js'
import { serverInstructions } from './serverInstructions.js'
import { annotationsFor, levelOf, recordMeta, registeredTools, toolDirectory, toolStructure, type Reg, type ToolMeta } from './toolRegistry.js'
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import { registerFlowPrompts } from './flowPrompts.js'
const SERVER_NAME = 'mcp-server-platform'
const SERVER_VERSION = '0.1.0'
const bridgeFocus = process.env.MCP_BRIDGE_FOCUS?.trim().toLowerCase() ?? ''
/** The full server (not the prometheus, approve or local bridge): main() starts its background work. */
let platformTools = false

// The full server's instructions: a guide to working through it, then the register of laws in brief (lawBrief.ts); the bridges carry neither.
// MCP_LAW_BRIEF=off skips the read (tests whose fake platform answers only their own routes).
// The guide (serverInstructions.ts) goes first either way.
const instructions = bridgeFocus === '' ? serverInstructions(process.env.MCP_LAW_BRIEF !== 'off' ? await loadLawBrief(platformGet) : undefined) : undefined
const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, instructions ? { instructions } : undefined)
// Every handler runs in its tool's scope, so each platform request names the tool (toolContext.ts).
scopeToolHandlers(server)

if (bridgeFocus === 'prometheus') {
  registerPrometheusBridge(server)
} else if (bridgeFocus === 'approve') {
  // Chat approval only. Not part of the full server.
  registerApproveBridge(server)
} else if (bridgeFocus === 'local') {
  // Laptop bdev + git-bridge. PROD does not serve these.
  registerLocalBridge(server)
} else {
platformTools = true
// Empty focus is the full server; any other value that reached here is unknown and exits (bridgeFocus.ts, TD-225).
try {
  checkFocus(bridgeFocus)
} catch (err) {
  console.error(`${SERVER_NAME}: ${(err as Error).message}`)
  process.exit(1)
}
// 保留 server.tool 的重载签名，否则各 handler 的解构参数无法从 zod schema 推断类型。
const reg = ((...args: unknown[]) => {
  // A trailing plain object after the handler is the tool's directory metadata (toolRegistry.ts).
  const last = args[args.length - 1]
  let meta: ToolMeta | undefined
  if (args.length >= 5 && typeof args[args.length - 2] === 'function' && last && typeof last === 'object') {
    meta = args.pop() as ToolMeta
    recordMeta(String(args[0]), meta)
  }
  // Consequential tools carry the tier note, effect and undo (consequenceNotes.ts).
  if (typeof args[1] === 'string') args[1] = withConsequence(String(args[0]), args[1])
  // A client cuts a call off at ~300 s with no answer, on stdio and HTTP alike; waits are capped (waitCap.ts, 11-station/I88).
  if (typeof args[args.length - 1] === 'function') {
    args[args.length - 1] = capWaitHandler(String(args[0]), args[args.length - 1] as (...a: unknown[]) => unknown)
  }
  const tool = (server.tool as unknown as (...a: unknown[]) => { annotations?: ToolAnnotations } | undefined)(...args)
  // The protocol's tool annotations, from the level (toolRegistry.ts annotationsFor).
  if (tool) tool.annotations = annotationsFor(String(args[0]), levelOf(String(args[0]), meta))
  return tool
}) as unknown as Reg

reg('platform_mcp_health', 'MCP server health + version', {}, async () =>
  jsonResult({
    ok: true,
    server: SERVER_NAME,
    version: SERVER_VERSION,
    focus: bridgeFocus || 'full',
    platform_api_url: process.env.PLATFORM_API_URL ?? 'http://127.0.0.1:8780',
  }),
  { level: 'read', role: 'viewer', phase: 'P5', no_route: 'answers from the MCP server itself; it calls no platform route' },
)

// Each module registers one area's tools through reg (register*.ts).
registerCoreTools(reg)
registerDataTools(reg)
registerDeliveryTools(reg)
registerClusterTools(reg)
registerEvidenceTools(reg)
registerCatalogTools(reg)
registerReadingsTools(reg)
registerWidgetTools(reg)
registerCiTools(reg)
registerWorkloadTools(reg)
registerApprovalTools(reg)
registerQuestionTools(reg)
registerRuntimeTools(reg)

registerMessageTools(reg)
registerWorkOrder(reg)

registerWindowTools(reg)
registerArtifactTools(reg)

// The common flows as prompts (flowPrompts.ts).
registerFlowPrompts(server)

} // end platform tools (non-prometheus focus)

async function main() {
  // npm run gen:tools (MCP_DUMP_TOOLS): write the structure of the tools just registered and stop; MCP_DUMP_TOOL_TEXT:
  // the whole directory, descriptions included (toolRegistry.ts, TD-612).
  if (process.env.MCP_DUMP_TOOLS || process.env.MCP_DUMP_TOOL_TEXT) {
    // The laptop tools (bifrost-local) are listed too: patrol skills name restart_dev_session.
    const fullNames = [...registeredTools().keys()].sort()
    // A bridge server's own tool names, recorded as it registers them (its handlers are never called here).
    const bridgeNames = (register: (s: McpServer) => void): string[] => {
      const names: string[] = []
      const b = new McpServer({ name: 'tool-directory-bridge', version: SERVER_VERSION })
      scopeToolHandlers(b)
      for (const m of ['tool', 'registerTool'] as const) {
        const orig = (b[m] as (...a: unknown[]) => unknown).bind(b)
        ;(b as unknown as Record<string, unknown>)[m] = (...a: unknown[]) => {
          names.push(String(a[0]))
          return orig(...a)
        }
      }
      register(b)
      return names.sort()
    }
    // The servers .mcp.json starts from this code: the full server and the bridges.
    const servers = [
      { name: 'bifrost-platform', focus: null, role: 'full', tools: fullNames },
      { name: 'bifrost-prometheus', focus: 'prometheus', role: 'bridge', tools: bridgeNames(registerPrometheusBridge) },
      { name: 'bifrost-local', focus: 'local', role: 'laptop', tools: bridgeNames(registerLocalBridge) },
      // The Owner's stdio server: skills and find_capability name approve_request / list_pending.
      { name: 'bifrost-approve', focus: 'approve', role: 'owner', tools: bridgeNames(registerApproveBridge) },
    ]
    const dir = toolDirectory((n) => n in CONSEQUENCES)
    // The naming probes' findings (naming.ts), so a view reads them instead of judging names again.
    const naming = namingSection(servers, dir)
    if (process.env.MCP_DUMP_TOOLS) writeFileSync(process.env.MCP_DUMP_TOOLS, JSON.stringify({ servers, tools: dir.map(toolStructure), naming }, null, 1) + '\n')
    if (process.env.MCP_DUMP_TOOL_TEXT) writeFileSync(process.env.MCP_DUMP_TOOL_TEXT, JSON.stringify({ servers, tools: dir, naming }, null, 1) + '\n')
    return
  }
  // Background work of the full server, started only when the server serves (not on a dump).
  if (platformTools) {
    startMemorySync()
    if (!sessionFellBack() && stampsSession()) {
      writeStamp(bifrostSessionId())
      if (bridgeFocus === '') startReloadWatch(bifrostSessionId())
      startCodeWatch()
    }
  }
  // Register a thread so others can message it (presence.ts); never blocks or stops the server.
  const skip = presenceSkip(process.env, bridgeFocus)
  const presence = () => {
    void registerPresence(defaultRuntimeDeps()).then((r) => {
      if (r !== 'registered') console.error(`${SERVER_NAME}: presence ${r}`)
    })
  }
  // MCP_HTTP: one server shared by every session (a port, or the supervisor's socket); each new caller registers.
  const shared = process.env.MCP_HTTP?.trim()
  if (shared) {
    // A port is open to every login on the machine: it is served only with a connection key (the supervisor's).
    const key = process.env.MCP_HTTP_KEY?.trim() || undefined
    if (/^\d+$/.test(shared) && !key) throw new Error('MCP_HTTP=<port> needs MCP_HTTP_KEY; launchd runs it through supervisor.ts')
    await serveShared(
      server,
      shared,
      (thread, harness) => {
        if (skip === undefined) asCaller(thread, presence, harness)
      },
      keyCheck(key),
    )
    return
  }
  const transport = new StdioServerTransport()
  await server.connect(transport)
  if (skip === undefined) presence()
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
