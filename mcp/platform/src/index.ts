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
import { SUPPORTED_FOCUS, focusAllowList } from './focusBridges.js'
import { registerExternalWork, recordExternalWorkEvent, COMMIT_SHA, defaultRuntimeDeps } from './runtimeTools.js'
import { registerMessageTools } from './registerMessages.js'
import { registerCoreTools } from './registerCore.js'
import { registerDataTools } from './registerData.js'
import { registerDeliveryTools } from './registerDelivery.js'
import { registerClusterTools } from './registerCluster.js'
import { registerEvidenceTools } from './registerEvidence.js'
import { registerCatalogTools } from './registerCatalog.js'
import { registerReadingsTools } from './registerReadings.js'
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
/** The full server or a focus slice (not the prometheus, approve or local bridge): main() starts its background work. */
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
  // Chat approval only. Not part of the full server, and not a focus allow-list slice.
  registerApproveBridge(server)
} else if (bridgeFocus === 'local') {
  // Laptop bdev + git-bridge. PROD does not serve these.
  registerLocalBridge(server)
} else {
platformTools = true
// focus 桥：按领域白名单过滤要注册的工具。focus 为空 → allow=null → 注册全量；未知 focus → 退出。
// 白名单定义与授权原则见 focusBridges.ts。
let allow: Set<string> | null
try {
  allow = focusAllowList(bridgeFocus)
} catch (err) {
  console.error(`${SERVER_NAME}: ${(err as Error).message}`)
  process.exit(1)
}
// 保留 server.tool 的重载签名，否则各 handler 的解构参数无法从 zod schema 推断类型。
const reg = ((...args: unknown[]) => {
  if (allow && !allow.has(String(args[0]))) return undefined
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
    tools_scoped: allow ? allow.size : null,
    platform_api_url: process.env.PLATFORM_API_URL ?? 'http://127.0.0.1:8780',
  }),
  { level: 'read', role: 'viewer', phase: 'P5' },
)

// Each module registers one area's tools through reg (register*.ts).
registerCoreTools(reg)
registerDataTools(reg)
registerDeliveryTools(reg)
registerClusterTools(reg)
registerEvidenceTools(reg)
registerCatalogTools(reg)
registerReadingsTools(reg)
registerCiTools(reg)
registerWorkloadTools(reg)
registerApprovalTools(reg)
registerQuestionTools(reg)
registerRuntimeTools(reg)

// registerTool accepts an intact Zod object; legacy tool(rawShape) would
// recreate a stripping object and silently discard misspelled bindings.
if (!allow || allow.has('register_external_work')) {
  server.registerTool('register_external_work', {
    annotations: annotationsFor('register_external_work', levelOf('register_external_work')),
    description: 'Register external work before starting it. Registration grants no execution or completion authority. artifact_id names the work\'s description, uploaded first with put_artifact (kind "other", media_type "application/json"). The description is one JSON object with exactly these nine fields, all required, no others: {"v": 1, "kind": "agentrt.external_work/v1", "task": "Add release-policy tools to the MCP server", "executor": "claude-code", "provider": "anthropic", "repo": "bifrost-platform", "branch": "w2b/mcp", "acceptance_refs": ["mcp/platform type-check and tests pass"], "estimate_minutes": [30, 90]}. Every text is non-empty and at most 2000 bytes; acceptance_refs has at least one entry; estimate_minutes is two integers [low, high] with 0 <= low <= high. Place the work on a plan node with root and plan_node_id, or, when it has none, by work_id alone (TD-n, W-n or LANE-...); a later linked event can still bind it to a node. Returns {external_work_id, event_id, seq, state, plan_url, registered_at}.',
    inputSchema: z.object({
      idempotency_key: z.string().min(1), root: z.string().optional(), plan_node_id: z.string().optional(), work_id: z.string().optional(), source_run_key: z.string(), artifact_id: z.string(),
      mission_id: z.string().optional(), task_id: z.string().optional(), observed_at: z.string().optional(),
    }).strict(),
  }, async (input) => jsonResult(await registerExternalWork(input)))
}
if (!allow || allow.has('record_external_work_event')) {
  server.registerTool('record_external_work_event', {
    annotations: annotationsFor('record_external_work_event', levelOf('record_external_work_event')),
    description: 'Append an external work observation and return {external_work_id, event_id, seq, state, plan_url}. Submitted is not verified or done. seq is optional: leave it out and the platform assigns the next one; given, it must be the work\'s last seq + 1. idempotency_key is optional: leave it out and one is generated and returned as idempotency_key; to retry an event, send it again with the same key. commit_shas (full lowercase SHAs) may be named on heartbeat and submitted events; the report digests and exit_code on submitted only.',
    inputSchema: z.object({
      external_work_id: z.string(), idempotency_key: z.string().min(1).optional(), seq: z.number().int().min(1).optional(),
      type: z.enum(['started', 'heartbeat', 'submitted', 'cancelled', 'linked']), observed_at: z.string().optional(),
      root: z.string().optional(), plan_node_id: z.string().optional(), mission_id: z.string().optional(), task_id: z.string().optional(),
      report_path_digest: z.string().optional(), report_digest: z.string().optional(), commit_shas: z.array(z.string().regex(COMMIT_SHA, 'a full lowercase git SHA')).max(100).optional(), exit_code: z.number().int().optional(),
    }).strict(),
  }, async (input) => jsonResult(await recordExternalWorkEvent(input)))
}

registerMessageTools(reg)
registerWorkOrder(reg)

registerWindowTools(reg)
registerArtifactTools(reg)

// The common flows as prompts (flowPrompts.ts).
if (!allow) registerFlowPrompts(server)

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
    // The servers .mcp.json starts from this code: the full server, each focus slice and the bridges.
    const servers = [
      { name: 'bifrost-platform', focus: null, role: 'full', tools: fullNames },
      ...SUPPORTED_FOCUS.map((f) => ({ name: `bifrost-${f}`, focus: f, role: 'slice', tools: [...(focusAllowList(f) ?? [])].sort() })),
      { name: 'bifrost-prometheus', focus: 'prometheus', role: 'bridge', tools: bridgeNames(registerPrometheusBridge) },
      { name: 'bifrost-local', focus: 'local', role: 'laptop', tools: bridgeNames(registerLocalBridge) },
      // The Owner's stdio server: skills and find_capability name approve_request / list_pending.
      { name: 'bifrost-approve', focus: 'approve', role: 'owner', tools: bridgeNames(registerApproveBridge) },
    ]
    const dir = toolDirectory((n) => n in CONSEQUENCES)
    // The naming probes' findings (naming.ts), so a view reads them instead of judging names again.
    const naming = namingSection(servers, new Map(dir.map((t) => [t.name, t.level])))
    if (process.env.MCP_DUMP_TOOLS) writeFileSync(process.env.MCP_DUMP_TOOLS, JSON.stringify({ servers, tools: dir.map(toolStructure), naming }, null, 1) + '\n')
    if (process.env.MCP_DUMP_TOOL_TEXT) writeFileSync(process.env.MCP_DUMP_TOOL_TEXT, JSON.stringify({ servers, tools: dir, naming }, null, 1) + '\n')
    return
  }
  // Background work of the full server and the focus slices, started only when the server serves (not on a dump).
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
